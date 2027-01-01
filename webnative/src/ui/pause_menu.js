// Port of client/ui/pause_menu.gd (PauseMenu: GAME MENU and SETTINGS pages, switches, the music volume row, the leave
// confirm) and client/ui/help_overlay.gd (HOW TO PLAY: the rule cards, the build list, controls, credits, source).
import { T, css, h, label, caption, icon, glass, button, setText, show } from "./theme.js";
import { R, BUILD_KINDS, TITLES, samRange } from "./rules.js";
import { WIN_SHARE, PHASE_PLAYING } from "./ctx.js";
import { musicVolume, setMusicVolume } from "../music.js";

const DIM = "rgba(3,4,13,.6)";
function overlay(parent, dimA, onDim) {
  const root = h("div", { style: `position:absolute;inset:0;display:none;pointer-events:auto;z-index:50` });
  const dim = h("div", { style: `position:absolute;inset:0;background:${dimA};opacity:0;transition:opacity .2s` });
  dim.addEventListener("pointerdown", (e) => { e.stopPropagation(); onDim(); });
  root.append(dim); parent.append(root);
  for (const ev of ["pointerdown", "wheel", "contextmenu"]) root.addEventListener(ev, (e) => e.stopPropagation());
  return { root, dim };
}
const popIn = (el, from = 0.94) => { el.animate([{ opacity: 0, transform: `scale(${from})` }, { opacity: 1, transform: "scale(1)" }], { duration: 300, easing: "cubic-bezier(.2,1.4,.4,1)" }); };

function switchRow(text, ic, onToggle) {
  const b = h("button", { style: "position:relative;display:flex;align-items:center;gap:12px;min-height:46px;padding:0 70px 0 14px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);color:inherit;width:100%;text-align:left" });
  b.append(icon(ic, 18, T.TEXT_2), label(text, 14, 600));
  const track = h("span", { style: `position:absolute;right:14px;top:50%;width:40px;height:22px;margin-top:-11px;border-radius:11px;background:rgba(255,255,255,.14);transition:background .15s` });
  const knob = h("span", { style: "position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:8px;background:#fff;transition:left .15s" });
  track.append(knob); b.append(track);
  b.addEventListener("pointerenter", () => (b.style.background = "rgba(255,255,255,.07)")); b.addEventListener("pointerleave", () => (b.style.background = "rgba(255,255,255,.04)"));
  b.snap = (v) => { b.on = !!v; track.style.background = v ? css(T.AMBER) : "rgba(255,255,255,.14)"; knob.style.left = v ? "21px" : "3px"; };
  b.addEventListener("click", (e) => { e.stopPropagation(); b.snap(!b.on); onToggle(b.on); });
  b.snap(false); return b;
}
function volumeRow(ctx, text, ic, onChange) {
  const row = h("div", { style: "position:relative;display:flex;align-items:center;gap:12px;min-height:46px;padding:0 14px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);pointer-events:auto" });
  const left = h("div.row", { style: "gap:12px;flex:1" }); left.append(icon(ic, 18, T.TEXT_2), label(text, 14, 600));
  const track = h("div", { style: "position:relative;width:150px;height:6px;border-radius:3px;background:rgba(255,255,255,.14);cursor:pointer;touch-action:none" });
  const fill = h("div", { style: `position:absolute;left:0;top:0;bottom:0;border-radius:3px;background:${css(T.AMBER)}` });
  const knob = h("div", { style: "position:absolute;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:8px;background:#fff;box-shadow:0 0 0 1px rgba(120,72,8,.9)" });
  track.append(fill, knob);
  const pct = label("100%", 13, 700, T.TEXT_2); pct.style.cssText += ";width:40px;text-align:right";
  row.append(left, track, pct);
  let value = 1, drag = false;
  const set = (v, final) => { v = Math.round(Math.max(0, Math.min(1, v)) * 20) / 20; if (v !== value) ctx.sfx("ui_click", -10); api.set_value(v); onChange(v, final); };
  const fromX = (e) => { const r = track.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
  track.addEventListener("pointerdown", (e) => { e.stopPropagation(); drag = true; track.setPointerCapture(e.pointerId); set(fromX(e), false); });
  track.addEventListener("pointermove", (e) => { if (drag) set(fromX(e), false); });
  track.addEventListener("pointerup", (e) => { if (drag) { drag = false; set(fromX(e), true); } });
  row.addEventListener("wheel", (e) => { e.preventDefault(); set(value + (e.deltaY < 0 ? 0.05 : -0.05), true); }, { passive: false });
  const api = { el: row, set_value(v) { value = v; fill.style.width = v * 100 + "%"; knob.style.left = v * 100 + "%"; pct.textContent = Math.round(v * 100) + "%"; } };
  return api;
}

/** hooks: leave(), musicOn(), setMusic(on), showNames(), setNames(on), sharpness(), setSharpness(v), devStats(), setDevStats(on),
 *  chatOff(), setChatOff(on), help(), inMatch() */
export function createPauseMenu(ctx, parent, hooks) {
  const { root, dim } = overlay(parent, DIM, () => api.close());
  const panel = glass(22, 22, 18, { tint: [0.045, 0.065, 0.13, 0.94] }); Object.assign(panel.style, { position: "absolute", minWidth: "380px" }); root.append(panel);
  const v = h("div", { style: "display:flex;flex-direction:column;gap:14px" }); panel.append(v);
  const headRow = h("div.row", { style: "gap:10px" }); const head = h("div", { style: "display:flex;flex-direction:column;gap:2px;flex:1" });
  const title = label("GAME MENU", 20, 800, T.TEXT, 3), sub = label("", 13, 500, T.TEXT_2); head.append(title, sub);
  const headActions = h("div.row", { style: "gap:8px;display:none" }); headRow.append(head, headActions); v.append(headRow);
  const main = h("div.row", { style: "gap:12px;align-items:flex-start" }); const colA = h("div", { style: "display:flex;flex-direction:column;gap:8px;width:336px" }), colB = h("div", { style: "display:flex;flex-direction:column;gap:8px;width:336px" }); main.append(colA, colB); v.append(main);
  const left = (b) => { b.style.justifyContent = "flex-start"; return b; };
  let page = "menu", fromMenu = false, confirmAction = "", musicKeep = musicVolume() || 1;
  const resume = button("RESUME", "PrimaryButton", "play", 50, () => api.close());
  const helpBtn = left(button("How to play", "GlassButton", "help", 46, () => { api.close(); hooks.help(); }));
  const settingsBtn = left(button("Settings", "GlassButton", "settings", 46, () => { fromMenu = true; showPage("settings"); }));
  const done = button("DONE", "PrimaryButton", "check", 50, () => { if (fromMenu) { fromMenu = false; showPage("menu"); } else api.close(); });
  const labels = switchRow("Territory labels", "layers", (on) => hooks.setNames(on));
  const music = volumeRow(ctx, "Music", "music_on", (vol, final) => {
    if (vol <= 0) { if (final && hooks.musicOn()) hooks.setMusic(false); return; }
    setMusicVolume(vol); if (final) musicKeep = vol; if (!hooks.musicOn()) hooks.setMusic(true);
  });
  const pops = switchRow("Border pop sound", "pops", (on) => ctx.set_setting("pops", on));
  const confirmKey = () => (ctx.touch ? "confirm_orders" : "confirm_orders_desktop");
  const confirmSw = switchRow("Select before attacking", "target", (on) => ctx.set_setting(confirmKey(), on));
  const chatSw = switchRow("Quick chat from others", "users", (on) => hooks.setChatOff(!on));
  const sharp = switchRow("Sharper map (more GPU)", "eye", (on) => hooks.setSharpness(on ? 2 : 1));
  const devSw = switchRow("Frame stats", "info", (on) => hooks.setDevStats(on));
  // Auto quality (pause_menu.gd _auto_sw): on by default; greyed out when ?autoq=0 forced it off for this run
  const autoSw = switchRow("Auto quality", "eye", (on) => hooks.setAutoQuality && hooks.setAutoQuality(on));
  const tutSw = switchRow("Tutorial", "help", (on) => ctx.set_setting("tutorial_off", !on)); // (owner request 2026-11-25) off: the tutorial never starts or offers itself
  // Game speed (offline matches only, owner custom 0.5x-10x): the row cycles the steps
  const SPEEDS = [0.5, 1, 2, 3, 5, 10]; let speedI = 1;
  const speedRow = left(button("Game speed: 1x", "GlassButton", "play", 46, () => { speedI = (speedI + 1) % SPEEDS.length; hooks.setSpeed(SPEEDS[speedI]); setText(speedRow, `Game speed: ${SPEEDS[speedI]}x`); }));
  const hasSpeed = () => !!(hooks.setSpeed && hooks.canSpeed && hooks.canSpeed());
  const newPlayer = left(button("Replay as new player", "GhostButton", "retreat", 44, () => askNewPlayer())); newPlayer.style.fontSize = "13px";
  const tips = left(button("Show tips again", "GhostButton", "info", 44, () => { localStorage.removeItem("fctips"); localStorage.removeItem("fctut"); setText(tips, "Tips will show again"); tips.disabled = true; })); tips.style.fontSize = "13px";
  // Staging and game admins on the title: try the NEXT MATCH screen (pause_menu.gd _next_preview)
  const nextPreview = left(button("Next-match screen", "GhostButton", "play", 44, () => { api.close(); hooks.nextMatch && hooks.nextMatch(); })); nextPreview.style.fontSize = "13px";
  const divider = h("div", { style: "height:1px;background:rgba(255,255,255,.08);margin:2px 0" });
  const leave = button("LEAVE MATCH", "SurrenderButton", "exit", 56, () => askLeave());
  const confirm = h("div", { style: "display:none;flex-direction:column;gap:12px;width:336px" }); const confirmText = label("", 14, 500, T.TEXT); confirmText.style.whiteSpace = "normal";
  const crow = h("div.row", { style: "gap:10px" });
  const stay = button("Stay", "GlassButton", "", 46, () => { confirm.style.display = "none"; main.style.display = "flex"; center(); }); stay.style.flex = "1";
  const go = button("Leave", "SurrenderButton", "exit", 46, () => { api.close(); if (confirmAction === "new_player") hooks.newPlayer && hooks.newPlayer(); else hooks.leave(); }); go.style.flex = "1";
  crow.append(stay, go); confirm.append(confirmText, crow); v.append(confirm);
  function askNewPlayer() {
    confirmAction = "new_player"; confirmText.textContent = "Play as a new player again? Your match count and the tutorial start over" + (hooks.inMatch() ? ", and this match ends." : ".") + " What you own stays.";
    setText(go, "Replay"); main.style.display = "none"; confirm.style.display = "flex"; center();
  }
  function askLeave() {
    confirmAction = "leave"; setText(go, "Leave");
    if (!hooks.inMatch()) { api.close(); hooks.leave(); return; }
    const o = ctx.my(); const alive = o && o.alive && ctx.state.phase === PHASE_PLAYING;
    const solo = !!(hooks.canSpeed && hooks.canSpeed()); // (an offline match: nobody else is in it, so no bot takes the seat; client/ui/pause_menu.gd says "This campaign will end.")
    confirmText.textContent = alive ? "Surrender and return to the title screen? " + (solo ? "This campaign will end." : "A bot takes over. You cannot reclaim this seat.") : "Return to the title screen?";
    main.style.display = "none"; confirm.style.display = "flex"; center();
  }
  function reflow() {
    for (const c of [colA, colB]) c.replaceChildren();
    const compact = ctx.compact, slim = compact && page === "settings", hh = compact ? 44 : 46;
    for (const b of [helpBtn, settingsBtn, labels, music.el, pops, confirmSw, chatSw, sharp, devSw, tutSw, autoSw, speedRow]) b.style.minHeight = hh + "px";
    leave.style.minHeight = (compact ? 46 : 56) + "px"; resume.style.minHeight = (compact ? 46 : 50) + "px";
    headActions.style.display = slim ? "flex" : "none"; sub.style.display = slim ? "none" : ""; title.style.fontSize = (slim ? 18 : 20) + "px";
    let a = [], b2 = [];
    const sec = (t) => { const e = label(t, 11, 800, T.TEXT_3, 2); e.style.cssText += ";letter-spacing:.14em;margin:6px 2px 0"; return e; };
    if (page === "settings") { // two wide columns, like a game's options screen (Minecraft-style), the groups under small headings
      headActions.replaceChildren(done); done.style.minHeight = "40px"; headActions.style.display = "flex"; sub.style.display = "none"; title.style.fontSize = (compact ? 18 : 22) + "px";
      a = [sec("AUDIO"), music.el, pops, sec("DISPLAY"), labels, sharp, autoSw, devSw];
      b2 = [sec("GAMEPLAY"), confirmSw, chatSw, tutSw, ...(hasSpeed() ? [speedRow] : []), sec("MORE"), tips, newPlayer, nextPreview];
    }
    else if (compact) { a = [resume, helpBtn]; b2 = [settingsBtn, leave]; }
    else a = [resume, helpBtn, settingsBtn, divider, leave];
    if (!hooks.inMatch()) { labels.style.display = "none"; confirmSw.style.display = "none"; } else { labels.style.display = "flex"; confirmSw.style.display = "flex"; }
    newPlayer.style.display = hooks.newPlayer && !hooks.inMatch() ? "" : "none"; // (Godot: staging and admins; here on the title, the tutorial's way in)
    nextPreview.style.display = !hooks.inMatch() && hooks.staffOrAdmin && hooks.staffOrAdmin() ? "" : "none";
    colA.append(...a); colB.append(...b2);
    const vpw = ctx.vp.x, padX = compact ? 16 : 22, gapX = page === "settings" ? 22 : 12, want = page === "settings" ? Math.min(compact ? 330 : 470, Math.floor((vpw - 96) / 2)) : compact ? 290 : 336;
    // two columns only when both fit side by side (a portrait phone is too narrow): else one column, as wide as the screen allows
    const stacked = b2.length > 0 && (page === "settings" ? want < 250 : 2 * want + gapX + 2 * padX + 16 > vpw), w = stacked ? Math.max(200, Math.min(page === "settings" ? 360 : want, vpw - 2 * padX - 16)) : page === "settings" ? Math.max(250, want) : want;
    main.style.flexDirection = stacked ? "column" : "row"; main.style.alignItems = stacked ? "stretch" : "flex-start";
    colA.style.width = colB.style.width = w + "px"; colB.style.display = b2.length ? "flex" : "none"; main.style.gap = stacked ? "8px" : gapX + "px";
    panel.style.padding = `${slim ? 12 : compact ? 14 : 22}px ${compact ? 16 : 22}px`;
  }
  function center() { const vp = ctx.vp; panel.style.maxHeight = Math.max(120, vp.y - 8) + "px"; panel.style.overflowY = "auto"; panel.style.maxWidth = Math.max(160, vp.x - 8) + "px"; panel.style.left = Math.max(4, (vp.x - panel.offsetWidth) / 2) + "px"; panel.style.top = Math.max(4, (vp.y - panel.offsetHeight) / 2) + "px"; }
  function showPage(p) { page = p; const s = p === "settings"; title.textContent = s ? "SETTINGS" : "GAME MENU"; sub.textContent = s ? "Saved for next time" : hooks.inMatch() ? (hooks.canSpeed && hooks.canSpeed() ? "Solo match · paused" : "Multiplayer match") : "Main menu"; confirm.style.display = "none"; main.style.display = "flex"; reflow(); center(); }
  const api = {
    is_open: false,
    open(p = "menu") {
      if (api.is_open) { if (p === "settings" && page !== "settings") { fromMenu = true; showPage("settings"); } return; }
      api.is_open = true; fromMenu = false;
      labels.snap(hooks.showNames()); music.set_value(hooks.musicOn() ? musicVolume() : 0); pops.snap(ctx.pops_enabled());
      confirmSw.snap(!!ctx.setting(confirmKey(), ctx.touch)); chatSw.snap(!hooks.chatOff()); sharp.snap(hooks.sharpness() >= 2); devSw.snap(hooks.devStats()); if (hooks.autoQuality) { autoSw.snap(hooks.autoQuality()); const lk = !!(hooks.autoQualityLocked && hooks.autoQualityLocked()); autoSw.disabled = lk; autoSw.style.opacity = lk ? "0.45" : ""; } tutSw.snap(!ctx.setting("tutorial_off", false));
      setText(tips, "Show tips again"); tips.disabled = false;
      const o = ctx.my(); const alive = o && o.alive && ctx.state.phase === PHASE_PLAYING; setText(leave, alive ? "SURRENDER" : "LEAVE MATCH"); show(leave, hooks.inMatch());
      root.style.display = ""; showPage(p === "settings" ? "settings" : "menu");
      dim.style.opacity = 0; requestAnimationFrame(() => (dim.style.opacity = 1)); popIn(panel); ctx.sfx("open");
    },
    close() { if (!api.is_open) return false; api.is_open = false; ctx.sfx("close"); dim.style.opacity = 0; panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150 }).onfinish = () => { if (!api.is_open) root.style.display = "none"; }; return true; },
    apply_layout() { if (api.is_open) { reflow(); center(); } },
    sync_music(on) { if (on && musicVolume() <= 0) setMusicVolume(musicKeep); music.set_value(on ? musicVolume() : 0); },
  };
  return api;
}

// ---- HOW TO PLAY
const SECTIONS = [
  { icon: "target", color: "AMBER", title: "Pick your start", text: "Click unclaimed land to choose your start. It becomes a free level 1 City when play begins. You can upgrade it. Build other structures elsewhere. In solo play you have 5 seconds to move your start." },
  { icon: "attack", color: "ORANGE", title: "Expand & attack", text: "Click neutral land beside you to expand, or a nation you border to attack it. The Attack bar sets the share of troops you send (Q / E). Troops regrow on their own, fastest well below your cap." },
  { icon: "boat", color: "CYAN", title: "Boats", text: "Click a coast you can't reach by land and a transport sails from your nearest shore, landing troops for a beachhead. Warships (built from a Port) patrol where you send them: they hit transports first, then warships, then trade ships, which they capture for gold. Below {ws_retreat}% health a warship returns to port and heals near your ports; kills earn it veterancy. Click one of yours, then the sea, to move it.{post_shoot}" },
  { icon: "alliance", color: "VIOLET", title: "Alliances & betrayal", text: "Right-click a nation to propose an alliance. Allies can't attack each other and can donate troops. Breaking an alliance brands you a Traitor for {traitor_s} s: everyone knows, and attacks against you cost only {traitor_def}% of the troops and land faster." },
  { icon: "city", color: "GOLD", title: "Build your economy", builds: true, wide: true, text: "Gold flows from your land, factories and trade. Structures get pricier the more you own and need room ({spacing} tiles apart); place them on your own land with the command bar (1 – 7). Land near a Defense Post costs attackers {def_mag}× the troops and {def_cost}× the time." },
  { icon: "atom", color: "RED", title: "Nukes & SAMs", text: "A Missile Silo lets you launch Atom bombs, Hydrogen bombs and MIRVs. Blasts erase troops and structures and leave fallout: land that stays poisoned until someone re-conquers it, slowly and at a high cost. SAM Launchers shoot down bombs aimed inside their range ({sam_r} tiles). They can hit MIRV warheads, but not the carrier." },
  { icon: "crown", color: "GOLD", title: "Protect your capital", text: "A gold crown means the nuke shield is up. A gray crown means it is spent. Click the threat banner to jump to your capital.\n\nThe shield absorbs one nuke and protects the capital and the land within 5 tiles. The next blast that reaches it knocks you out. One MIRV can do both. A SAM interception leaves the shield intact. Artillery, Air Strikes and Railguns spare a level 1 capital city; a higher one loses a level per hit, down to level 1." },
  { icon: "target", color: "AMBER", title: "Capture capitals", text: "A capital that is captured knocks out the owner at once, even in team games. The fallen nation's remaining land goes neutral. The captor or nuker gets all of an AI nation's gold or half of a player's gold. A captured capital becomes an ordinary City." },
  { icon: "crown", color: "GOLD", title: "How to win", text: "From 10 minutes on, the last nation or team with a capital wins. If the last capitals fall together, the nation with the most land wins. Holding {win}% of the land still wins. Fallout doesn't count." },
  { icon: "alliance", color: "VIOLET", title: "Leaving online", text: "If you disconnect during play, a bot takes over. Reconnect while your capital stands to reclaim the seat. Leaving on purpose gives up the seat for good. In Ranked, your placement can only stay the same or get worse after you leave." },
  // (help_overlay.gd CUSTOM 2026-12-14: hosting, opened by the party panel's HOW HOSTING WORKS; the browser host lives in the full game)
  { id: "hosting", icon: "globe", color: "CYAN", title: "Host your own match", wide: true, text: "Play with friends without the public servers. Matches you host are Casual: up to 8 people plus bots, no Stars and no Elo.\n\nIn your browser (the full game, not this light client): invite friends to your party, then the leader presses HOST IN MY BROWSER (computer browsers only). Your tab runs the match and your friends connect straight to you. Keep the tab in front: a hidden tab pauses the match for everyone, and closing it ends the match.\n\nOn the desktop app: open HOST / JOIN BY ADDRESS and press HOST ON THIS PC. Your PC runs the match on port 8070 (UDP) and shows its address; friends type it under JOIN BY ADDRESS. On the same network that is all; over the internet, forward UDP port 8070 on your router to your PC.\n\nYour own server: start the game with -- --server (options --port=N, --bots=N, --max=N) and join it with ws://address:8070, or wss:// behind HTTPS. A browser can only join ws:// or wss:// addresses, and the website only wss://." },
];
const LEGAL = [
  "Frontline Conquest is a modified version of RoWorld, which is a modified version of OpenFront. © OpenFront and Contributors. RoWorld changes © 2026 Snick Co.",
  "It is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License, version 3, with the additional terms in its LICENSE file. It comes with ABSOLUTELY NO WARRANTY. The licence comes with the source code.",
  "Maps made with Natural Earth and NOAA ETOPO1 data (public domain). Country flags from Wikimedia Commons (public domain). Music by Rodrigo Flores.",
  "Not affiliated with or endorsed by OpenFront or RoWorld.",
];
const SOURCE_REPO = "ruihan12/Frontline-Conquest";
const KEYS_DESKTOP = [["Click", "Expand, attack or send a boat"], ["Right-click", "Diplomacy menu"], ["Drag", "Pan the map"], ["Wheel", "Zoom"], ["1 – 0", "Build & nukes"], ["R", "Reinforcements"], ["I", "ICBM mode"], ["Q / E", "Attack share −/+"], ["Space", "Attack at cursor"], ["Backspace", "Retreat your latest attack"], ["T", "Quick chat"], ["M", "Music"], ["Home", "Center on your nation"], ["Esc / Right-click", "Cancel · game menu"], ["H", "This help"], ["Tab", "Leaderboard"], ["F2 / Esc then Tab", "Console (owner only)"], ["Click a warship", "Then click the sea to move it"]];
const KEYS_TOUCH = [["Tap", "Expand, attack or send a boat"], ["Long-press", "Action menu"], ["Drag", "Pan the map"], ["Pinch", "Zoom"], ["Tap a slot", "Tap the map, then confirm"], ["Tap your land", "Inspect"], ["Tap a warship", "Then tap the sea to move it"], ["Tap an ally", "Donate or break the alliance"]];
const fill = (s) => s.replace(/\{(\w+)\}/g, (_, k) => ({ traitor_s: String(Math.round(R.TRAITOR_TICKS / 10)), traitor_def: "50", spacing: "15", def_mag: String(R.DEFENSE_POST_MAG).replace(/\.0$/, ""), def_cost: String(Math.round(R.DEFENSE_POST_COST)), sam_r: String(Math.round(samRange(1))), ws_retreat: "75", post_shoot: "", win: String(Math.round(WIN_SHARE * 100)) })[k] ?? "");

export function createHelpOverlay(ctx, parent) {
  const { root, dim } = overlay(parent, "rgba(3,4,13,.72)", () => api.close());
  const panel = glass(0, 0, 18, { tint: [0.045, 0.065, 0.13, 0.94] }); Object.assign(panel.style, { position: "absolute", display: "flex", flexDirection: "column", overflow: "hidden" }); root.append(panel);
  let builtCompact = -1;
  const card = (ph, pv) => h("div", { style: `background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.07);border-radius:12px;padding:${pv}px ${ph}px` });
  function medallion(ic, c) { const m = h("div", { style: `flex:0 0 52px;width:52px;height:52px;border-radius:26px;display:flex;align-items:center;justify-content:center;background:${css(c, 0.14)};border:1px solid ${css(c, 0.55)};box-shadow:0 0 10px ${css(c, 0.18)}` }); m.append(icon(ic, 26, c)); return m; }
  function section(n, d) {
    const c = T[d.color] || T.TEXT, el = card(16, 14); el.style.flex = "1"; el.style.minWidth = "0";
    const row = h("div.row", { style: "gap:14px;align-items:flex-start" }); el.append(row); row.append(medallion(d.icon, c));
    const v = h("div", { style: "display:flex;flex-direction:column;gap:5px;flex:1;min-width:0" });
    const tr = h("div.row", { style: "gap:8px" }); tr.append(label(String(n).padStart(2, "0"), 12, 800, c, 1), label(fill(d.title), 16, 700)); v.append(tr);
    let body = fill(d.text); if (ctx.touch) body = body.replace(/Right-click/g, "Long-press").replace(/Click/g, "Tap").replace(/click/g, "tap").replace(" (Q / E)", "").replace(" with the command bar (1 – 7)", " with BUILD");
    const t = label(body, 13, 500, T.TEXT_2); t.style.whiteSpace = "pre-wrap"; v.append(t);
    if (d.builds) {
      const g = h("div", { style: `display:grid;grid-template-columns:${ctx.compact ? "1fr" : "1fr 1fr"};gap:8px 18px` });
      for (const k of BUILD_KINDS) {
        const it = h("div.row", { style: "gap:10px;align-items:flex-start" });
        const chip = h("div", { style: `flex:0 0 30px;width:30px;height:30px;border-radius:8px;display:flex;align-items:center;justify-content:center;background:${css(T.GOLD, 0.1)};border:1px solid ${css(T.GOLD, 0.3)}` }); chip.append(icon(k, 16, T.GOLD));
        const tv = h("div", { style: "display:flex;flex-direction:column;min-width:0" }); const bl = label(ctx.rules ? ctx.rules.blurb(k) : "", 12, 500, T.TEXT_3); bl.style.whiteSpace = "normal";
        tv.append(label(TITLES[k], 13, 700), bl); it.append(chip, tv); g.append(it);
      }
      v.append(g);
    }
    row.append(v); return el;
  }
  function keyList(titleText, keys) {
    const v = h("div", { style: "display:flex;flex-direction:column;gap:7px;flex:1" }); v.append(caption(titleText, 11, T.TEXT_3));
    const g = h("div", { style: "display:grid;grid-template-columns:auto 1fr;gap:6px 12px;align-items:center" });
    for (const [k, d] of keys) { const cap = h("span", { style: "justify-self:start;padding:2px 8px 3px;border-radius:6px;background:rgba(255,255,255,.09);border:1px solid rgba(255,255,255,.2);border-bottom-width:2px" }); cap.append(label(k, 11, 700)); g.append(cap, label(d, 13, 500, T.TEXT_2)); }
    v.append(g); return v;
  }
  const cards = {}; // section id -> its card (openAt)
  function build() {
    for (const k of Object.keys(cards)) delete cards[k];
    const compact = ctx.compact; builtCompact = compact ? 1 : 0; panel.replaceChildren();
    const head = h("div.row", { style: `gap:14px;padding:${compact ? "12px 16px 8px" : "22px 28px 14px"}` });
    const tv = h("div", { style: "display:flex;flex-direction:column;gap:2px;flex:1" }); tv.append(label("HOW TO PLAY", compact ? 18 : 24, 800, T.TEXT, 3), label("Match rules and controls", 13, 500, T.TEXT_2));
    const cl = button("", "GlassButton", "close", 44, () => api.close()); Object.assign(cl.style, { width: "44px", padding: "0", justifyContent: "center" });
    head.append(icon("help", compact ? 22 : 28, T.AMBER), tv, cl);
    const scroll = h("div", { style: `flex:1;overflow-y:auto;overflow-x:hidden;padding:${compact ? "10px 12px 12px" : "18px 24px 22px"};border-top:1px solid rgba(255,255,255,.08)` });
    const body = h("div", { style: "display:flex;flex-direction:column;gap:18px" }); scroll.append(body);
    let row = null;
    SECTIONS.forEach((d, i) => {
      const c = section(i + 1, d); if (d.id) cards[d.id] = c;
      if (compact || d.wide) { body.append(c); row = null; return; }
      if (!row) { row = h("div", { style: "display:flex;gap:14px;align-items:stretch" }); body.append(row); }
      row.append(c); if (row.children.length >= 2) row = null;
    });
    const ctl = card(18, 16); const hr = h("div.row", { style: "gap:10px;margin-bottom:12px" }); hr.append(icon("layers", 18, T.CYAN), label("CONTROLS", 14, 800, T.TEXT, 2));
    const cols = h("div", { style: `display:flex;flex-direction:${compact ? "column" : "row"};gap:${compact ? 16 : 32}px` }); cols.append(keyList("Mouse & keyboard", KEYS_DESKTOP), keyList("Touch", KEYS_TOUCH)); ctl.append(hr, cols); body.append(ctl);
    const lg = card(18, 16); lg.style.cssText += ";display:flex;flex-direction:column;gap:8px"; lg.append(label("CREDITS & LICENCE", 14, 800, T.TEXT, 2));
    for (const p of LEGAL) { const t = label(p, 12, 500, T.TEXT_3); t.style.whiteSpace = "normal"; lg.append(t); } body.append(lg);
    const src = h("div.row", { style: "gap:4px;justify-content:center" }); const sb = button(SOURCE_REPO, "GhostButton", "github", 40, () => open("https://github.com/" + SOURCE_REPO, "_blank", "noopener")); sb.style.fontSize = "13px";
    src.append(label("Source", 13, 500, T.TEXT_3), sb); body.append(src);
    // CUSTOM (owner 2027-01-01, "a download button on the webpage"): the Windows app, same address whatever the version
    const dl = h("div.row", { style: "gap:4px;justify-content:center" }); const db = button("Download for Windows", "GhostButton", "globe", 40, () => { location.href = "/download/FrontlineConquest-win64.zip"; }); db.style.fontSize = "13px";
    dl.append(label("Windows app", 13, 500, T.TEXT_3), db); body.append(dl);
    panel.append(head, scroll); api._scroll = scroll;
  }
  function place() { const vp = ctx.vp, mx = ctx.compact ? 8 : 24, my = ctx.compact ? 6 : 28; const w = Math.min(1080, vp.x - mx * 2), hh = Math.min(820, vp.y - my * 2); Object.assign(panel.style, { width: w + "px", height: hh + "px", left: Math.round((vp.x - w) / 2) + "px", top: Math.round((vp.y - hh) / 2) + "px" }); }
  const api = {
    is_open: false, _scroll: null,
    open() { if (api.is_open) return; api.is_open = true; build(); place(); root.style.display = ""; dim.style.opacity = 0; requestAnimationFrame(() => (dim.style.opacity = 1)); popIn(panel, 0.95); ctx.sfx("open"); },
    close() { if (!api.is_open) return false; api.is_open = false; ctx.sfx("close"); dim.style.opacity = 0; panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180 }).onfinish = () => { if (!api.is_open) root.style.display = "none"; }; return true; },
    toggle() { api.is_open ? api.close() : api.open(); },
    /** help_overlay.gd open_at: opens scrolled to the section with this id */
    openAt(id) { api.open(); const c = cards[id], sc = api._scroll; if (!c || !sc) return; requestAnimationFrame(() => { sc.scrollTop += c.getBoundingClientRect().top - sc.getBoundingClientRect().top - 12; }); },
    apply_layout() { if (!api.is_open) return; if (builtCompact !== (ctx.compact ? 1 : 0)) build(); place(); },
    scroll_by(px) { if (api._scroll) api._scroll.scrollTop += px; },
  };
  return api;
}
