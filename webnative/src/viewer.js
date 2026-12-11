// Online client: joins a match server over WebSocket, learns the map and nations from S_HELLO, applies S_SNAPSHOT / S_DELTA to the territory
// texture, keeps the lists (structures, ships, missiles) and the player's own numbers, acks every tick (the host's flow control), draws the map,
// the overlay and the HUD, and sends the player's orders. ?ws=wss://host/ws  ?name=...  ?maps=...  ?assets=...  ?debug=1 shows the dev readout
import { decode } from "./variant.js";
import { S, C, tilesPacket, nationsPacket, structTimers, falloutPacket } from "./rep.js";
import { createOverlay } from "./overlay.js";
import { createUnits } from "./units.js";
import { connect, inflateRaw } from "./net.js";
import { loadReplay, createPlayer } from "./replay.js";
import { ITEMS } from "./cosmetics.js";
import { createConsole } from "./console.js";
import { openRadial } from "./radial.js";
import { createTutorial } from "./tutorial.js";
let tut = null, tutRadial = false, tutCard = false;
const SKINS = ITEMS.filter((i) => i.kind === "skin"), SKIN_BY_ID = Object.fromEntries(SKINS.map((s) => [s.id, s]));
import { mapIds, loadMap, hexRgb } from "./maps.js";
import { createTerritory, attachControls } from "./territory.js";
import { createHud } from "./hud.js";
import { PHRASES, NUKE_IDS, BLAST, REACH, BUILDS, BOMBS, buildCost, bombCost, fmt } from "./rules.js";
import { showTitle } from "./title.js";
import { session } from "./account.js";
import { play as sfx, unlock, isMuted, setMuted } from "./audio.js";

const qs = new URLSearchParams(location.search);
const WS = qs.get("ws") || `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
const NAME = qs.get("name") || "webviewer";
const MAPS = qs.get("maps") || "../maps/upstream";
const ASSETS = qs.get("assets") || "../assets/rw/map_sprites";
const canvas = document.getElementById("c"), dev = document.getElementById("hud");
if (!qs.get("debug") && localStorage.getItem("fcdebug") !== "1") dev.style.display = "none";

const T0 = performance.now(); const marks = {}; const mark = (k) => { if (!(k in marks)) marks[k] = Math.round(performance.now() - T0); };
let units = null, overlay = null, hud = null, terr = null, W = 0, H = 0, mapName = "", nationsInfo = [], lobby = null, state = null, nations = [], mine = null, myAttacks = [];
let ticks = 0, deltaTiles = 0, lastTick = 0, status = "connecting", capitals = true, ended = false;
const dts = []; let last = performance.now(), lastHud = last, upMs = 0, structsAt = new Map(), seq = 0, ratio = 0.25, tool = "attack";
let land = null, landAt = 0, landPct = 0, top = [], voted = false;
let ids = null;

function intent(d) { net.send(C.INTENT, Object.assign({ seq: ++seq }, d)); }
const con = createConsole((d) => net && intent(d), () => lastTapTile);
let teams = null; // S_TEAMS {names, me_team, teams: {id: team}}
const teamOf = (id) => (teams && teams.teams ? teams.teams[id] ?? teams.teams[String(id)] : undefined);
const teamName = (t) => (teams && teams.names && teams.names[t] != null ? teams.names[t] : "Team " + t);
const nameOf = (id) => (nationsInfo[id - 1] ? nationsInfo[id - 1][0] : "Nation " + id);
const allied = (id) => (teams && teamOf(id) != null && teamOf(id) === teams.me_team) || !!(state && state.allies && state.allies[Math.min(1, id) * 4096 + Math.max(1, id)]);
const reqFrom = (id) => !!(state && state.reqs && state.reqs[id * 1024 + 1]);

// a tap: spawn in the pick phase; in play, the selected tool decides (attack a neutral tile at once, a nation's tile opens its card first, as touch mode in the Godot client)
function onHold(x, y, cx, cy) { // the radial menu: what can be done at this tile
  if (!terr || x < 0 || y < 0 || x >= W || y >= H || !state || state.state !== "play") return;
  const tile = y * W + x, o = terr.owner[tile], g = mine ? mine.gold : 0; lastTapTile = tile;
  const at = (tl) => () => { hud.card(null); setPending({ tool: tl, tile, x: x + .5, y: y + .5 }); };
  const bombs = BOMBS.map(([id, label]) => ({ label, off: g < bombCost(id, state.mirvs), color: "#ff6b5a", fn: at(id) }));
  const builds = BUILDS.map(([id, label]) => ({ label, off: g < buildCost(id, overlay.structs.filter((s) => s.o === 1 && s.k === BUILDS.find((b) => b[0] === id)[2]).length, capitals), fn: at(id) }));
  tutRadial = true;
  const ping = { label: "Ping", fn: () => { const i = PHRASES.findIndex((p) => p[2]); if (i >= 0) net.send(C.QCHAT, { id: i, tile }); } };
  if (o === 1) return openRadial(cx, cy, [{ label: "Build", sub: builds }, { label: "Bomb", sub: bombs, color: "#ff6b5a" }, { label: "Reinforce", fn: () => intent({ type: "reinforce" }) }, ping]);
  const items = [];
  if (!(o > 1 && allied(o))) items.push({ label: "Attack", color: "#f3b34f", fn: () => intent({ type: "attack", tile, ratio }) }, { label: "Boat", fn: () => intent({ type: "boat", tile, ratio }) });
  if (o > 1) items.push({ label: "Info", fn: () => { openCard(o); hud.ui.cardTile = tile; } });
  items.push({ label: "Bomb", sub: bombs, color: "#ff6b5a" }, ping);
  openRadial(cx, cy, items);
}
function onTap(x, y) {
  if (!terr || x < 0 || y < 0 || x >= W || y >= H || !state) return;
  const tile = y * W + x, o = terr.owner[tile]; lastTapTile = tile;
  if (state.state === "pick") { intent({ type: "spawn", tile }); return; }
  if (state.state !== "play") return;
  if (tool === "attack") {
    if (o > 1) { openCard(o); hud.ui.cardTile = tile; return; }
    if (o === 1) return;
    intent({ type: "attack", tile, ratio }); return;
  }
  if (tool === "boat") { intent({ type: "boat", tile, ratio }); return; }
  hud.card(null); setPending({ tool, tile, x: x + .5, y: y + .5 });
}
let tipsShown = false, lastEnd = null, replayCode = "", pending = null, lastTapTile = -1;
function setPending(p, amount = 1) {
  pending = p; if (!p) { if (units) units.pending = null; hud.confirm(null); return; }
  const isBomb = NUKE_IDS.has(p.tool);
  if (units) units.pending = { x: p.x, y: p.y, r: isBomb ? BLAST[p.tool] || 0 : REACH[p.tool] || 0, reach: !isBomb };
  const d = hudData(), b = isBomb ? BOMBS.find((x) => x[0] === p.tool) : BUILDS.find((x) => x[0] === p.tool);
  const one = isBomb ? bombCost(p.tool, d.mirvs) : buildCost(p.tool, d.owned[b[2]] || 0, d.capitals), cost = one * amount;
  const o = terr ? terr.owner[p.tile] : 0; let warn = "";
  if (isBomb && o > 1 && allied(o)) warn = "That is your ally's land";
  else if (!isBomb && p.tool !== "warship" && p.tool !== "port" && o !== 1) warn = "Build on your own land";
  else if (d.gold < cost) warn = "Not enough gold yet";
  const amounts = isBomb && p.tool !== "mirv" ? [1, 2, 5] : null;
  hud.confirm({ label: (isBomb ? "Launch " : "Build ") + b[1] + (amount > 1 ? " x" + amount : ""), cost: fmt(cost) + " gold", warn, amounts, amount },
    () => { intent(isBomb ? { type: "nuke", kind: p.tool, tile: p.tile, amount } : { type: "build", kind: p.tool, tile: p.tile, amount: 1 }); setPending(null); }, () => setPending(null), (n) => setPending(p, n));
}
function onEvent(e) {
  if (!e) return;
  if (e.type === "console") { if (con.owner) con.answer(e); else if (e.text) hud.toast(e.text); return; }
  if (e.type === "note" && e.text) hud.toast(e.text, ({ good: "good", bad: "bad", warn: "warn" })[e.kind] || "info");
  else if (e.type === "qchat") { const ph = PHRASES[e.id]; if (ph && e.actor > 0 && localStorage.getItem("fcqoff") !== "1") { hud.toast(nameOf(e.actor) + ": " + ph[0]); if (e.tile >= 0 && ph[2] && units) units.pings.push({ x: (e.tile % W) + .5, y: ((e.tile / W) | 0) + .5, text: ph[0], t0: performance.now() }); } }
  else if (e.type === "replay") { replayCode = e.code || ""; if (ended && lastEnd) hud.end(Object.assign({}, lastEnd, { replay: replayCode })); }
  else if (e.type === "sfx") sfx(e.key, e.vol || 0, e.pitch > 0 ? e.pitch : 1);
  else if (e.type === "nuke_launch") { if (e.actor === 1) sfx(e.kind === 9 ? "mirv_launch" : (e.kind === 8 || e.kind === 11) ? "hydrogen_launch" : "atom_launch"); else if (e.target === 1) sfx("nuke_warning"); }
  else if (e.type === "nuke_hit") {
    const t = e.tile; if (t < 0 || t >= W * H) return; const mineHit = e.actor === 1 || e.target === 1;
    if (units) units.boom((t % W) + .5, ((t / W) | 0) + .5, Math.min(1000, e.radius || 0), e.nk, performance.now());
    sfx((e.kind === 8 || e.kind === 11) && e.nk !== 3 ? "hydrogen_hit" : "atom_hit", mineHit ? 0 : -8);
  } else if (e.type === "sam") sfx("sam_hit");
}
function openCard(id) { tutCard = true;
  const nn = nations.find((n) => n.id === id);
  hud.card({ id, name: nameOf(id), land: land ? land[id] || 0 : 0, troops: nn ? nn.troops : 0, gold: nn ? nn.gold : 0, allied: allied(id), reqFromThem: reqFrom(id), myTroops: mine ? mine.troops : 0 });
}
addEventListener("keydown", (e) => { const r = { 1: .1, 2: .25, 3: .5, 4: 1 }[e.key]; if (r) { ratio = r; hud && (hud.ui.ratio = r); } });

let joinRanked = false, soloPlay = false;
const lobbyLonely = () => !!lobby && (lobby.humans ?? lobby.players) < (lobby.vote_min ?? 2); // a vote needs vote_min people (1 once alone 30 s)
let net = null, playerName = NAME, joinMode = "", partyKey = "";
function start() { net = connect(WS, onPacket, (s) => { status = s === "open" ? "open, joining" : s; if (s === "open") { mark("ws open"); net.join(playerName, { token: session.guest ? "" : session.token || "", mode: joinMode, party: partyKey, ranked: joinRanked, flag: session.guest ? "" : localStorage.getItem("fcflag") || "", skin: session.guest ? "" : localStorage.getItem("fcskin") || "" }); } }); }
async function onPacket(type, pay) {
  if (type === S.HELLO) {
    mark("hello"); const h = decode(pay);
    ids = ids || await mapIds(MAPS);
    const m = await loadMap(MAPS, ids[Math.min(h.map_i, ids.length - 1)]);
    mark("map loaded"); W = m.w; H = m.h; mapName = m.name; capitals = h.capital_resume !== false;
    if (terr && (terr.w !== W || terr.h !== H)) { location.reload(); return; } // another map: start over
    if (!terr) { terr = createTerritory(canvas, W, H, m.codes); terr.w = W; terr.h = H; terr.fit(); attachControls(canvas, terr, onTap, onHold); addEventListener("resize", () => terr.fit()); }
    else terr.clearOwners(); // a new round on the same map
    nationsInfo = h.nations; ended = false; voted = false; if (hud) hud.end(null);
    applyPalette();
    if (!overlay) {
      overlay = await createOverlay(document.getElementById("o"), terr, ASSETS);
      units = await createUnits(ASSETS);
      hud = createHud({ settings: () => { terr.fit(); dev.style.display = localStorage.getItem("fcdebug") === "1" || qs.get("debug") ? "block" : "none"; }, toggleNames: () => (overlay.showNames = overlay.showNames === false), qchat: (id) => net.send(C.QCHAT, { id, tile: PHRASES[id][2] && lastTapTile >= 0 ? lastTapTile : -1 }), isMuted, setMuted, onTool: (t) => { tool = t; if (pending) setPending(null); }, onRatio: (r) => { ratio = r; }, intent, attack: (info) => { const t = hud.ui.cardTile; if (t != null) intent({ type: "attack", tile: t, ratio }); } }, overlay.glyphs);
    }
    if (!tut && hud) tut = createTutorial(hud);
    if (!tipsShown && !tut.active) { tipsShown = true; hud.tips(["Tap the map to pick your starting land. The countdown at the top shows how long you have.", "Tap neutral land to expand into it. The percent buttons set how many of your troops go.", "Tap another nation's land for its card: attack, ask for an alliance, donate.", "The Build tab places cities (more troops), ports (boats, trade), factories and defenses. Tap the map, then Confirm.", "Bombs need a silo. Pick one, tap the target, check the red ring, Confirm. SAMs and bunkers protect you."]); }
    overlay.colors = curPal; overlay.units = units; units.H = H; overlay.structs = []; mark("sprites + gl ready"); status = "joined";
  } else if (!terr || !hud) {
    return; // packets before the map is ready are rare (the server waits for the client); drop them rather than guess
  } else if (type === S.SNAPSHOT) {
    mark("snapshot"); terr.clearOwners(); terr.clearFallout(); /* the snapshot's S_FALLOUT (right after) is the whole picture */ const r = tilesPacket(await inflateRaw(pay)); terr.apply(r.tiles, r.owners);
  } else if (type === S.FALLOUT) { const r = falloutPacket(await inflateRaw(pay)); terr.setFallout(r.tiles, r.owners);
  } else if (type === S.DELTA) {
    const r = tilesPacket(await inflateRaw(pay)); terr.apply(r.tiles, r.owners); deltaTiles += r.tiles.length;
  } else if (type === S.NATIONS) {
    nations = nationsPacket(await inflateRaw(pay)); mine = nations.find((n) => n.id === 1) || mine;
  } else if (type === S.MINE) {
    const p = decode(pay); const n = nationsPacket(await inflateRaw(p[0])); if (n.length) mine = n[0];
    const L = decode(await inflateRaw(p[1])); myAttacks = L.attacks || [];
  } else if (type === S.LISTS) {
    const L = decode(await inflateRaw(pay));
    if (L.structs) { overlay.structs = L.structs; structsAt = new Map(L.structs.map((st) => [st.tile, st])); }
    if (units) units.ingest(L);
  } else if (type === S.STIMERS) {
    for (const t of structTimers(await inflateRaw(pay))) { const st = structsAt.get(t.tile); if (st) { st.bt = t.bt; if (t.hp >= 0) st.hp = t.hp; st.shots = t.shots; } }
  } else if (type === S.STATE) {
    state = decode(pay);
  } else if (type === S.LOBBY) {
    lobby = decode(pay);
  } else if (type === S.NATION_INFO) { // a late joiner (or a reconnect): [[id, name, #color, alive, human, flag, skin], ...]
    const a = decode(pay); let pal = false;
    for (const [id, name, color, alive, human, flag, skin] of a) { if (id < 1) continue; const o = nationsInfo[id - 1] || []; if (o[1] !== color) pal = true; nationsInfo[id - 1] = [name, color, false, false, human, o[5] || false, alive, flag || "", skin || ""]; }
    if (terr) applyPalette();
  } else if (type === S.TEAMS) { teams = decode(pay);
  } else if (type === S.RESULT) { const r = decode(pay); if (r.ranked && hud) hud.toast(`Ranked: #${r.placement}, Elo ${r.elo_before} → ${r.elo_after}`); if (lastEnd) { lastEnd.elo = r; }
  } else if (type === S.EVENT) {
    const e = decode(pay); onEvent(e);
  } else if (type === S.END) {
    ended = true; const e = decode(pay); const ranks = (e.ranks || []).slice().sort((a, b) => b[1] - a[1]).slice(0, 10);
    lastEnd = { title: e.winner === 1 ? "Victory!" : e.winner > 0 ? nameOf(e.winner) + " wins" : "Match over", rows: ranks.map((r) => ({ name: nameOf(r[0]), land: r[1], me: r[0] === 1 })) }; hud.end(Object.assign({ replay: replayCode }, lastEnd));
  } else if (type === S.REJECT) {
    status = "rejected: " + JSON.stringify(decode(pay)); hud.toast("The server refused the join: " + (decode(pay).reason || "?"), "bad");
  } else if (type === S.TICK) {
    lastTick = new DataView(pay.buffer, pay.byteOffset, pay.byteLength).getUint32(0, true); ticks++; if (units) units.setTick(lastTick, performance.now()); net.ack(lastTick);
  }
}
addEventListener("pagehide", () => net && net.leave());
async function watchReplay(src) { // a recorded match played through onPacket; every send goes nowhere
  net = { send() {}, ack() {}, leave() {}, join() {}, close() {} }; status = "replay, loading"; tut = { check() {}, active: true }; // no tutorial or tips over a replay
  const bar = document.createElement("div"); bar.style.cssText = "position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:9;background:rgba(19,27,48,.92);color:#eef2ff;border:1px solid #3a4a75;border-radius:10px;padding:6px 10px;font:600 13px system-ui;display:flex;gap:6px;align-items:center";
  bar.textContent = "Loading replay…"; document.body.appendChild(bar);
  let packets; try { packets = await loadReplay(src); } catch (e) { bar.textContent = "Replay: " + e.message; return; }
  const p = createPlayer(packets, onPacket, (t, total, done) => { const s = bar.querySelector("#rpt"); if (s) s.textContent = done ? "End" : `${Math.round((100 * t) / total)}%`; });
  bar.innerHTML = `<span>Replay</span><span id=rpt>0%</span>` + [[0, "Pause"], [1, "1x"], [2, "2x"], [4, "4x"], [8, "8x"]].map(([s, l]) => `<button data-s=${s} style="padding:4px 8px;border:0;border-radius:7px;background:#27324d;color:#fff;font:700 12px system-ui;cursor:pointer">${l}</button>`).join("");
  for (const b of bar.querySelectorAll("[data-s]")) b.onclick = () => p.setSpeed(+b.dataset.s);
  status = "replay"; p.start();
}
if (qs.get("replay")) watchReplay(qs.get("replay")); else if (qs.get("auto") || qs.get("name")) start(); else showTitle((n, mode, key, ranked, solo) => { if (n) playerName = n; joinRanked = !!ranked; soloPlay = !!solo; joinMode = mode || ""; partyKey = key || ""; start(); }, WS);

let curPal = [[0, 0, 0]];
function applyPalette() { // nation colours plus each one's worn skin (HELLO nations[i][8], NATION_INFO's skin)
  const pal = [[0, 0, 0]], sk = [null]; for (const n of nationsInfo) { pal.push(hexRgb(n ? n[1] : "#888888")); sk.push(n && n[8] ? SKIN_BY_ID[n[8]] || null : null); }
  terr.setPalette(pal); terr.setSkins(sk, pal, SKINS); curPal = pal; if (overlay) overlay.colors = pal;
}
function updateLand() { // tiles per nation from the ownership array (about 4 ms on the biggest map), plus name labels at each land's centre
  const o = terr.owner; land = land && land.length === nationsInfo.length + 2 ? land : new Int32Array(nationsInfo.length + 2); land.fill(0);
  const sx = new Float64Array(land.length), sy = new Float64Array(land.length);
  for (let i = 0; i < o.length; i++) { const id = o[i]; if (id) { land[id]++; sx[id] += i % W; sy[id] += (i / W) | 0; } }
  top = []; for (let id = 1; id <= nationsInfo.length; id++) if (land[id]) top.push(id); top.sort((a, b) => land[b] - land[a]);
  landPct = state && state.land_total ? land[1] * 100 / state.land_total : 0;
  overlay.names = top.filter((id) => land[id] > 40).map((id) => { const nn = nations.find((n) => n.id === id); return { name: nameOf(id), flag: nationsInfo[id - 1] ? nationsInfo[id - 1][7] || "" : "", x: sx[id] / land[id], y: sy[id] / land[id], tiles: land[id], troops: nn ? nn.troops : null }; });
}

function hudData() {
  const owned = {}; for (const st of overlay.structs) if (st.o === 1) owned[st.k] = (owned[st.k] || 0) + 1;
  owned[6] = units ? units.lists.warships.filter((w) => w.o === 1).length : 0;
  const rows = top.slice(0, 6).map((id) => ({ id, name: (teams && teamOf(id) != null ? `[${teamName(teamOf(id))}] ` : "") + nameOf(id), land: land[id], me: id === 1 })); if (land && land[1] && !rows.some((r) => r.me)) rows.push({ id: 1, name: nameOf(1) + " (you)", land: land[1], me: true });
  let phase = null;
  if (lobby && lobby.on) phase = `Waiting room: ${lobby.players}/${lobby.max} players` + (lobby.waiting ? " - waiting for players" : `, starts in ${Math.ceil(lobby.left)} s`) + (lobbyLonely() && lobby.solo_in > 0 ? ` - alone: vote in ${Math.ceil(lobby.solo_in)} s` : "");
  else if (state && state.state === "pick") phase = `Pick your start: tap the map${state.deploy_t > 0 ? " (" + Math.ceil(state.deploy_t) + " s)" : ""}`;
  else if (state && state.peace > 0 && state.state === "play") phase = null;
  return { land: land ? land[1] || 0 : 0, landPct, troops: mine ? mine.troops : 0, gold: mine ? mine.gold : 0, owned, mirvs: state ? state.mirvs : 0, capitals, board: rows, phase };
}

function frame(now) {
  const dt = now - last; last = now; dts.push(dt); if (dts.length > 600) dts.shift();
  if (terr) { if (!("first frame" in marks)) mark("first frame"); upMs = terr.draw(); if (overlay) overlay.draw(W, now); }
  if (terr && overlay && hud && now - landAt > 1500) { landAt = now; updateLand(); }
  if (hud && now - lastHud > 250) {
    lastHud = now; { const hd = hudData(); hud.update(hd); if (tut) tut.check({ land: hd.land, owned: hd.owned, radial: tutRadial, cardOpened: tutCard }); } hud.attacks(myAttacks.filter((a) => a.aid > 0).map((a) => ({ aid: a.aid, troops: a.troops, name: a.t > 0 ? nameOf(a.t) : "Neutral land" })));
    if (lobby && lobby.on && !lobby.waiting && !lobbyLonely()) { const on = voted || lobby.voted, tally = `${Math.min(lobby.votes || 0, lobby.need || 0)} / ${lobby.need || 0}`;
      if (soloPlay && !on && !lobby.vote_started) { voted = true; net.send(C.VOTE, { vote: true }); } // Play solo: vote as soon as the server allows it
      hud.action(lobby.vote_started ? "Starting…" : on ? `Voted · ${tally} (undo)` : `Vote to start · ${tally}`, () => { if (lobby.vote_started) return; voted = !on; net.send(C.VOTE, { vote: voted }); }); }
    else hud.action(null);
    if (dev.style.display !== "none") {
      const s = [...dts].sort((a, b) => a - b), avg = dts.reduce((a, b) => a + b, 0) / dts.length;
      dev.textContent = `${status}  ${mapName} ${W}x${H}  nations ${nationsInfo.length}\nload ms: ${Object.entries(marks).map(([k, v]) => k + " " + v).join(" | ")}\n` +
        `fps ${(1000 / avg).toFixed(0)}  p50 ${s[s.length >> 1].toFixed(1)}  p95 ${s[(s.length * .95) | 0].toFixed(1)}  max ${s[s.length - 1].toFixed(1)} ms  upload ${upMs.toFixed(2)} ms\n` +
        `tick ${state ? state.tick : "-"} (${state ? state.state : "-"})  ticks ${ticks}  delta tiles ${deltaTiles}`;
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__fcDebug = () => { let owned = 0; if (terr) for (const v of terr.owner) if (v) owned++; return { owned, ticks, nations: nationsInfo.length, status }; }; // test/viewer_smoke.mjs
