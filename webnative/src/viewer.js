// Online client: joins a match server over WebSocket, learns the map and nations from S_HELLO, applies S_SNAPSHOT / S_DELTA to the territory
// texture, keeps the lists (structures, ships, missiles) and the player's own numbers, acks every tick (the host's flow control), draws the map,
// the overlay and the HUD (src/ui: the Godot client's HUD, ported), and sends the player's orders.
// ?ws=wss://host/ws  ?name=...  ?maps=...  ?assets=...  ?debug=1 shows the dev readout
import { decode } from "./variant.js";
import { S, C, tilesPacket, nationsPacket, structTimers, falloutPacket, sampleHash } from "./rep.js";
import { createOverlay } from "./overlay.js";
import { createUnits } from "./units.js";
import { connectLocal } from "./host/local_net.js";
import { createAttract } from "./host/attract.js";
import { connect, inflateRaw } from "./net.js";
import { connectRtc, createRtcHost } from "./rtc.js";
import { loadReplay, createPlayer } from "./replay.js";
import { ITEMS } from "./cosmetics.js";
import { createConsole } from "./console.js";
import { mapIds, loadMap, hexRgb } from "./maps.js";
import { createTerritory, attachControls } from "./territory.js";
import { PHRASES } from "./rules.js";
import { session } from "./account.js";
import * as acct from "./account.js";
import { createTitleScreen, joinArgs, VERSION } from "./ui/title_screen.js";
import { createThumbs } from "./ui/map_thumb.js";
import { createSoloMenu } from "./ui/solo_menu.js";
import { createHub, createQuickPlay } from "./ui/party_hub.js";
import { createPartyPanel } from "./ui/party_panel.js";
import { createAccountWindow } from "./ui/account_window.js";
import { createArsenalWindow } from "./ui/arsenal_window.js";
import { createCratesWindow } from "./ui/crates_window.js";
import { play as sfx, preload as preloadAudio, whenSoundAllowed, unlock, isMuted, setMuted, updateMood, beginMatch, endMatch, pop } from "./audio.js";
let simPaused = false, fightAt = -1e9, endWin = null, moodAt = 0, wasPlay = false;
import { createHudRoot } from "./ui/hud_root.js";
import { createPauseMenu, createHelpOverlay } from "./ui/pause_menu.js";
import { samRange } from "./ui/rules.js";
import { uiScale, uiRoot, versionTag } from "./ui/theme.js";
import { createBusyChip } from "./ui/widgets.js";
import { createRoads } from "./roads.js";
import { createFronts } from "./fronts.js";
import { createGovernor, namesPlaceMs } from "./governor.js";
import { createNextMatch } from "./ui/next_match.js";
import { createFx } from "./fx.js";
import { ARSENAL_ITEMS, arsenalByKey } from "./ui/arsenal_data.js";
import { createFalloutGlow } from "./fallout_glow.js";
import { createNames } from "./names.js";
import { fmtTroops } from "./ui/theme.js";
import { createRanges, rangeD2 } from "./ranges.js";
import { createNetMeter } from "./net_meter.js";
import { createMemOverlay } from "./mem_overlay.js";
try { versionTag(VERSION); } catch (_) { /* (no DOM in some tests) */ }

const SKINS = ITEMS.filter((i) => i.kind === "skin"), SKIN_BY_ID = Object.fromEntries(SKINS.map((s) => [s.id, s]));
const qs = new URLSearchParams(location.search);
const WS = qs.get("ws") || `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
// The fixed public rooms (CUSTOM, owner 2026-12-17): a free-for-all is room 1 (/ws, the party hub), World room 2 (/ws2), a team game
// room 3 (/ws3), as the hub's S_LOBBIES "rooms" says; a server that sends none has one room for every kind.
const roomOf = (mode) => { const kr = (hubM && hubM.kind_rooms) || {}; const k = mode === "teams" || mode === "team" ? "team" : mode === "world" ? "world" : "ffa"; return kr[k] || 1; };
const roomWs = (mode) => { const n = roomOf(mode); return n > 1 && WS.endsWith("/ws") ? WS + n : WS; };
const NAME = qs.get("name") || "webviewer";
const MAPS = qs.get("maps") || "../maps/upstream";
const ASSETS = qs.get("assets") || "../assets/rw/map_sprites";
const canvas = document.getElementById("c"), dev = document.getElementById("hud");
if (!qs.get("debug") && localStorage.getItem("fcdebug") !== "1") dev.style.display = "none";

const T0 = performance.now(); const marks = {}; const mark = (k) => { if (!(k in marks)) marks[k] = Math.round(performance.now() - T0); };
let units = null, overlay = null, hud = null, terr = null, W = 0, H = 0, mapName = "", nationsInfo = [], lobby = null, state = null, nations = [];
let desyncs = 0, resyncAt = -1e9, ticks = 0, deltaTiles = 0, lastTick = 0, simOff = 0, status = "connecting", ended = false;
const dts = []; let last = performance.now(), upMs = 0, structsAt = new Map(), seq = 0;
let land = null, landAt = 0, labels = new Map(), voted = false;
let ids = null, lastTapTile = -1, lastHoverTile = -1, replayCode = "", lastResult = null;

const netMeter = createNetMeter(qs.get("netmeter") === "1");
netMeter.extra = () => { let ms = 0; for (const t in procMs) if (t !== "1" && t !== "2") ms += procMs[t]; return `packets ${(ms / Math.max(1, ticks)).toFixed(1)} ms/tick (limit 100)`; }; // (what the page spends on a tick's packets: past 100 ms it falls behind the host)
const memOverlay = createMemOverlay(qs.get("mem") === "1" && qs.get("nomem") !== "1");
// A building you order shows at once as a scaffold (the host's list replaces it a tick later; one it refuses is dropped after 1.5 s): a viewer would otherwise wait out the round trip
// to the host and its next tick before anything happens on the map. Upgrades (a building already there) and strikes (not your land) get no scaffold.
const STRUCT_K = { city: 0, port: 1, factory: 2, defense: 3, sam: 4, silo: 5, artillery: 10, airfield: 14, railgun: 15, bunker: 17 };
let scaffolds = 0;
function scaffold(d) {
  const k = STRUCT_K[d.kind]; if (k === undefined || !overlay || !terr || !(d.tile >= 0) || terr.owner[d.tile] !== 1 || structsAt.has(d.tile)) return;
  const st = { tile: d.tile, k, o: 1, level: 1, bt: 2, bmax: 2, hp: -1, shots: [], _pending: performance.now() }; overlay.structs.push(st); structsAt.set(d.tile, st); scaffolds++;
}
function expireScaffolds(now) { if (!scaffolds || !overlay) return; if (!overlay.structs.some((st) => st._pending && now - st._pending > 1500)) return; overlay.structs = overlay.structs.filter((st) => !(st._pending && now - st._pending > 1500)); structsAt = new Map(overlay.structs.map((st) => [st.tile, st])); scaffolds = overlay.structs.filter((st) => st._pending).length; }
function intent(d) { if (net) { net.send(C.INTENT, Object.assign({ seq: ++seq }, d)); netMeter.order(seq, d.type === "attack" || d.type === "boat", land ? land[1] || 0 : 0, performance.now()); if (d.type === "build" && !(d.amount > 1)) scaffold(d); } }
const con = createConsole((d) => net && intent(d), () => (lastHoverTile >= 0 ? lastHoverTile : lastTapTile), () => (hud ? hud.ctx.state.owners().map((o) => ({ id: o.id, name: o.name, alive: o.alive, land: o.tiles, gold: o.gold })) : []), () => !!(net && net.local));
const nameOf = (id) => (nationsInfo[id - 1] ? nationsInfo[id - 1][0] : "Nation " + id);
const unlocks = () => { try { return new Set(JSON.parse(localStorage.getItem("fcunlocks") || "[]")); } catch { return new Set(); } };

// ---- coordinates: tiles <-> CSS px <-> the HUD's logical px
const view = () => terr.view;
function tileCss(tx, ty) { const r = canvas.getBoundingClientRect(), v = view(); const x = ((tx - v.cx) * v.zoom + canvas.width / 2) / v.dpr, y = ((ty - v.cy) * v.zoom + canvas.height / 2) / v.dpr; if (x < 0 || y < 0 || x > r.width || y > r.height) return null; return [x + r.left, y + r.top]; }
const cssToUi = (x, y) => [x / uiScale(), y / uiScale()];
function uiToTile(p) { if (!terr) return -1; const r = canvas.getBoundingClientRect(); const [x, y] = terr.tileAt(p[0] * uiScale() - r.left, p[1] * uiScale() - r.top); return x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x; }
function focusTile(t, zoomTo = 0, dur = 0.8) { if (!terr || t < 0) return; terr.camera.focus((t % W) + 0.5, Math.floor(t / W) + 0.5, zoomTo > 0 ? zoomTo / view().dpr : 0, dur); } // (map_view.gd focus_tile: an eased glide, the zoom kept)
/** map_view.gd focus_owner: fly to an owner's land, framing it (its diameter a sixth of the view height, never closer than 30% of the zoom range) */
function focusOwner(id) { const n = nameNations[id]; if (!terr || !n || !n.land) { const l = labels.get(id); if (l != null) focusTile(l); return; }
  const c = terr.camera, land = Math.max(1, n.land), diam = 2 * Math.sqrt(land / Math.PI), lo = c.minScale(), hi = c.maxScale();
  const s = Math.min(c.viewportHeight() / Math.max(diam * 6, 8), lo + (hi - lo) * 0.3); c.focus(n.sx / land + 0.5, n.sy / land + 0.5, c.clampScale(s), 1.0); }
// map_view.gd set_hover_owner / set_selected_owner + MapSurface: the surface highlights an owner once the pointer has rested
// 0.08 s on it (a pointer crossing nations on its way highlights none), else the selected one; the fill only up to 30,000
// tiles. Alliances and teammates tint borders green (gpu_map.gd _build_allies, rebuilt when they change).
// main.gd _draw_overlay_inner's aim preview: bombs and strikes a red disk of the blast (MIRV: its spread) with a crosshair and,
// for bombs, the target icon (red with a silo ready); builds the plate ghost (warship: its sprite), defense / SAM /
// artillery / airfield rings left to the range layer; a factory shows every own factory's reach
const PLATE_COL = { city: 0, port: 1, factory: 2, defense: 3, sam: 4, silo: 5, artillery: 6, airfield: 7, railgun: 8, bunker: 9 };
const AIM_NUKES = new Set(["atom", "hydrogen", "mirv", "mega", "mrv", "emp"]);
function aimPreview(a) {
  if (!a || a.tile == null || a.tile < 0 || !hud) return null;
  const rules = hud.ctx.rules, kind = a.kind || "", strike = (kind === "airfield" || kind === "railgun") && terr && terr.owner[a.tile] !== 1, nuke = AIM_NUKES.has(kind);
  let rr = 0; if (nuke) rr = kind === "mirv" ? Math.floor(1500 / Math.max(0.01, mapK)) : rules.nuke_radii(kind)[1]; else if (strike) rr = rules.nuke_radii(kind === "airfield" ? "airstrike" : "slug")[1];
  let silo = false; if (nuke) { const tick = units ? units.tick || 0 : 0; for (const st of overlay.structs) if (st.o === 1 && st.k === 5 && !(st.bt > 0)) { let busy = 0; for (const t of st.shots || []) if (tick - t < 90) busy++; if (busy < Math.max(1, st.level || 1)) { silo = true; break; } } }
  return { tile: a.tile, locked: !!a.locked, ok: !!a.ok, rr, red: nuke || strike, nuke, cross: nuke || strike, silo, warship: kind === "warship", ghost: !nuke && !strike && kind in PLATE_COL ? PLATE_COL[kind] : -1, factories: kind === "factory" ? 110 / Math.max(0.01, mapK) : 0 };
}
let selectedOwner = 0, wantHover = -1, wantAt = 0, allySig = "";
function wantSurfaceHover(id, delayS) { if (wantHover === id) return; wantHover = id; wantAt = performance.now() + delayS * 1000; }
function surfaceStep(now) {
  if (!terr) return;
  if (wantHover >= 0 && now >= wantAt) { const id = state ? wantHover : 0; wantHover = -1; terr.setHover(id, id > 0 && land && (land[id] || 0) <= 30000); }
  if (!hud || (now - (surfaceStep.t || 0)) < 250) return; surfaceStep.t = now;
  const st = hud.ctx.state, al = (st.raw.state && st.raw.state.allies) || {}, n = nationsInfo.length + 1, team = st.is_team_game();
  const sig = n + "|" + Object.keys(al).join(",") + (team ? "|t" + nationsInfo.map((_, i) => st.team_of(i + 1)).join(",") : "");
  if (sig === allySig) return; allySig = sig;
  const pairs = []; for (const k of Object.keys(al)) { const key = +k; pairs.push([Math.floor(key / 4096), key % 4096]); }
  if (team) { const by = new Map(); for (let id = 1; id < n; id++) { const t = st.team_of(id); if (!t) continue; if (!by.has(t)) by.set(t, []); by.get(t).push(id); }
    for (const ids of by.values()) for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) pairs.push([ids[a], ids[b]]); }
  terr.setAllies(n, pairs);
}
// map_input.gd _keyboard: WASD / arrows pan 0.55 view heights a second (not while typing)
const panKeys = new Set();
addEventListener("keydown", (e) => { const tg = e.target; if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.isContentEditable)) return; if (e.ctrlKey || e.metaKey || e.altKey) return; const k = PAN_KEY[e.code]; if (k) panKeys.add(e.code); });
addEventListener("keyup", (e) => panKeys.delete(e.code)); addEventListener("blur", () => panKeys.clear());
const PAN_KEY = { KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0], KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1] };
function keyPan(dt) { if (!terr || !panKeys.size) return; let x = 0, y = 0; for (const c of panKeys) { x += PAN_KEY[c][0]; y += PAN_KEY[c][1]; } const l = Math.hypot(x, y); if (l > 0) { terr.camera.pan(x / l, y / l, 0.55 * dt); if (hud) hud.map_moved(); } }
function aimSams(tile, kind) {
  if (!overlay || tile < 0) return 0; const x = tile % W, y = Math.floor(tile / W); let n = 0;
  for (const st of overlay.structs) { if (st.k !== 4 || st.o === 1 || (st.bt || 0) > 0) continue; if (hud && hud.ctx.state.are_allies(1, st.o)) continue; const r = samRange(st.level || 1) / Math.max(mapK, 0.01); if (rangeD2(st.tile, tile, W, H) <= r * r) n++; } // (ViewRules.range_d2, as RangeLayer counts its hot SAMs)
  void kind; void x; void y; return n;
}

// ---- the HUD
// auto quality (game/quality_governor.gd): ?autoq=0 turns it off for this run (the switch shows off, greyed out)
const gov = createGovernor(), autoqForcedOff = qs.get("autoq") === "0"; gov.enabled = !autoqForcedOff && localStorage.getItem("fcautoq") !== "0";
function govApply() {
  if (overlay && overlay.nameLayer) overlay.nameLayer.set_lod(namesPlaceMs(gov.level));
  if (terr) { const touch = (navigator.maxTouchPoints || 0) > 0 && matchMedia("(pointer:coarse)").matches; const cap = gov.level >= 3 && !touch && Math.min(devicePixelRatio || 1, +(localStorage.getItem("fcres") || 1.5)) >= 1.15 ? 1 : 0;
    if (cap !== (terr.dprCap || 0)) { terr.dprCap = cap; terr.resize(); if (overlay) overlay.resize(); } } // (GOV_RES_MIN_GAIN 1.15; not on touch devices)
}
let pause = null, help = null, busy = null, nextM = null, adminOk = false, adminFor = "", ranges = null, mapCodes = null, mapTiles = null, hoverOwner = 0, nameNations = [], snapDone = false, mapK = 1;
function makeHud() {
  hud = createHudRoot({
    send: intent, sfx: (id, db) => sfx(id, db || 0),
    vote: (on) => { voted = on; net.send(C.VOTE, { vote: on }); },
    qchat: (id, tile) => net && net.send(C.QCHAT, { id, tile: PHRASES[id] && PHRASES[id][2] && tile >= 0 ? tile : -1 }),
    mapName: () => mapName, focusTile: (t, z, d) => focusTile(t, z || 0, d || 0.8), focusOwner: (id) => focusOwner(id),
    tileScreen: (t) => (terr && t >= 0 ? tileCss((t % W) + 0.5, Math.floor(t / W) + 0.5) : null),
    tileAt: (p) => uiToTile(p), worldToUi: (x, y) => { const c = terr ? tileCss(x, y) : null; return c ? cssToUi(c[0], c[1]) : null; },
    pxPerTile: () => (terr ? view().zoom / view().dpr / uiScale() : 1), labelTile: (id) => labels.get(id) ?? -1, aimSams,
    stars: () => walletStars, payAward: (n) => { if (n > 0 && net && net.local && !session.guest && session.token) acct.solo(n).then((w) => { walletStars = (w && w.stars) | 0; }).catch(() => {}); else if (n > 0) setTimeout(refreshWallet, 4000); /* (online: the match server pays; read the wallet again) */ },
    hasUnlock: (k) => { const it = arsenalByKey(k) || ARSENAL_ITEMS.find((i) => i.local_id === k); return unlocks().has(it ? it.local_id : k); }, openArsenal: (key) => { if (arsenalW) arsenalW.open(key || undefined); }, // (the build bar asks by key, "reinforce"; the wallet and the saved list hold the local id, "reinf")
    offline: () => !!(net && net.local), toTitle: () => { if (net) net.leave(); saveSeat(curUrl, ""); location.href = location.pathname; },
    musicOn: () => !isMuted(), toggleMusic: () => setMuted(!isMuted()),
    toggleHelp: () => help.toggle(), openSettings: () => pause.open("settings"), openMenu: () => pause.open("menu"),
    closeOverlays: () => help.close() || pause.close(), pauseOpen: () => pause.is_open,
    world: (name, a) => { if (name === "selectedUnit" && units) units.selected = a > 0 ? a : 0; if (name === "aim" && overlay) overlay.aim = aimPreview(a);
      if (ranges) { if (name === "aim") ranges.set_aim(a ? (a.mode === "nuke" ? "nuke" : "build") : "", a ? a.tile : -1, a ? a.kind : "", a ? a.level || 1 : 1); else if (name === "rangeMode") ranges.set_mode(a || "auto"); else if (name === "hoverOwner") { hoverOwner = a || 0; ranges.set_hover_owner(hoverOwner); wantSurfaceHover(hoverOwner > 0 ? hoverOwner : selectedOwner, 0.08); } else if (name === "selectedOwner") { selectedOwner = a || 0; if (hoverOwner <= 0) wantSurfaceHover(selectedOwner, 0); } else if (name === "rangeOwner") ranges.set_range_owner(a || 0); else if (name === "rangeFocus") ranges.set_focus_tile(a == null ? -1 : a, 12 / Math.max(0.01, view().zoom / view().dpr)); } /* (map_view.gd set_range_focus: within 12 screen px) */ },
  });
  // The tutorial / tips state follows the account (Godot's progress blob: settings.tutorial, tutorial_off, tips_seen), so a signed-in player is not taught again on a new browser.
  if (session.token && !session.guest) {
    const KEYS = ["tutorial", "tutorial_off", "tips_seen"]; let pushT = 0, applying = false;
    const set0 = hud.ctx.set_setting.bind(hud.ctx);
    hud.ctx.set_setting = (k, v) => { set0(k, v); if (!applying && KEYS.includes(k)) { clearTimeout(pushT); pushT = setTimeout(async () => { try { const p = await acct.progress(); p.settings = Object.assign({}, p.settings, Object.fromEntries(KEYS.filter((x) => x in hud.ctx.settings).map((x) => [x, hud.ctx.settings[x]]))); await acct.saveProgress(p); } catch {} }, 4000); } };
    acct.progress().then((p) => { const st = (p && p.settings) || {}; applying = true; for (const k of KEYS) if (k in st) set0(k, st[k]); applying = false;
      if (!("tutorial_off" in st) && !("tutorial" in st)) hud.ctx.set_setting("tutorial_off", true); /* an account that never recorded the tutorial is not new: tips stay off (Settings has the switch) */ if (hud.coach && hud.coach.dismiss && st.tutorial) hud.coach.dismiss(); }).catch(() => {});
  }
  pause = createPauseMenu(hud.ctx, hud.layers.top, {
    leave: () => hud.ctx.hooks && (net && net.leave(), saveSeat(curUrl, ""), (location.href = location.pathname)), musicOn: () => !isMuted(), setMusic: (on) => setMuted(!on),
    showNames: () => localStorage.getItem("fcnames") !== "0", setNames: (on) => { localStorage.setItem("fcnames", on ? "1" : "0"); if (overlay) overlay.showNames = on; },
    sharpness: () => +(localStorage.getItem("fcres") || 1.5), setSharpness: (v) => { localStorage.setItem("fcres", String(v)); if (terr) terr.fit(); },
    devStats: () => localStorage.getItem("fcdebug") === "1", setDevStats: (on) => { localStorage.setItem("fcdebug", on ? "1" : "0"); dev.style.display = on || qs.get("debug") ? "block" : "none"; },
    chatOff: () => localStorage.getItem("fcqoff") === "1", setChatOff: (on) => localStorage.setItem("fcqoff", on ? "1" : "0"),
    help: () => help.open(), inMatch: () => !!state, canSpeed: () => !!(net && net.local), setSpeed: (x) => net && net.speed && net.speed(x),
    autoQuality: () => gov.enabled, autoQualityLocked: () => autoqForcedOff, setAutoQuality: (on) => { localStorage.setItem("fcautoq", on ? "1" : "0"); if (gov.set_enabled(on)) govApply(); },
    staffOrAdmin: () => qs.get("staging") === "1" || adminOk, nextMatch: () => nextM && nextM.open(mapName || "", false),
    newPlayer: () => { for (const k of ["fctut", "fctips", "fcmatches"]) localStorage.removeItem(k); localStorage.setItem("fctutnow", "1"); goJoin("", false, "", true); },
  });
  help = createHelpOverlay(hud.ctx, hud.layers.top);
  addEventListener("keydown", (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    if (e.code === "Escape" && !pause.is_open && !hud.interact.escape() && !help.close() && state) { pause.open("menu"); e.preventDefault(); return; }
    if (e.code === "Escape" && pause.is_open) { pause.close(); e.preventDefault(); return; }
    if (e.code === "KeyM" && !e.ctrlKey && !e.metaKey) { setMuted(!isMuted()); hud.topbar.refresh(); return; }
    if (e.code === "Home" && labels.has(1)) { focusOwner(1); return; } // (main.gd KEY_HOME: focus_owner(PLAYER))
    if (hud.key(e)) e.preventDefault();
  });
}

let joinRanked = false, soloPlay = false;
let net = null, playerName = NAME, joinMode = "", partyKey = "";
const OFFLINE = qs.get("offline") !== "0" && localStorage.getItem("fcoffline") !== "0"; // PLAY SOLO runs the match in this page (the sim port); ?offline=0 uses a server room instead
let attract = null;
const stopAttract = () => { if (attract) { attract.stop(); attract = null; } };
let soloOpts = null, soloMenu = null; // what the PLAY SOLO panel picked (map, difficulty, bots, colour) for the next offline match
const splash = (f, a) => { try { window.fcSplash && window.fcSplash[f](a); } catch {} }; // (the loading page again while a round loads)
function startLocal() { stopAttract(); splash("begin"); splash("stage", "map"); const so = soloOpts || {}; // the match runs in this page's worker (src/host); the viewer cannot tell it from a server
  status = "offline"; net = connectLocal({ maps: MAPS, mapId: so.mapId || "world", mapIndex: so.mapIndex | 0, diff: so.diff ?? 1, color: so.color, capitals: so.capitals ?? (qs.get("capitals") !== "0"), bots: so.bots ?? Math.max(0, Math.min(200, +qs.get("bots") || 0)) }, onPacket, (s, detail) => { status = s === "open" ? "offline, joining" : s; if (s === "open") { mark("worker ready"); splash("stage", "nations"); net.join(playerName, { mode: "ffa" }); } if (s === "error") { splash("done"); hud && hud.toast("The offline match could not start" + (detail ? ": " + String(detail).split("\n")[0].slice(0, 120) : ""), "bad"); } });
}
// Resume (net/mp_node.gd _lost_connection / _poll_reconnect, mp_host.gd _resume): S_HELLO carries a one-time token; when the socket drops in a match, a new
// socket sends C_JOIN {resume} every 2.2 s for 30 s (RESUME_GRACE_MS) and the host puts the person back in their seat with a fresh HELLO and snapshot.
const RESUME_GRACE_MS = 30000, RESUME_RETRY_MS = 2200;
let resumeToken = "", retry = null, curUrl = "", autoResume = false;
// the seat survives a page reload (mp_node.gd _save_resume / saved_resume: sessionStorage, one key per room address)
const seatKey = (u) => "frontline.resume:" + u;
// (the seat is stored as "token|time of the last sign of life": the host frees a seat 30 s after the socket drops, so a seat older than SEAT_MAX_AGE_MS is gone
// anyway: a Chromebook that slept for an hour must not go through reconnect attempts that can only fail)
const SEAT_MAX_AGE_MS = 60000;
const savedSeat = (u) => { try { const [t, at] = String(sessionStorage.getItem(seatKey(u)) || "").split("|"); if (t && t.length === 64 && Date.now() - (+at || 0) <= SEAT_MAX_AGE_MS) return t; if (t) sessionStorage.removeItem(seatKey(u)); return ""; } catch { return ""; } };
const saveSeat = (u, t) => { try { if (t) sessionStorage.setItem(seatKey(u), t + "|" + Date.now()); else sessionStorage.removeItem(seatKey(u)); } catch {} };
/** back to the title with a note: a full reload, as Leave does, so no panel of the lost match stays up (the note shows once the title is back) */
function leaveWithNote(msg) {  try { sessionStorage.setItem("fcnote", msg); } catch {} saveSeat(curUrl, ""); net = null; location.replace(location.pathname); }
let lastAlive = Date.now(); // (wall clock of the last packet from the host: a jump past it means the machine slept)
/** the title: a seat saved on room 1, 2 or 3 is taken back at once (net_lobby_model.gd resume_from_title) */
function resumeFromTitle() { if (net || soloPlay || qs.get("replay")) return false; for (const n of [1, 2, 3]) { const u = WS.endsWith("/ws") && n > 1 ? WS + n : WS, t = savedSeat(u); if (t) { goResume(u, t); return true; } } return false; }
function goResume(url, token) { if (net) return; playerName = nameNow() || NAME; joinMode = ""; joinRanked = false; partyKey = ""; soloPlay = false; unlock(); if (title) title.hide(); start({ url, token }); }
function lost(sock) {
  if (retry || soloPlay || !terr || ended || !resumeToken || qs.get("replay") || !sock || net !== sock) return false;
  if (Date.now() - lastAlive > SEAT_MAX_AGE_MS - 15000) { // the host stopped hearing from us long ago (sleep, hibernate, lid closed): the seat is gone, so don't try
    leaveWithNote("You were away for a while, so the match went on without you."); return true; }
  retry = { until: Date.now() + RESUME_GRACE_MS, at: 0 }; status = "reconnecting"; hud && hud.toast("Connection lost. Reconnecting…", "info"); return true;
}
function pollResume(_perfNow) {
  const now = Date.now(); // (not performance.now(): that clock stops while the machine sleeps)
  if (!retry || now < retry.at) return;
  if (now >= retry.until) { retry = null; net = null; resumeToken = ""; leaveWithNote("Could not rejoin the match: it went on without you."); return; }
  retry.at = now + RESUME_RETRY_MS; if (net && net.ws && net.ws.readyState <= 1) net.close(); // (an attempt still waiting is dropped)
  const n = connect(roomWs(joinMode), onPacket, (s) => { if (s === "open") n.send(C.JOIN, { resume: resumeToken }); else if ((s === "closed" || s === "error") && !retry) lost(n); });
  net = n;
}
function start(resumeAs = null) { stopAttract(); if (OFFLINE && soloPlay) return startLocal(); splash("begin"); const mine = {}; curUrl = resumeAs ? resumeAs.url : roomWs(joinMode); autoResume = !!resumeAs; mine.net = net = connect(curUrl, onPacket, (s) => { status = s === "open" ? "open, joining" : s; if ((s === "error" || s === "closed") && !soloPlay) splash("done"); if (s === "open" && resumeAs) { mark("ws open (resume)"); net.send(C.JOIN, { resume: resumeAs.token }); } else if (s === "open") { mark("ws open"); splash("stage", "map"); net.join(playerName, { token: session.guest ? "" : session.token || "", mode: joinMode, party: partyKey, ranked: joinRanked, flag: session.guest ? "" : localStorage.getItem("fcflag") || "", skin: session.guest ? "" : localStorage.getItem("fcskin") || "", unlocked: [...unlocks()] }); }
  if ((s === "error" || s === "closed") && lost(mine.net)) { /* a match in progress: reconnect with the resume token */ }
  else if ((s === "error" || s === "closed") && soloPlay && status !== "joined" && !terr) { net = null; startLocal(); } /* no server reachable: Play solo runs the match in this page instead */
  else if ((s === "error" || s === "closed") && !soloPlay && !terr && net && net === mine.net) { // never got into a match (server down or unreachable): back to the title, as Godot's lobby model does
    net = null; if (quick) quick.leave(); if (title) title.show(); hud && hud.toast("The server did not answer. Try again in a moment.", "bad"); } }); }
const procMs = {}, procN = {}; // wall time per packet type (inflate waits included): the sum of a tick's packets must stay well under 100 ms or the viewer falls behind the host
async function onPacket(type, pay) { const t0 = performance.now(), wn = Date.now(); if (wn - lastAlive > 5000 && resumeToken) saveSeat(curUrl, resumeToken); lastAlive = wn; try { return await onPacketIn(type, pay); } finally { procMs[type] = (procMs[type] || 0) + performance.now() - t0; procN[type] = (procN[type] || 0) + 1; } }
async function onPacketIn(type, pay) {
  if (type === S.HELLO) {
    mark("hello"); const hl = decode(pay);
    resumeToken = typeof hl.resume === "string" && hl.resume.length === 64 ? hl.resume : ""; saveSeat(curUrl, resumeToken); if (retry) { retry = null; hud && hud.toast("Reconnected to the match.", "good"); }
    busy = busy || createBusyChip(uiRoot()); if (!terr) busy.show_text("Deploying a new world…  0%");
    ids = ids || await mapIds(MAPS); if (!terr) busy.show_text("Deploying a new world…  30%");
    curMapId = ids[Math.min(hl.map_i, ids.length - 1)]; curMapIdx = hl.map_i | 0; const m = await loadMap(MAPS, curMapId); busy.show_text("Deploying a new world…  80%"); setTimeout(() => busy.hide_chip(), 0);
    mark("map loaded"); W = m.w; H = m.h; mapName = m.name; mapCodes = m.codes; mapTiles = m.tiles || null; mapK = (m.meta && +m.meta.k_lin) || 1; if (units) units.k = mapK; if (overlay) overlay.k = mapK;
    if (terr && (terr.w !== W || terr.h !== H)) { location.reload(); return; } // another map: start over
    if (!terr) {
      try { terr = createTerritory(canvas, W, H, m.codes, m.tiles || null); } catch (e) { noGL(e); return; } stDirty = true; terr.track = statsTrack; terr.onClear = () => { stDirty = true; };
      terr.w = W; terr.h = H; terr.fit();
      /* the aim preview follows a mouse (main.gd _draw_overlay_inner draws it at the mouse position); touch keeps it on the tile */
      canvas.addEventListener("pointermove", (e) => { if (!overlay) return; if (e.pointerType !== "mouse") { overlay.mouse = null; return; } const r = canvas.getBoundingClientRect(), d = view().dpr; overlay.mouse = [(e.clientX - r.left) * d, (e.clientY - r.top) * d]; });
      canvas.addEventListener("pointerleave", () => { if (overlay) overlay.mouse = null; });
      attachControls(canvas, terr, onTap, onHold, {
        onHover: (x, y) => { const t = x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x; if (t >= 0) lastHoverTile = t; /* CUSTOM: the console aims at the cursor like Godot (game/shop.gd), not only at the last tap: a typed command had no tile until you clicked the map */ if (ranges) ranges.set_hover_tile(t, (14 * view().dpr) / Math.max(view().zoom, 1e-3)); if (hud) hud.hover(t); },
        onHoldProgress: (cx, cy, k) => hud && hud.hold(k < 0 ? null : cssToUi(cx, cy), k),
        onMove: () => hud && hud.map_moved(),
      });
      addEventListener("resize", () => terr.resize()); // (not fit(): that snapped the camera back to the whole map)
      // CUSTOM (owner 2026-12-27, a screenshot on iPad Safari: the terrain stopped 3/4 across the screen): the window "resize" event is not fired for every viewport change there (toolbars, rotation, split view), so the canvas also follows its own CSS size and the visual viewport
      if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => terr.resize()).observe(canvas);
      if (window.visualViewport) visualViewport.addEventListener("resize", () => terr.resize());
    } else terr.clearOwners(); // a new round on the same map
    nationsInfo = hl.nations; ended = false; voted = false; state = null; lobby = null; replayCode = ""; lastResult = null;
    applyPalette();
    if (!overlay) { overlay = await createOverlay(document.getElementById("o"), terr, ASSETS); overlay.showNames = localStorage.getItem("fcnames") !== "0"; units = await createUnits(ASSETS); units.k = mapK; units.ownerAt = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? terr.owner[y * W + x] : 0); overlay.k = mapK; overlay.roads = createRoads(ASSETS + "/..");
      { const statusImg = new Image(); statusImg.src = ASSETS + "/status.png"; const flagCache = new Map();
        overlay.nameLayer = createNames({ statusImg, troopText: fmtTroops, troopsOf: (id) => { const ow = hud && hud.ctx.state.get_owner(id); return ow ? ow.troops || 0 : 0; }, flagImg: (c) => { let im = flagCache.get(c); if (!im) { im = new Image(); im.src = `${ASSETS}/../flags/${encodeURIComponent(c)}.svg`; flagCache.set(c, im); } return im; } });
        overlay.capitals = () => (hud ? hud.ctx.state.capitals() : null); overlay.nameData = () => ({ k: mapK, W, H, owner: terr.owner, fall: terr.fall, tileBytes: mapTiles, nations: nameNations, spawnPhase: !!hud && hud.ctx.state.stateName === "pick", hover: hoverOwner }); }
      overlay.glow = createFalloutGlow(W, H); overlay.glowTick = () => (hud ? hud.ctx.state.render_tick : 0);
      overlay.fx = createFx(ASSETS + "/../map_fx/map_fx.png"); overlay.fx.k = mapK; overlay.fx.W = W; overlay.fx.warheadsFlying = () => units.lists.missiles.filter((m) => m.nk === 3).length; units.onSamHit = (u, v) => overlay.fx.sam(u, v); units.onShipLost = (u, v) => overlay.fx.pop(Math.floor(u) + 0.5, Math.floor(v) + 0.5); /* (map_view.gd _on_unit_removed: a destroyed ship pops) */
      overlay.fronts = createFronts(); overlay.frontData = () => ({ k: mapK, playing: !!hud && hud.ctx.state.stateName === "play", attacks: (hud && hud.ctx.state.attacks()) || [], owner: terr.owner, mine: terr.mine, W, H, kindOf: (id) => { const o = hud && hud.ctx.state.get_owner(id); return o ? o.kind : 0; } });
      overlay.ranges = ranges = createRanges({ me: () => 1, allies: (a, b) => !!(hud && hud.ctx.state.are_allies(a, b)), ownerAt: (t) => terr.owner[t], isWater: (t) => mapCodes[t] === 0, color: (o) => overlay.colors[o] || [136, 136, 136], k: () => mapK }); }
    if (!hud) makeHud();
    hud.hello(hl, { codes: m.codes, w: W, h: H, name: m.name, meta: m.meta }); hud.owner_array(terr.owner, terr.fall); hud.units(units.lists);
    overlay.colors = curPal; overlay.units = units; units.H = H; overlay.structs = []; overlay.ruins = []; overlay.structAt = (t) => structsAt.has(t); mark("sprites + gl ready"); status = "joined"; splash("done");
  } else if (!terr || !hud) {
    return; // packets before the map is ready are rare (the server waits for the client); drop them rather than guess
  } else if (type === S.SNAPSHOT) {
    mark("snapshot"); snapDone = false; if (overlay && overlay.glow) overlay.glow.reset(); terr.clearOwners(); terr.clearFallout(); /* the snapshot's S_FALLOUT (right after) is the whole picture */ const r = tilesPacket(await inflateRaw(pay)); terr.apply(r.tiles, r.owners);
  } else if (type === S.FALLOUT) { const r = falloutPacket(await inflateRaw(pay)); terr.setFallout(r.tiles, r.owners);
    // fresh fallout glows (rep.gd apply_fallout: only after the snapshot's first delta, once the match has started)
    if (snapDone && overlay && overlay.glow && hud && hud.ctx.state.stateName === "play") { const now = performance.now(); for (let i = 0; i < r.tiles.length; i++) if (r.owners[i] === 1) overlay.glow.on_fallout(r.tiles[i], now); }
  } else if (type === S.DELTA) { snapDone = true;
    const r = tilesPacket(await inflateRaw(pay));
    if (snapDone && overlay && structsAt) { const now = performance.now(); for (let i = 0; i < r.tiles.length; i++) if (r.owners[i] === 1 && terr.owner[r.tiles[i]] !== 1 && structsAt.has(r.tiles[i])) overlay.addFloat(r.tiles[i], "Captured", [102, 224, 140], now); } // (game/map.gd _set_owner: a structure taken, GREEN)
    terr.apply(r.tiles, r.owners); deltaTiles += r.tiles.length;
  } else if (type === S.NATIONS) {
    nations = nationsPacket(await inflateRaw(pay)); hud.nations(nations);
  } else if (type === S.MINE) {
    const p = decode(pay); const n = nationsPacket(await inflateRaw(p[0]));
    const L = decode(await inflateRaw(p[1])); netMeter.mine(L.ack || 0, n.length ? n[0].land || 0 : 0, performance.now()); hud.mine(n.length ? n[0] : null, (L.attacks || []).filter((a) => a.aid > 0));
  } else if (type === S.LISTS) {
    const L = decode(await inflateRaw(pay));
    if (L.ruinlist) overlay.ruins = L.ruinlist;
    if (L.structs) { overlay.structs = L.structs; structsAt = new Map(L.structs.map((st) => [st.tile, st])); scaffolds = 0; }
    if (L.rails && overlay.roads) overlay.roads.set(L.rails, W);
    if (units) units.ingest(L);
    hud.lists(L);
  } else if (type === S.STIMERS) {
    for (const t of structTimers(await inflateRaw(pay))) { const st = structsAt.get(t.tile); if (st) { st.bt = t.bt; if (t.hp >= 0) st.hp = t.hp; st.shots = t.shots; } }
  } else if (type === S.STATE) {
    state = decode(pay); if (typeof state.tick === "number" && lastTick >= 0) simOff = state.tick - (lastTick + 1); // CUSTOM: S_TICK counts the host's packets (_ntick), not the sim's ticks (reload stamps, alliance ends and munition starts are sim ticks), so keep the difference S_STATE shows
    hud.state(state);
  } else if (type === S.LOBBY) {
    lobby = decode(pay); hud.lobby(lobby);
    if (soloPlay && lobby.on && !lobby.waiting && !voted && !lobby.voted && !lobby.vote_started && (lobby.humans ?? lobby.players) >= (lobby.vote_min ?? 2)) { voted = true; net.send(C.VOTE, { vote: true }); } // Play solo: vote as soon as the server allows it
  } else if (type === S.NATION_INFO) { // a late joiner (or a reconnect): [[id, name, #color, alive, human, flag, skin], ...]
    const a = decode(pay);
    for (const [id, name, color, alive, human, flag, skin] of a) { if (id < 1) continue; const o = nationsInfo[id - 1] || []; nationsInfo[id - 1] = [name, color, false, false, human, o[5] || false, alive, flag || "", skin || ""]; }
    hud.nation_info(a); applyPalette();
  } else if (type === S.TEAMS) { hud.teams(decode(pay));
  } else if (type === S.RESULT) { lastResult = decode(pay); overExtra();
  } else if (type === S.EVENT) {
    onEvent(decode(pay));
  } else if (type === S.END) {
    ended = true; saveSeat(curUrl, ""); { const d = decode(pay); endWin = d && (d.winner ?? d.win ?? null); hud.end(d); } overExtra(); sfx(endWin === 1 ? "victory" : "defeat");
  } else if (type === S.REJECT) { splash("done");
    retry = null; resumeToken = ""; saveSeat(curUrl, ""); const quiet = autoResume && String((decode(pay) || {}).reason) === "resume_expired"; autoResume = false;
    const r = decode(pay); status = "rejected: " + JSON.stringify(r);
    // back to the title (Godot: the lobby model frees the node): a "not now" keeps the player in line for the next room
    const line = quick && quick.refused(String(r.reason || "")); if (net) { try { net.close(); } catch {} net = null; } if (title) title.show();
    if (quiet) { /* a saved seat that is gone: nothing to say */ } else if (line) hud.toast("That match just started or filled up: you're in line for the next one.", "info"); else hud.toast(r.reason === "resume_expired" ? "Your seat is gone: the match moved on without you." : "The server refused the join: " + (r.reason || "?"), "bad");
  } else if (type === S.TICK) {
    lastTick = new DataView(pay.buffer, pay.byteOffset, pay.byteLength).getUint32(0, true); ticks++; netMeter.tick(lastTick, performance.now()); if (units) units.setTick(lastTick + simOff, performance.now()); hud.tick(lastTick + simOff); net.ack(lastTick);
    // CUSTOM desync check (mp_client.gd S_TICK): the host's sampled ownership hash for this tick; another value = a missed or wrong packet, so ask for a snapshot (at most every 5 s)
    if (pay.length >= 8 && terr && terr.owner) { const want = new DataView(pay.buffer, pay.byteOffset, pay.byteLength).getUint32(4, true), mine = sampleHash(terr.owner, lastTick, mapCodes); if (mine !== want) { desyncs++; if (net.resync && performance.now() - resyncAt >= 5000) { resyncAt = performance.now(); net.resync(); } } }
  }
}
function overExtra() { // the results screen's web-only lines: the ranked result and the replay link
  const nodes = [];
  if (lastResult && lastResult.ranked) { const d = document.createElement("div"); d.style.cssText = "font-size:14px;font-weight:700;color:#f3b34f"; d.textContent = `Ranked: #${lastResult.placement} · Elo ${lastResult.elo_before} → ${lastResult.elo_after}`; nodes.push(d); }
  if (replayCode) { const a = document.createElement("a"); a.href = `?replay=${encodeURIComponent(replayCode)}`; a.target = "_blank"; a.textContent = "Watch the replay"; a.style.cssText = "pointer-events:auto;color:#4ec3ff;font-size:13px;font-weight:600"; nodes.push(a); }
  hud.set_over_extra(nodes);
}
// game/audio.gd _audio_mood: a fight is an attack of mine on another nation or one on me (neutral land is not a fight), or a bomb that involves me
function fightingNow() { if (!hud) return false; const st = hud.ctx.state; for (const a of st.attacks() || []) if (a.t > 0) return true; for (const a of st.raw.incoming || []) if (a.a > 0) return true; return false; }
function onEvent(e) {
  if (!e) return;
  if (e.type === "console") { if (con.owner) con.answer(e); else if (e.text) hud.toast(e.text); return; }
  if (e.type === "qchat") { const ph = PHRASES[e.id]; if (ph && e.actor > 0 && localStorage.getItem("fcqoff") !== "1") { hud.toast(nameOf(e.actor) + ": " + ph[0], "info"); if (e.tile >= 0 && e.tile < W * H && ph[2] && overlay) overlay.addFloatAt(e.tile % W, (e.tile / W) | 0, "! " + ph[0], [255, 217, 77], performance.now()); } /* (net/quick_chat.gd show: an info note, a ping a map float at the tile) */ return; }
  if (e.type === "replay") { replayCode = e.code || ""; if (ended) overExtra(); return; }
  if (e.type === "pop") { if (hud.ctx.pops_enabled()) pop(e.n, e.p || 0); return; } // (Settings: Border pop sound)
  if (e.type === "sfx") { sfx(e.key, e.vol || 0, 0.04, e.pitch > 0 ? e.pitch : -1); return; } /* (sfx(key, volDb, pitchJitter, pitch): the pitch went in as the jitter, so every host sound played at a random 0.25x-2x speed: the SAM shot sounded like another file) */ // (the battle music follows real fights, see fightingNow: audio.gd _audio_mood)
  if (e.type === "nuke_launch") { if (e.actor === 1 || e.target === 1) fightAt = performance.now(); if (e.actor === 1) sfx(e.kind === 9 ? "mirv_launch" : (e.kind === 8 || e.kind === 11) ? "hydrogen_launch" : "atom_launch"); else if (e.target === 1) sfx("nuke_warning"); return; }
  if (e.type === "nuke_hit") {
    const t = e.tile; if (t < 0 || t >= W * H) return; const mineHit = e.actor === 1 || e.target === 1; if (mineHit) fightAt = performance.now();
    if (terr) terr.camera.shakeAt((t % W) + 0.5, ((t / W) | 0) + 0.5, e.nk === 1 || e.nk === 4 ? 0.9 : 0.5); // (game/nukes.gd detonate: hydrogen and Mega shake harder)
    if (overlay && overlay.fx) overlay.fx.nuke(e.nk, t, Math.max(0, Math.min(1000, e.radius || 0))); else if (units) units.boom((t % W) + .5, ((t / W) | 0) + .5, Math.min(1000, e.radius || 0), e.nk, performance.now());
    if (e.nk === 9) return; // (an EMP has no blast: no explosion sound)
    sfx((e.kind === 8 || e.kind === 11) && e.nk !== 3 ? "hydrogen_hit" : "atom_hit", mineHit ? 0 : -8); return;
  }
  if (e.type === "sam") { sfx("sam_hit"); return; }
  hud.event(e);
}
// the map's pointer: CSS px -> the HUD's logical px
function onTap(x, y, e) { if (!hud) return; const tile = x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x; lastTapTile = tile; if (tile >= 0) lastHoverTile = tile; unlock(); hud.click(tile, e ? cssToUi(e.clientX, e.clientY) : null); }
function onHold(x, y, cx, cy) { if (!hud) return; const tile = x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x; lastTapTile = tile; hud.context(tile, cssToUi(cx, cy)); }
addEventListener("pagehide", () => net && net.leave());

async function watchReplay(src) { // a recorded match played through onPacket; every send goes nowhere
  net = { send() {}, ack() {}, leave() {}, join() {}, close() {} }; status = "replay, loading";
  const bar = document.createElement("div"); bar.style.cssText = "position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:9;background:rgba(19,27,48,.92);color:#eef2ff;border:1px solid #3a4a75;border-radius:10px;padding:6px 10px;font:600 13px Rubik,system-ui;display:flex;gap:6px;align-items:center";
  bar.textContent = "Loading replay…"; document.body.appendChild(bar);
  let packets; try { packets = await loadReplay(src); } catch (e) { bar.textContent = "Replay: " + e.message; return; }
  const p = createPlayer(packets, onPacket, (t, total, done) => { const s = bar.querySelector("#rpt"); if (s) s.textContent = done ? "End" : `${Math.round((100 * t) / total)}%`; });
  bar.innerHTML = `<span>Replay</span><span id=rpt>0%</span>` + [[0, "Pause"], [1, "1x"], [2, "2x"], [4, "4x"], [8, "8x"]].map(([s, l]) => `<button data-s=${s} style="padding:4px 8px;border:0;border-radius:7px;background:#27324d;color:#fff;font:700 12px Rubik,system-ui;cursor:pointer">${l}</button>`).join("");
  for (const b of bar.querySelectorAll("[data-s]")) b.onclick = () => p.setSpeed(+b.dataset.s);
  status = "replay"; p.start(); { const rs = +(new URLSearchParams(location.search).get("rspeed") || 0); if (rs > 0) p.setSpeed(Math.min(64, rs)); } // (?rspeed=N: start at N x)
}
// ---- the title screen (client_hud.gd's title part: title_screen.gd, party panel, Account, Arsenal, Locker, the hub)
let title = null, hubM = null, quick = null, walletStars = 0, account = null, arsenalW = null, cratesW = null;
const signedIn = () => !!session.token && !session.guest;
const nameNow = () => (signedIn() ? session.username : session.username || localStorage.getItem("fcname") || "");
function noGL(e) { // (old Safari/iOS before 15, blocked or crashed GPU: say so instead of showing an empty page)
  const d = document.createElement("div"); d.style.cssText = "position:fixed;inset:0;z-index:99;display:flex;align-items:center;justify-content:center;background:#070b1c;color:#eef2ff;font:600 16px Rubik,system-ui;text-align:center;padding:24px";
  d.innerHTML = "<div style='max-width:420px;line-height:1.5'>This browser could not start the game's graphics (WebGL 2).<br><span style='font-weight:500;color:#adbadb'>Update your browser or iOS, turn on hardware acceleration, then reload.</span><br><br><button style='font:700 15px Rubik,system-ui;padding:10px 18px;border:0;border-radius:10px;background:#ffb547;color:#1a1105' onclick='location.reload()'>Reload</button></div>"; document.body.append(d); console.error(e);
}
// ---- a match a friend's browser hosts (net/mp_node.gd start_p2p_host / start_p2p_client): the leader's page runs the match in its worker (host/room.js) and
// every other party member connects to it over WebRTC (rtc.js); the hub only carries the offers, answers and candidates. No Stars, no Elo, no reconnecting.
let rtcHost = null, rtcClient = null, rtcHeld = [];
function rtcIn(from, kind, data) { if (rtcHost) rtcHost.rtcIn(from, kind, data); else if (rtcClient) rtcClient.rtcIn(from, kind, data); else if (rtcHeld.length < 64) rtcHeld.push([from, kind, data]); } // (a friend's offer can beat our own setup)
function flushRtc() { const held = rtcHeld; rtcHeld = []; for (const a of held) rtcIn(...a); }
function p2pGo(hostUid, ice, mode, key) {
  if (net) return; playerName = nameNow() || NAME; joinMode = ""; joinRanked = false; partyKey = key || ""; soloPlay = false; unlock(); if (quick) quick.leave();
  if (title) title.hide(); for (const w of [account, arsenalW, cratesW]) if (w && w.is_open) w.close(); if (help) help.close(); if (pause) pause.close();
  stopAttract(); splash("begin"); curUrl = "rtc:" + hostUid;
  if (hostUid === hubM.me) startHostP2p(ice); else startRtcJoin(hostUid, ice);
}
function startHostP2p(ice) {
  splash("stage", "map"); const people = Math.max(2, Math.min(8, ((hubM.state && hubM.state.members) || []).length));
  status = "hosting"; net = connectLocal({ maps: MAPS, mapId: "world", mapIndex: 0, diff: 1, bots: 12, multi: true, maxHumans: people }, onPacket, (s, detail) => {
    status = s === "open" ? "hosting, joining" : s;
    if (s === "open") { mark("worker ready"); splash("stage", "nations"); net.join(playerName, { mode: "ffa" }); hud && hud.toast("You're hosting. Keep this tab open: the match ends for everyone if you close it.", "info"); }
    if (s === "error") { splash("done"); hud && hud.toast("The match could not start" + (detail ? ": " + String(detail).split("\n")[0].slice(0, 120) : ""), "bad"); }
  }, (peer, u8) => { if (rtcHost) rtcHost.send(peer, u8); });
  rtcHost = createRtcHost({ ice, signal: hubM.signal }, { open() {}, packet: (peer, u8) => net && net.relay(peer, u8.slice()), close: (peer) => net && net.gone(peer) });
  flushRtc();
}
function startRtcJoin(hostUid, ice) {
  splash("stage", "map"); status = "connecting to the host"; const mine = {};
  mine.net = net = rtcClient = connectRtc({ hostUid, ice, signal: hubM.signal }, onPacket, (s) => {
    if (net !== mine.net) return; status = s === "open" ? "open, joining" : s;
    if (s === "open") net.join(playerName, { mode: "ffa" });
    else if (s === "closed" || s === "error") {
      if (terr) { hud && hud.toast("The host left the match.", "bad"); setTimeout(() => { location.href = location.pathname; }, 3000); }
      else { net = null; rtcClient = null; splash("done"); if (title) title.show(); hud && hud.toast("Could not reach your friend's browser. A network between you may block direct links.", "bad"); }
    }
  });
  flushRtc();
}
function goJoin(mode, ranked, key = "", solo = false) {
  if (net) return; playerName = nameNow() || NAME; joinMode = mode || ""; joinRanked = !!ranked; partyKey = key || ""; soloPlay = solo; unlock();
  if (title) title.hide(); for (const w of [account, arsenalW, cratesW]) if (w && w.is_open) w.close(); if (help) help.close(); if (pause) pause.close();
  start();
}
async function refreshWallet() { if (!session.token) return; try { const w = await acct.wallet(); walletStars = (w && w.stars) | 0; if (Array.isArray(w.unlocked)) localStorage.setItem("fcunlocks", JSON.stringify(w.unlocked)); } catch { /* offline: keep the last number */ } }
let titlePending = null;
function startTitle() {
  if (window.fcSplash) window.fcSplash.stage("interface");
  if (!hud) makeHud();
  const ctx = hud.ctx, top = hud.layers.top;
  hubM = createHub(WS, {
    onChange: () => hud.waiting.set_top_commander(hubM.top_commander), onGo: (key, mode, ranked) => { if (quick) quick.leave(); /* a party formed on the hub room reaches the other rooms through the room sync: give it a moment */ if (roomOf(mode) !== 1) setTimeout(() => goJoin(mode, ranked, key), 1600); else goJoin(mode, ranked, key); }, onNotice: (t) => hud.toast(t, "info"), nameOf: nameNow, onP2pGo: p2pGo, onRtc: rtcIn });
  quick = createQuickPlay(hubM, (kind) => { const [mode, ranked] = joinArgs(kind); goJoin(mode, ranked, ""); });
  account = createAccountWindow(ctx, top, () => { refreshWallet(); if (session.token !== adminFor) { adminFor = session.token; con.reset(); con.check().then((ok) => { adminOk = ok; }); } }); // (re-asked only when the session changes)
  // NEXT MATCH (client_hud.gd _next_match_go): solo, or Quick Play into the soonest public match
  nextM = createNextMatch(ctx, top, { solo: () => goJoin("ffa", false, "", true), public: () => quick.join("ffa") });
  arsenalW = createArsenalWindow(ctx, top, (n) => (walletStars = n));
  cratesW = createCratesWindow(ctx, top, (n) => (walletStars = n));
  const thumbOf = createThumbs(MAPS, () => { try { title && title.refresh_mp && title.refresh_mp(); } catch (e) {} });
  soloMenu = OFFLINE ? createSoloMenu(ctx, uiRoot(), { maps: MAPS, thumbOf, ids: () => mapIds(MAPS), start: (o) => { soloOpts = o; goJoin("ffa", false, "", true); } }) : null;
  title = createTitleScreen(ctx, {
    thumb: thumbOf,
    soloPlay: () => { if (OFFLINE && soloMenu) soloMenu.open(); else goJoin("ffa", false, "", true); },
    joinKind: (kind) => {
      const [mode, ranked] = joinArgs(kind);
      if (hubM.in_party()) { if (!hubM.is_leader()) { hud.toast("Your party leader picks the match.", "bad"); return; } hubM.request_go(ranked, mode); return; } // NetLobbyModel._party_gate
      quick.join(kind);
    },
    leaveLine: () => quick.leave(), retry: () => hubM.retry_now(),
    openHelp: () => help.open(), openAccount: () => account.open(), openArsenal: () => arsenalW.open(), openCrates: () => cratesW.open(),
    signedIn, username: nameNow, stars: () => walletStars,
    quick: () => { quick.tick(); return quick; },
    hub: () => ({ status: hubM.hub_status(), lobbies: hubM.lobbies, kinds: hubM.kinds, kind_rooms: hubM.kind_rooms, ranked_kinds: hubM.ranked_kinds, at: hubM.lobbies_at, inParty: hubM.in_party(), isLeader: hubM.is_leader() }),
  });
  uiRoot().prepend(title.root); // under the HUD's top bar, help and settings (client_hud.gd: the title sits under every other part)
  if (localStorage.getItem("fcpartyoff") !== "1") title.party = createPartyPanel(ctx, title.root, hubM, { notice: (t) => hud.toast(t, "info"), hostingHelp: () => help.openAt("hosting"), hostBrowser: () => hubM.request_p2p("ffa"), joinAddress: (a) => { location.href = location.pathname + "?ws=" + encodeURIComponent(a); } });
  if (window.fcSplash) window.fcSplash.stage("sound"); // (the menu opens once the sound is loaded: the sfx and the title music were fetched at their first play, seconds late)
  titlePending = preloadAudio((f) => window.fcSplash && window.fcSplash.progress(f)).catch(() => {}).then(async () => { if (window.fcSplash && !qs.get("auto")) { const touchy = (navigator.maxTouchPoints || 0) > 0 && matchMedia("(pointer: coarse)").matches; const p = whenSoundAllowed(); const t = setTimeout(() => window.fcSplash.prompt(touchy ? "Tap to start" : "Click anywhere to start"), 50); await p; clearTimeout(t); } /* (browsers keep sound off until a click: the menu waits for it, so the music starts with the menu) */ if (window.fcSplash) window.fcSplash.stage("world"); title.show(); });
  { const lite = /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) || (navigator.hardwareConcurrency || 4) < 4 || qs.get("attract") === "0" || localStorage.getItem("fcattract") === "0" || qs.get("lowmem") === "1";
    if (!lite && typeof Worker !== "undefined") { attract = createAttract(title.backdrop, MAPS); setTimeout(() => attract && attract.start(), 1200); } } // the live demo behind the title (not on phones, small CPUs, ?attract=0)
  hud.topbar.refresh(); try { const note = sessionStorage.getItem("fcnote"); if (note) { sessionStorage.removeItem("fcnote"); setTimeout(() => hud && hud.toast(note, "info"), 1200); } } catch {} setTimeout(() => { try { resumeFromTitle(); } catch (e) { /* no storage: nothing to resume */ } }, 300);
  (async () => { if (!session.token) { try { await acct.guest(); } catch { /* the account server is away: play as a bare guest */ } } refreshWallet(); adminFor = session.token; adminOk = await con.check(); })();
}
if (qs.get("replay")) watchReplay(qs.get("replay")); else if (qs.get("solo") && OFFLINE) { soloPlay = true; soloOpts = { mapId: qs.get("map") || "world", bots: +qs.get("bots") || 9, diff: qs.get("diff") != null ? +qs.get("diff") : 1 }; playerName = qs.get("name") || NAME; start(); } /* (?solo=1&map=&bots=&diff=: a local match without the title, for test/playthrough.mjs) */ else if (qs.get("auto") || qs.get("name")) start(); else startTitle();
{ const fin = () => { if (window.fcSplash) window.fcSplash.done(); }; Promise.resolve(titlePending).then(fin, fin); } // (the title is up; a failed start leaves the page showing its error instead)

let curPal = [[0, 0, 0]];
function applyPalette() { // nation colours plus each one's worn skin (HELLO nations[i][8], NATION_INFO's skin)
  const pal = [[0, 0, 0]], sk = [null]; for (const n of nationsInfo) { pal.push(hexRgb(n ? n[1] : "#888888")); sk.push(n && n[8] ? SKIN_BY_ID[n[8]] || null : null); }
  terr.setPalette(pal); terr.setSkins(sk, pal, SKINS); curPal = pal; if (overlay) overlay.colors = pal;
}
let stN = 0, stCnt = null, stSx = null, stSy = null, stBb = null, stDirty = true, stAt = 0;
function statsReset(n) { stN = n; stCnt = new Int32Array(n); stSx = new Float64Array(n); stSy = new Float64Array(n); stBb = new Int32Array(n * 4); for (let id = 0; id < n; id++) { stBb[id * 4] = W; stBb[id * 4 + 1] = H; stBb[id * 4 + 2] = -1; stBb[id * 4 + 3] = -1; } }
function statsRecount() { // the whole map once (a snapshot, a changed nation list, and every 10 s to shrink the boxes); between those, track() keeps the numbers from the changed tiles
  const o = terr.owner; statsReset(nationsInfo.length + 2); const cnt = stCnt, sx = stSx, sy = stSy, bb = stBb;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { const id = o[i]; if (!id) continue; cnt[id]++; sx[id] += x; sy[id] += y; const k = id * 4; if (x < bb[k]) bb[k] = x; if (y < bb[k + 1]) bb[k + 1] = y; if (x > bb[k + 2]) bb[k + 2] = x; if (y > bb[k + 3]) bb[k + 3] = y; }
  stDirty = false; stAt = performance.now();
}
function statsTrack(t, o, n) { if (stDirty || !stCnt) return; const x = t % W, y = (t / W) | 0;
  if (o && o < stN) { stCnt[o]--; stSx[o] -= x; stSy[o] -= y; }
  if (n && n < stN) { stCnt[n]++; stSx[n] += x; stSy[n] += y; const k = n * 4; if (x < stBb[k]) stBb[k] = x; if (y < stBb[k + 1]) stBb[k + 1] = y; if (x > stBb[k + 2]) stBb[k + 2] = x; if (y > stBb[k + 3]) stBb[k + 3] = y; } }
function updateLand() {
  if (waitSim) { labels = new Map(); nameNations = [null]; return; } // tiles per nation, centres and boxes (kept up to date from the changed tiles, see statsTrack), plus name labels at each land's centre
  if (!stCnt || stDirty || stN !== nationsInfo.length + 2 || performance.now() - stAt > 10000) statsRecount();
  land = land && land.length === stN ? land : new Int32Array(stN); land.set(stCnt); const sx = stSx, sy = stSy, bb = stBb;
  const top = []; for (let id = 1; id <= nationsInfo.length; id++) if (land[id] > 0) top.push(id); top.sort((a, b) => land[b] - land[a]);
  labels = new Map(); for (const id of top) labels.set(id, Math.min(W * H - 1, Math.round(sy[id] / land[id]) * W + Math.round(sx[id] / land[id])));
  { const st = hud.ctx.state;
    const arr = [null]; for (let id = 1; id <= nationsInfo.length; id++) { const ow = st.get_owner(id), ni = nationsInfo[id - 1] || [];
      arr.push({ id, name: nameOf(id), alive: ow ? ow.alive !== false : true, land: land[id] || 0, sx: sx[id], sy: sy[id], bb: land[id] ? [bb[id * 4], bb[id * 4 + 1], bb[id * 4 + 2], bb[id * 4 + 3]] : null, kind: ow ? ow.kind : 0, troops: ow ? ow.troops || 0 : 0, flag: ni[7] || "", color: overlay.colors[id] || [136, 136, 136] }); }
    nameNations = arr; const mine = arr[st.local_owner || 0]; st.raw.myBox = mine && mine.bb ? mine.bb : null; }
  hud.land(land);
}

// The online waiting room's backdrop, as upstream's Session._show_wait_map: an AI-only match on the lobby's map plays behind the card and the map cannot be used (no
// pan, zoom or clicks); when the lobby closes it is dropped and the room's own picture is asked for again. The AI match is drawn through the real map (ownership in
// the territory), so it looks like the match will; nothing of the HUD is fed by it (labels are off meanwhile).
let curMapId = "world", curMapIdx = 0, waitSim = null, wasWaiting = false;
function startWaitSim() {
  if (waitSim || !terr || soloPlay || typeof Worker === "undefined") return; const gen = {}; waitSim = gen;
  try { gen.net = connectLocal({ maps: MAPS, mapId: curMapId, mapIndex: curMapIdx, attract: true }, async (type, pay) => {
    if (waitSim !== gen) return;
    if (type === S.HELLO) terr.setPalette([[0, 0, 0], ...decode(pay).nations.map((n) => hexRgb(n[1]))]);
    else if (type === S.SNAPSHOT || type === S.DELTA) { const r = tilesPacket(await inflateRaw(pay)); if (waitSim !== gen) return; if (type === S.SNAPSHOT) terr.clearOwners(); terr.apply(r.tiles, r.owners); }
  }, (st) => { if (st === "open" && waitSim === gen) gen.net.join("attract", {}); }); } catch (e) { waitSim = null; console.error("waiting-room backdrop", e); }
}
function stopWaitSim() { const g = waitSim; if (!g) return; waitSim = null; g.net.close(); if (terr) { terr.clearOwners(); applyPalette(); } if (net) net.send(C.RESYNC, {}); labels = new Map(); landAt = 0; }
function waitStep(now, dt) {
  const w = !soloPlay && !!(hud && hud.ctx.state.inWaitingRoom() && terr && !replayCode);
  if (w !== wasWaiting) { wasWaiting = w; canvas.style.pointerEvents = w ? "none" : ""; if (w) startWaitSim(); else stopWaitSim(); }
  if (w) terr.pan(Math.cos(now / 12000) * 10 * (dt / 1000), 0); // (the title's slow drift)
  return w;
}
const NODRAW = qs.get("nodraw") === "1"; // (test only: skip the map's GL draw so a profile on a machine without a GPU shows the JavaScript cost alone)
function frame(now) {
  const dt = now - last; last = now; dts.push(dt); if (dts.length > 600) dts.shift();
  gov.set_frozen(!!state && !!hud && (hud.ctx.state.stateName === "pick" || hud.ctx.state.stateName === "play")); // no level change during a match
  if (gov.feed(dt / 1000)) govApply();
  surfaceStep(now);
  if (!waitStep(now, dt)) keyPan(Math.min(0.25, dt / 1000));
  if (terr) { if (!("first frame" in marks)) mark("first frame"); upMs = NODRAW ? 0 : terr.draw(); if (overlay) overlay.draw(W, now); }
  if (terr && overlay && hud && now - landAt > 500) { landAt = now; updateLand(); }
  if (hud) hud.frame(Math.min(0.25, dt / 1000));
  { const want = !!(net && net.local && ((pause && pause.is_open) || (help && help.is_open)) && !ended); if (want !== simPaused) { simPaused = want; net.pause(want); } } // the match waits behind the menu / help (offline only)
  if (now - moodAt > 500) { moodAt = now; const st = hud && hud.ctx.state.stateName, play = st === "play" || st === "pick";
    if (play && !wasPlay) beginMatch(); else if (!play && wasPlay) endMatch(); wasPlay = play;
    updateMood({ screen: ended ? "over" : play ? "play" : "title", waiting: !!(lobby && lobby.on && lobby.waiting), me: play || ended ? 1 : 0, alive: ended ? false : true, winner: endWin, fighting: now - fightAt < 4000 || fightingNow() }); }
  const avg = dts.reduce((a, b) => a + b, 0) / dts.length, fps = 1000 / Math.max(avg, 1);
  netMeter.frame(now, true, fps);
  pollResume(now);
  memOverlay.frame(now, { tick: state ? state.tick : lastTick, fps, w: canvas.width, h: canvas.height });
  if (dev.style.display !== "none" && dts.length % 15 === 0) {
    // CUSTOM (owner 2027-01-01, "make it draw not under"): the readout sits below the top-left buttons, not behind them
    if (hud) { const r = hud.ctx.reserved_top_left; dev.style.top = Math.round((r.y + r.h + 4) * uiScale()) + "px"; dev.style.left = Math.round((r.x + 8) * uiScale()) + "px"; }
    const s = [...dts].sort((a, b) => a - b);
    dev.textContent = `${status}  ${mapName} ${W}x${H}  nations ${nationsInfo.length}\nload ms: ${Object.entries(marks).map(([k, v]) => k + " " + v).join(" | ")}\n` +
      `fps ${(1000 / avg).toFixed(0)}  p50 ${s[s.length >> 1].toFixed(1)}  p95 ${s[(s.length * .95) | 0].toFixed(1)}  max ${s[s.length - 1].toFixed(1)} ms  upload ${upMs.toFixed(2)} ms  ${gov.label()}\n` +
      `tick ${state ? state.tick : "-"} (${state ? state.state : "-"})  ticks ${ticks}  delta tiles ${deltaTiles}`;
  }
  expireScaffolds(performance.now());
  if (window.__fcCapReq) { const r = window.__fcCapReq; window.__fcCapReq = null; r(canvas.toDataURL("image/jpeg", 0.7)); } // (test hook: the map canvas straight after its draw)
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
let maxFronts = 0, maxFx = 0, maxGlow = 0; setInterval(() => { if (!overlay) return; if (overlay.fronts) maxFronts = Math.max(maxFronts, overlay.fronts.entries.size); if (overlay.fx) { const c = overlay.fx.counts; maxFx = Math.max(maxFx, c.rings + c.bursts + c.debris); } if (overlay.glow) maxGlow = Math.max(maxGlow, overlay.glow.hotCount); }, 250);
window.__fcTest = { aim: (a) => { if (overlay) overlay.aim = aimPreview(a); return overlay ? overlay.aim : null; } }; // (test/viewer_smoke.mjs: an aim preview through the real draw)
window.__fcDebug = () => { const proc = {}; for (const t in procMs) proc[t] = +(procMs[t] / procN[t]).toFixed(2); let owned = 0; if (terr) for (const v of terr.owner) if (v) owned++; return { proc, owned, desyncs, ticks, nations: nationsInfo.length, status, mine: terr ? terr.mine.size : 0, fronts: overlay && overlay.fronts ? overlay.fronts.entries.size : 0, roads: overlay && overlay.roads ? overlay.roads.count : 0, maxFronts, maxFx, maxGlow, plates: overlay && overlay.nameLayer ? nameNations.filter((n) => n && overlay.nameLayer.name_location(n.id)).length : 0 }; }; // test/viewer_smoke.mjs

// Test hook for test/playthrough.mjs (a scripted run in headless Chrome): where a tile is on screen, what a tile is, what the HUD holds.
window.__fcPlay = { hud: () => hud, send: (d) => hud && hud.ctx.send(d), owners: () => (hud ? hud.ctx.state.owners().map((o) => ({ id: o.id, name: o.name, alive: o.alive, kind: o.kind, tiles: o.tiles })) : []), allied: (id) => (hud ? hud.ctx.state.are_allies(1, id) : null), reqs: () => (hud ? JSON.stringify(hud.ctx.state.raw.state && hud.ctx.state.raw.state.reqs) : null), fakeSleep: () => { lastAlive -= 120000; return lost(net); }, wait: () => { let n = 0; if (terr) for (let i = 0; i < terr.owner.length; i += 7) if (terr.owner[i]) n++; return { waiting: wasWaiting, sim: !!waitSim, ownedSample: n, pe: canvas.style.pointerEvents, phase: hud && hud.ctx.state.stateName }; }, spawnLeft: () => hud.ctx.state.spawn_seconds_left(), marks: () => marks, statsCheck() { if (!stCnt || stDirty) return "dirty"; const o = terr.owner, c = new Int32Array(stN), sx = new Float64Array(stN); let bad = 0; for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { const id = o[i]; if (id) { c[id]++; sx[id] += x; } } for (let id = 0; id < stN; id++) if (c[id] !== stCnt[id] || sx[id] !== stSx[id]) bad++; return "nations differing: " + bad + " of " + stN; },
  btn: (k) => { const b = hud && hud.bar.buttons[k]; if (!b || !b.el.getClientRects().length) return null; const r = b.el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
  cost: (k) => (hud ? hud.ctx.rules.cost(k) : 0), avail: (k) => (hud ? hud.ctx.rules.availability(k) : null), place: (k, t) => (hud ? hud.ctx.rules.placement(k, t) : null),
  glEl: () => canvas,
  glFrame: () => new Promise((r) => { window.__fcCapReq = r; }), // (the map's WebGL canvas right after a draw: a headless screenshot does not capture it)
  css: (t) => (terr ? tileCss((t % W) + 0.5, ((t / W) | 0) + 0.5) : null), W: () => W, H: () => H, owner: (t) => (terr ? terr.owner[t] : 0), land: (t) => !!(hud && hud.ctx.state.map && hud.ctx.state.map.is_land(t)),
  mine: () => (terr ? [...terr.mine] : []), structs: () => (overlay ? overlay.structs.filter((s) => s.o === 1).map((s) => ({ tile: s.tile, k: s.k, level: s.level, bt: s.bt, shots: s.shots, cd: s.cd, cmax: s.cmax, tick: units ? units.tick : null })) : []),
  me: () => { const o = hud && hud.ctx.my(); return o ? { gold: o.gold, troops: o.troops, max: o.max_troops, alive: o.alive, cities: o.cities } : null; },
  phase: () => (hud ? hud.ctx.state.raw.state && hud.ctx.state.raw.state.state : null),
  unlocked: () => (hud ? ["reinforce", "artillery", "airfield", "railgun", "mega", "mrv", "emp"].map((k) => [k, hud.ctx.hooks.hasUnlock(k)]) : []),
  focus: (t) => hud && hud.ctx.hooks.focusTile && hud.ctx.hooks.focusTile(t, 4, 0),
};
