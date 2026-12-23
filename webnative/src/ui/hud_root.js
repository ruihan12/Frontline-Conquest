// Port of client/ui/client_hud.gd (UIRoot.luau) for the web viewer: builds every HUD part on the scaled #ui root, lays them
// out (UIRoot._layout), drives them each frame (phases, the bar, the board, the attacks, nukes, the feed) and turns the
// viewer's packets into the state facade. The viewer owns the map, the network and the drawing; it calls:
//   hello(h, map), nations(list), mine(n, attacks), lists(L), state(st), lobby(lb), teams(t), land(arr), event(e),
//   end(e), result(r), reject(r), pointer events (hover / click / context / hold), key(e), frame(dt), toast(text, kind).
import { T, uiRoot, onLayout, uiScale, viewport, touchDevice, relayout, h, label, glass, button, show, icon } from "./theme.js";
import { KIND_TRIBE, createState, createCtx, PHASE_SPAWN, PHASE_PLAYING, PHASE_OVER, S_OF } from "./ctx.js";
import { createRules, createMapInfo } from "./rules.js";
import { createTopStatus } from "./top_status.js";
import { createLeaderboard, flagUrl } from "./leaderboard.js";
import { createCommandBar } from "./command_bar.js";
import { createAttacksPanel } from "./attacks_panel.js";
import { createEventFeed, MSG } from "./event_feed.js";
import { createAlertBanner } from "./alert_banner.js";
import { createTooltip, createHoldRing } from "./tooltip.js";
import { createTargetCard } from "./target_card.js";
import { createPlaceConfirm } from "./place_confirm.js";
import { createRadialMenu } from "./radial_menu.js";
import { createSpawnOverlay } from "./spawn_overlay.js";
import { createWaitingRoom } from "./waiting_room.js";
import { createGameOver, OVER_DOMINATION, OVER_CAPITAL } from "./game_over.js";
import { showBanner } from "./banner.js";
import { createInteract } from "./interact.js";
import { createTopbar, createQuickChat } from "./topbar.js";
import { WIN_SHARE } from "./ctx.js";
import { createUnitCard } from "./unit_card.js";
import { createCoach, createAdvisor } from "./coach.js";
import { createTutorial } from "./tutorial.js";

export { flagUrl };

/** hooks (the viewer): send(intent), sfx(id, db), vote(on), leave(), qchat(id, tile), mapName(), focusTile(t), focusOwner(id),
 *  tileScreen(t) -> [cssX, cssY], tileAt([uiX, uiY]) -> tile, worldToUi(x, y) -> [uiX, uiY], pxPerTile(), world(name, ...),
 *  hasUnlock(key), openArsenal(key, from), toTitle(), musicOn(), toggleMusic(), openSettings(), openMenu(), toggleHelp(),
 *  labelTile(id), aimSams(tile, kind), shiftDown() */
export function createHudRoot(hooks) {
  const root = uiRoot();
  let tutorial = null;
  const state = createState();
  const ctx = createCtx(state, {
    sfx: (id, db) => hooks.sfx && hooks.sfx(id, db || 0), send: (d) => hooks.send && hooks.send(d), musicOn: () => (hooks.musicOn ? hooks.musicOn() : true),
    hasUnlock: (k) => (hooks.hasUnlock ? hooks.hasUnlock(k) : false), focusOwner: (id) => hooks.focusOwner && hooks.focusOwner(id), focusTile: (t, z, d) => hooks.focusTile && hooks.focusTile(t, z, d),
    hoverOwner: (id) => hooks.world && hooks.world("hoverOwner", id), tileScreen: (t) => (hooks.tileScreen ? hooks.tileScreen(t) : null),
  });
  ctx.ui_root = root; ctx.ui_scale = uiScale(); ctx.vp = viewport(); ctx.touch = touchDevice;
  ctx.rules = createRules(ctx);
  const layers = { map: h("div", { style: "position:absolute;inset:0;pointer-events:none" }), hud: h("div", { style: "position:absolute;inset:0;pointer-events:none" }), float: h("div", { style: "position:absolute;inset:0;pointer-events:none" }), top: h("div", { style: "position:absolute;inset:0;pointer-events:none" }) };
  root.append(layers.map, layers.hud, layers.float, layers.top);
  const L = layers.hud;
  const top = createTopStatus(ctx, L); top.visible = false;
  const board = createLeaderboard(ctx, L); board.visible = false;
  const attacks = createAttacksPanel(ctx, L, (aid) => interact.retreat(aid)); attacks.visible = false;
  const feed = createEventFeed(ctx, L);
  const notices = createEventFeed(ctx, layers.top, true);
  const alert = createAlertBanner(ctx, L);
  const spawn = createSpawnOverlay(ctx, L);
  const waiting = createWaitingRoom(ctx, L, { vote: (on) => hooks.vote && hooks.vote(on), leave: () => hooks.toTitle && hooks.toTitle(), mapName: () => (hooks.mapName ? hooks.mapName() : "") });
  const bar = createCommandBar(ctx, L, {
    buildChosen: (k) => interact.select_action(k), arsenalWanted: (key, from) => hooks.openArsenal && hooks.openArsenal(key, from), cancelPlacement: () => interact.cancel_aim(),
    statsTapped: () => { const sp = bar.stats_spec(); if (sp) tooltip.show_anchor(sp, bar.stats_el()); }, footprintChanged: () => queueLayout(), slotsChanged: () => queueLayout(),
  });
  bar.visible = false;
  const topbar = createTopbar(ctx, L, {
    musicOn: () => (hooks.musicOn ? hooks.musicOn() : true), toggleMusic: () => hooks.toggleMusic && hooks.toggleMusic(), toggleHelp: () => hooks.toggleHelp && hooks.toggleHelp(),
    toggleLeaderboard: () => board.toggle(), home: () => hooks.focusOwner && hooks.focusOwner(ctx.me()), openSettings: () => hooks.openSettings && hooks.openSettings(), openMenu: () => hooks.openMenu && hooks.openMenu(),
    inMatch: () => !!state.raw.hello,
  });
  const targetCard = createTargetCard(ctx, L); targetCard.bar = bar;
  const placeConfirm = createPlaceConfirm(ctx, layers.float); placeConfirm.bar = bar;
  const radial = createRadialMenu(ctx, layers.top); radial.bottom_limit = () => (bar.visible ? bar.top_edge() : ctx.vp.y);
  const holdRing = createHoldRing(layers.float);
  const unitCard = createUnitCard(ctx, L, layers.float); unitCard.bar = bar;
  const coach = createCoach(ctx, layers.float);
  coach.blockers = () => [bar.visible ? ctx.rect_of(bar.panel) : null, board.visible ? ctx.rect_of(board.panel) : null, attacks.visible ? ctx.rect_of(attacks.panel) : null, top.visible ? ctx.rect_of(top.panel) : null, ctx.rect_of(topbar.bar)].filter((r) => r && r.w > 0);
  const advisor = createAdvisor(ctx, { feed, coach, bar, top, layers, labelTile: (id) => (hooks.labelTile ? hooks.labelTile(id) : -1), focusOwner: (id) => hooks.focusOwner && hooks.focusOwner(id) });
  let adviseT = 0, attackedSeen = false;
  ctx.on("order", (k) => { if (k === "expand") coach.complete("expand"); else if (k === "attack") { coach.complete("expand"); coach.complete("contact"); coach.complete("select"); } else if (k === "boat") { coach.complete("boat"); coach.complete("select"); } else if (k === "build:city") coach.complete("city"); });
  ctx.on("ratio", () => { if (state.stateName === "play") coach.complete("ratio"); });
  ctx.on("select", () => coach.offer("select"));
  const quickChat = createQuickChat(ctx, layers.top, (id) => hooks.qchat && hooks.qchat(id, interact.hover_tile >= 0 ? interact.hover_tile : interact.last_pick));
  const over = createGameOver(ctx, layers.top, { toTitle: () => hooks.toTitle && hooks.toTitle(), spectate: () => (spectating = true), openArsenal: (k, f) => hooks.openArsenal && hooks.openArsenal(k, f), hasUnlock: (k) => (hooks.hasUnlock ? hooks.hasUnlock(k) : false), nextLobby: () => (ctx.state.raw && ctx.state.raw.lobby) || null, offline: () => !!(hooks.offline && hooks.offline()) });
  // client_hud.gd _toast_now / _naval_kind: a bad line about a nuke, bomb, incoming or attack is an alert, an alliance line wears the alliance colour,
  // naval news the warship glyph, a betrayal the betray glyph, a formed or ended alliance the alliance glyph
  const KIND_CAT = { good: MSG.GOOD, bad: MSG.BAD, warn: MSG.BAD, info: MSG.INFO, alert: MSG.ALERT, ally: MSG.ALLIANCE };
  function toastNow(text, kind) {
    const t = String(text).toLowerCase(); let k = kind;
    if ((kind === "bad" || kind === "warn") && /nuke|bomb|incoming|attack|your coast/.test(t)) k = "alert"; else if (/alliance|allied|ally/.test(t)) k = "ally";
    const naval = t.includes("sank your") || t.includes("your transport was sunk") || t.includes("your warship was sunk") || t.includes("you sank") || t.includes("your warship sank") || t.includes("trade ship");
    const ic = naval ? "warship" : t.includes("betrayed you") ? "betray" : t.startsWith("alliance formed") || (t.startsWith("your alliance with") && t.endsWith("has ended")) ? "alliance" : "";
    feed.toast(KIND_CAT[k] ?? MSG.INFO, text, ic);
  }
  const tooltip = createTooltip(ctx, layers.top); ctx.tooltip = tooltip;
  // SpectatePill (client_hud.gd _build_spectate_pill): shown at the bottom while the player watches a match their nation is out of (online: Leave only)
  const specSub = label("Drag to look around · click a nation for details", 11, 500, T.TEXT_2);
  const specLeave = button("Leave", "b-glass", "exit", 44, () => { spectating = false; hooks.toTitle && hooks.toTitle(); }); specLeave.style.fontSize = "13px";
  const specPill = glass(16, 8, 999, {}); Object.assign(specPill.style, { position: "absolute", left: "50%", bottom: "14px", transform: "translateX(-50%)", display: "none", zIndex: 40, pointerEvents: "auto" });
  specPill.append(h("div.row", { style: "gap:12px;align-items:center" }, icon("eye", 18, T.CYAN), h("div.col", { style: "gap:0" }, label("SPECTATING", 13, 800, T.TEXT), specSub), specLeave)); layers.top.append(specPill);
  const interact = createInteract(ctx, { tooltip, radial, bar, targetCard, placeConfirm, floatLayer: layers.float }, {
    world: (name, ...a) => { if (name === "selectedUnit") { if (a[0] > 0) unitCard.show_unit(a[0]); else unitCard.hide_card(); } return hooks.world && hooks.world(name, ...a); }, tileAt: (p) => (hooks.tileAt ? hooks.tileAt(p) : -1), worldToUi: (x, y) => (hooks.worldToUi ? hooks.worldToUi(x, y) : null),
    pxPerTile: () => (hooks.pxPerTile ? hooks.pxPerTile() : 1), labelTile: (id) => (hooks.labelTile ? hooks.labelTile(id) : -1), aimSams: (t, k) => (hooks.aimSams ? hooks.aimSams(t, k) : 0),
    openArsenal: (k, f) => hooks.openArsenal && hooks.openArsenal(k, f), focusTile: (t, z, d) => hooks.focusTile && hooks.focusTile(t, z, d), ping: (t) => hooks.qchat && hooks.qchat(1, t),
    screen: () => api.screen(), toggleHelp: () => hooks.toggleHelp && hooks.toggleHelp(), toggleQuickChat: () => quickChat.toggle(), toggleLeaderboard: () => board.toggle(),
    closeOverlays: () => { if (quickChat.is_open()) { quickChat.close(); return true; } return !!(hooks.closeOverlays && hooks.closeOverlays()); }, pauseOpen: () => !!(hooks.pauseOpen && hooks.pauseOpen()), shiftDown: () => shiftDown,
  });
  targetCard.fire = () => interact.fire_from_card(); targetCard.ally = () => interact.ally_from_card(); targetCard.betray = (a) => interact.betray_from_card(a); targetCard.donate = () => interact.donate_from_card(); targetCard.closed = () => hooks.world && hooks.world("selectedOwner", 0);
  placeConfirm.confirmed = () => interact.confirm_ghost(); placeConfirm.cancelled = () => interact.cancel_aim();
  placeConfirm.blockers = () => [board.visible ? ctx.rect_of(board.panel) : null, attacks.visible ? ctx.rect_of(attacks.panel) : null, top.visible ? ctx.rect_of(top.panel) : null].filter(Boolean);
  radial.picked = (id, t) => interact.on_radial(id, t);
  tutorial = createTutorial(ctx, layers.float, { top, bar, placeConfirm, interact, advisorFrontier: () => advisor.frontier_point(), labelTile: (id) => (hooks.labelTile ? hooks.labelTile(id) : -1), focusTile: (t, z, d) => hooks.focusTile && hooks.focusTile(t, z, d) });
  tutorial.closed = () => (coach.muted = false);
  tutorial.finished = (how) => { if (how === "done") for (const id of ["expand", "ratio", "city", "contact", "select"]) coach.complete(id); };
  unitCard.closed = () => { interact.selected_unit = 0; hooks.world && hooks.world("selectedUnit", -1); };
  let lastDest = -1;
  top.rankProvider = () => board.my_rank(); top.onTap = () => board.toggle();
  board.toggled = () => queueLayout(); attacks.toggled = () => queueLayout();
  // the capital alert (client_hud _capital_alert): a red chip over the bar while our capital is threatened
  const capAlert = button("Your capital is under threat!", "b-danger", "target", 40, () => { const c = state.capital_of(ctx.me()); if (c) hooks.focusTile && hooks.focusTile(c.tile, 0, 0.35); }); // (0.35 s glide, zoom kept)
  Object.assign(capAlert.style, { position: "absolute", left: "50%", transform: "translateX(-50%)", display: "none", pointerEvents: "auto" }); L.append(capAlert);

  let phase = -2, wasPlay = false, stateSeen = "", statsT = 0, growthT = 0, layoutQueued = false, spectating = false, shiftDown = false, matchStats = null, capNext = 0, capUntil = 0, lastStructs = [], warBegun = false;
  addEventListener("keydown", (e) => { if (e.key === "Shift") shiftDown = true; }); addEventListener("keyup", (e) => { if (e.key === "Shift") shiftDown = false; interact.key_up(e); });
  function queueLayout() { if (layoutQueued) return; layoutQueued = true; requestAnimationFrame(() => { layoutQueued = false; layout(); }); }
  function layout() {
    ctx.vp = viewport(); ctx.ui_scale = uiScale(); const vp = ctx.vp;
    ctx.compact = vp.y < 560 || vp.x < 900; ctx.wide = vp.x >= 1420 + bar.extra_width() + 62 * bar.port_slots.length;
    topbar.refresh(); const tr = topbar.rect();
    Object.assign(ctx.airship_bar, { x: 0, y: 0, w: tr.x + tr.w + 8, h: tr.y + tr.h + 2 }); Object.assign(ctx.reserved_top_left, { x: 0, y: 0, w: tr.x + tr.w + 8, h: tr.y + tr.h + 8 });
    top.apply_layout(); spawn.apply_layout(); waiting.apply_layout(); bar.apply_layout();
    let boardTop = 12 + ctx.insets.y; const boardW = ctx.compact ? 250 : 300, boardLeft = vp.x - 12 - ctx.insets.z - boardW;
    for (const b of [top.visible ? top.panel : null, spawn.visible ? spawn.panel : null]) { if (!b) continue; const r = ctx.rect_of(b); if (r.x + r.w + 12 > boardLeft) boardTop = Math.max(boardTop, r.y + r.h + 10); }
    board.apply_layout(boardTop);
    if (ctx.compact && top.visible && !board.expanded) { const r = ctx.rect_of(top.panel), pw = board.pill.offsetWidth, minX = r.y >= ctx.reserved_top_left.end.y ? ctx.insets.x + 8 : ctx.reserved_top_left.end.x + 8; if (r.x - 8 - pw >= minX) board.place_pill_left_of(r); }
    const attTop = Math.max(board.visible ? board.bottom_edge() : 0, top.visible ? top.bottom_edge() : 0) + 10;
    attacks.tray_open = bar.tray.style.display !== "none";
    attacks.apply_layout(attTop, (bar.visible ? bar.top_edge() : vp.y - ctx.insets.w) - 8); if (attacks.visible) attacks.refresh();
    // the feed (340 px wide at the left) sits above whatever part of the bar (panel, tray, aim chip) reaches under it; a bar that starts to its right leaves the corner free
    let barTop = vp.y - ctx.insets.w - 4; const fx0 = 16 + ctx.insets.x, fx1 = fx0 + 340 + 12;
    if (bar.visible) for (const el of [bar.panel, bar.tray, bar.placeChip]) { if (!el || el.style.display === "none") continue; const r = ctx.rect_of(el); if (r.x < fx1 && r.x + r.w > fx0) barTop = Math.min(barTop, r.y); }
    if (!ctx.compact) barTop = Math.min(barTop, vp.y - ctx.insets.w - 4);
    feed.apply_layout(barTop - 12); notices.apply_layout_top((top.visible ? top.bottom_edge() : 12) + 10);
    capAlert.style.bottom = vp.y - barTop + 10 + "px";
    layoutAlert(); if (over.is_open) over.apply_layout();
  }
  function layoutAlert() {
    if (ctx.compact) { alert.apply_layout(top.panel.offsetTop || 8, 8 + ctx.insets.z); return; }
    let y = 12 + ctx.insets.y; if (top.visible) y = top.bottom_edge() + 10; else if (spawn.visible) y = spawn.bottom_edge() + 10; alert.apply_layout(y);
  }
  onLayout(() => queueLayout());

  // ---- the match's own stats (GameOver cards): peak land, max troops, nations eliminated
  function resetStats() { matchStats = { peak: 0, maxTroops: 0, kills: 0, conq: 0, startTick: -1, fellAt: -1, killer: 0, seenAlive: new Set(), award: null }; }
  resetStats();
  function sampleStats() {
    const o = ctx.my(); if (!o) return; const st = matchStats;
    st.peak = Math.max(st.peak, state.land_share(o.id)); st.maxTroops = Math.max(st.maxTroops, o.troops);
    for (const n of state.raw.nations) if (n && n.killer === ctx.me() && n.alive === false && !st.seenAlive.has(n.id)) { st.seenAlive.add(n.id); st.kills++; const ow = state.get_owner(n.id); if (!ow || ow.kind !== KIND_TRIBE) st.conq++; /* (Stars: tribes do not count) */ }
  }
  /** game/strikes.gd match_stars / _stars_calc (RoWorld Data/Stars.luau): the Stars this match paid, once per match (an eliminated player's award stands) */
  function awardFor(win) {
    const st = matchStats; if (st.award) return st.award;
    const nats = state.owners(), mine = ctx.my(), me = ctx.me(); if (!mine) return null;
    const field = Math.max(1, nats.filter((n) => n.kind !== KIND_TRIBE).length), others = nats.filter((n) => n.id !== me && n.kind !== KIND_TRIBE && n.alive !== false && (n.tiles | 0) > 0);
    const aliveMe = mine.alive !== false && (mine.tiles | 0) > 0, more = others.filter((n) => n.tiles > mine.tiles).length;
    const place = win ? 1 : aliveMe ? 1 + more : others.length + 1;
    const minutes = Math.min(240, Math.max(0, (st.fellAt >= 0 ? st.fellAt : matchSecs()) / 60)), peakTiles = st.peak * state.contestable;
    const shares = peakTiles / (Math.max(state.contestable, 1) / field), sc = field > 1 ? Math.min(1, Math.max(0, 1 - (place - 1) / (field - 1))) : 1, pscore = field > 1 ? sc * sc : 1;
    const mult = [0.4, 0.7, 1.0][Math.max(0, Math.min(2, state.raw.diff | 0))], q = (x) => (x <= 0 ? 0 : Math.max(5, Math.floor(x / 5 + 0.5) * 5));
    const rows = [["played", 100], ["survived", 15 * minutes], ["territory", 30 * Math.max(shares, 0)], ["conquests", 54 * st.conq], ["placed", 14 * pscore * minutes]]; if (win) rows.push(["victory", 18 * minutes]);
    const lines = []; let total = 0; for (const [k, v] of rows) { const a = q(v * mult); if (a > 0) { lines.push([k, a]); total += a; } }
    if (hooks.hasUnlock && hooks.hasUnlock("stars2x") && total > 0) { lines.push(["double", total]); total *= 2; }
    const bal = (hooks.stars ? hooks.stars() : 0) | 0; st.award = { total, balance: bal + total, lines }; if (hooks.payAward) hooks.payAward(total); return st.award;
  }
  const matchSecs = () => (ctx.play_start_tick >= 0 ? Math.max(0, (state.tick - ctx.play_start_tick) / 10) : 0);

  function phaseChanged(ph, before) {
    top.visible = ph === PHASE_PLAYING || ph === PHASE_OVER;
    const wasSpawn = spawn.visible; spawn.visible = ph === PHASE_SPAWN && !state.inWaitingRoom(); if (spawn.visible && !wasSpawn) spawn.on_show();
    if (ph !== PHASE_PLAYING) alert.clear();
    board.visible = ph === PHASE_PLAYING; attacks.visible = ph === PHASE_PLAYING;
    if (ph === PHASE_SPAWN || (ph === PHASE_PLAYING && before !== PHASE_SPAWN) || ph === -1) { spectating = false; feed.clear(); openReq.clear(); openRenew.clear(); board.close_for_match(); ctx.play_start_tick = -1; ctx.alive_from_tick = NaN; resetStats(); spectating = false; warBegun = false; coach.clear(); advisor.reset(); attackedSeen = false; }
    if (ph === PHASE_PLAYING && before === PHASE_SPAWN && !warBegun) { warBegun = true; advisor.war_begins(); }
    if (ph === PHASE_PLAYING) { ctx.play_start_tick = state.tick; board.refresh(); attacks.mark_dirty(); }
    layout();
  }
  function capitalAlert() {
    const t = performance.now(), c = state.capital_of(ctx.me());
    if (state.stateName !== "play" || !c) { capAlert.style.display = "none"; capNext = 0; return; }
    if (capAlert.style.display !== "none" && t >= capUntil) capAlert.style.display = "none";
    if (t < capNext) return;
    // threatened: an enemy attack against us has its front within ~30 tiles of the capital, or a missile aimed near it
    const W = state.W, cx = c.tile % W, cy = Math.floor(c.tile / W); let threat = false, missile = false;
    for (const m of (state.raw.units && state.raw.units.missiles) || []) if (m.tgt_o === ctx.me() && m.to && Math.hypot(m.to[0] - cx, m.to[1] - cy) < 40) { threat = missile = true; break; }
    if (!threat) for (const a of state.attacks()) if (a.t === ctx.me() && a.a && a.tgt >= 0 && Math.hypot((a.tgt % W) - cx, Math.floor(a.tgt / W) - cy) < 30) { threat = true; break; }
    if (threat) { capNext = t + 15000; capUntil = t + 4500; capAlert.style.display = ""; if (missile) ctx.sfx("nuke_warning"); }
  }

  // alliance cards from the replicated lists (S_STATE reqs / allies / ext), as the Godot viewer's game does
  const openReq = new Set(), openRenew = new Set();
  function syncDiplomacy() {
    const st = state.raw.state, me = ctx.me(); if (!st || st.state !== "play" || !me) return;
    const want = new Set(); for (const k of Object.keys(st.reqs || {})) { const key = +k, from = Math.floor(key / 1024), to = key % 1024; if (to === me && from !== me) want.add(from); }
    for (const f of want) if (!openReq.has(f)) { openReq.add(f); feed.alliance_request(f); ctx.sfx("ally_request"); }
    for (const f of [...openReq]) if (!want.has(f)) { openReq.delete(f); feed.close_request(f); }
    const renew = new Set();
    for (const [k, until] of Object.entries(st.allies || {})) { const key = +k, lo = Math.floor(key / 4096), hi = key % 4096; if (lo !== me && hi !== me) continue; const other = lo === me ? hi : lo; if (until - state.tick <= 300 && until > state.tick) { const ai = state.alliance_info(me, other); if (!(ai && ai.me_asked)) renew.add(other); } }
    for (const o of renew) if (!openRenew.has(o)) { openRenew.add(o); const ai = state.alliance_info(me, o); feed.alliance_renewal(o, st.allies[Math.min(me, o) * 4096 + Math.max(me, o)], !!(ai && ai.other_asked)); ctx.sfx("ally_request"); }
    for (const o of [...openRenew]) if (!renew.has(o)) { openRenew.delete(o); feed.close_renewal(o); }
  }
  let diploT = 0;

  const api = {
    state, ctx, layers, root, unitCard, coach, advisor, tutorial, top, board, bar, attacks, feed, alert, spawn, waiting, over, tooltip, radial, interact, targetCard, placeConfirm, quickChat, topbar,
    screen() { if (!state.raw.hello) return "title"; if (state.stateName === "pick") return "spawn"; if (state.stateName === "play") return "play"; return "over"; },
    // ---- packets
    hello(hl, map) {
      state.raw.hello = hl; state.raw.diff = hl.diff | 0; state.raw.ranked = !!hl.ranked; state.raw.teamGame = !!hl.team_game; state.raw.state = null; state.raw.structs = []; state.raw.attacks = []; state.raw.lobby = null; state.raw.teams = null;
      state.map = createMapInfo(map.codes, map.w, map.h, (map.meta && +map.meta.k_lin) || 1); state.map.name = map.name;
      state.raw.nations = (hl.nations || []).map((n, i) => ({ id: i + 1, name: n[0], color: n[1], ai: n[2], bot: n[3], human: n[4], prot: n[5], alive: n[6] !== false, flag: n[7] || "", skin: n[8] || "", troops: 0, gold: 0 }));
      if (localStorage.getItem("fctutnow") === "1") { localStorage.removeItem("fctutnow"); if (!ctx.setting("tutorial_off", false)) { tutorial.begin(); coach.muted = true; } }
      state.bump(); over.close(); alert.clear(); feed.clear(); interact.cancel_aim(false); targetCard.hide_card(); radial.close(false); phase = -2; stateSeen = ""; topbar.refresh(); layout();
    },
    nation_info(list) { for (const [id, name, color, alive, human, flag, skin] of list) { if (id < 1) continue; const n = state.raw.nations[id - 1] || (state.raw.nations[id - 1] = { id, troops: 0, gold: 0 }); Object.assign(n, { name, color, alive: alive !== false, human, flag: flag || "", skin: skin || "" }); } state.bump(); },
    nations(list) { for (const e of list) { const n = state.raw.nations[e.id - 1]; if (!n) continue; Object.assign(n, { troops: e.troops, gold: e.gold, alive: !!e.alive, bonus: e.bonus, reinfCd: e.reinfCd, donCd: e.donCd, donGcd: e.donGcd, killer: e.killer }); } state.bump(); },
    mine(n, atks) { if (n) api.nations([n]); state.raw.attacks = atks || []; attacks.mark_dirty(); },
    lists(Lst) {
      if (Lst.structs) {
        state.raw.structs = Lst.structs; lastStructs = Lst.structs;
        const cities = {}; for (const st of Lst.structs) if (S_OF[st.k] === 0 && !(st.bt > 0)) cities[st.o] = (cities[st.o] || 0) + (st.level || 1);
        for (const n of state.raw.nations) if (n) n.cities = cities[n.id] || 0; state.bump(); bar.refresh_buttons();
      }
      if (Lst.missiles) alert.sync(Lst.missiles);
    },
    units(lists) { state.raw.units = lists; },
    state(st) { const was = state.raw.state; state.raw.deployRun = !!(was && was.state === "pick" && st.state === "pick" && st.deploy_t < was.deploy_t); /* the shared spawn timer is running (it fell since the last number) */
      { const now = performance.now(), end = now + (st.deploy_t || 0) * 1000, r = state.raw; // the countdown's end on this page's clock: a new number only nudges it (a big jump, as a restart, replaces it), so the display counts down smoothly between the host's numbers
        if (!state.raw.deployRun || r.deployEnd == null || Math.abs(end - r.deployEnd) > 600) r.deployEnd = end; else r.deployEnd += (end - r.deployEnd) * 0.15; }
      state.raw.state = st; state.raw.tick = st.tick; state.raw.tickAt = performance.now(); state.bump(); },
    lobby(lb) { state.raw.lobby = lb; },
    teams(t) { state.raw.teams = t; state.bump(); },
    land(arr) { state.raw.land = arr; state.bump(); },
    owner_array(arr, fall) { state.raw.owner = arr; state.raw.fall = fall; },
    tick(t) { state.raw.tick = t; state.raw.tickAt = performance.now(); },
    event(e) {
      if (!e) return;
      if (e.type === "note" && e.text) toastNow(e.text, e.kind || "info");
      else if (e.type === "ally_request" && e.actor > 0) feed.alliance_request(e.actor);
      else if (e.type === "ally_renew" && e.actor > 0) feed.alliance_renewal(e.actor, e.until || state.tick + 300, !!e.asked);
      else if (e.type === "alliance_request" && e.actor > 0) feed.toast(MSG.ALLIANCE, `${state.owner_name(e.actor)} sent you an alliance request`);
      else if (e.type === "attack" && e.actor > 0) feed.toast(MSG.BAD, `${state.owner_name(e.actor)} is attacking you`);
    },
    end(e) {
      state.raw.winnerTeam = e.winner_team || 0;
      const me = ctx.me(), win = e.winner === me || (e.winner_team && e.winner_team === e.me_team), o = ctx.my(), fell = !!(o && !o.alive);
      let kind = win ? "victory" : fell ? "result" : "defeat";
      const winner = e.winner || 0, reason = e.capital_win ? OVER_CAPITAL : winner > 0 && ctx.win_share(winner) >= WIN_SHARE - 0.0005 ? OVER_DOMINATION : -1;
      over.set_award(awardFor(!!win));
      over.open(kind, winner, 0, { peak_share: matchStats.peak, max_troops: matchStats.maxTroops, kills: matchStats.kills, duration_s: matchStats.fellAt >= 0 ? matchStats.fellAt : matchSecs(), match_s: matchSecs(), capital_fell: !!e.capital_fell }, reason);
      if (win) showBanner(ctx, layers.float, "VICTORY", "", T.GOLD, 1.2, -1, 0, true);
    },
    set_over_extra(nodes) { over.set_extra(nodes); },
    toast(text, kind = "info") { toastNow(text, kind); },
    notice(text, kind = "info") { notices.toast(kind === "bad" ? MSG.BAD : MSG.INFO, text); },
    // ---- pointer (ui px; the viewer converts) and keys
    hover(tile) { interact.on_hover(tile); },
    click(tile, pos) { interact.on_click(tile, pos); },
    context(tile, pos) { interact.on_context(tile, pos); },
    hold(pos, k) { holdRing.set_hold(pos, k); },
    map_moved() { interact.follow_ghost(); },
    key(e) { if (e.repeat && e.code !== "KeyQ" && e.code !== "KeyE") return false; if (e.code === "Escape") return interact.escape(); return interact.on_key(e, false); },
    // ---- per frame
    frame(dt) {
      const ss = state.stateName, inMatch = !!state.raw.hello, play = inMatch && ss === "play";
      if (ss !== stateSeen) { stateSeen = ss; if (ss !== "over" && over.is_open) over.close(); topbar.refresh(); layout(); }
      const ph = inMatch ? state.phase : -1, room = inMatch && waiting.should_show();
      if (room !== waiting.visible) { waiting.visible = room; if (ph === PHASE_SPAWN) { const was = spawn.visible; spawn.visible = !room; if (spawn.visible && !was) spawn.on_show(); } layout(); }
      if (ph !== phase) { const before = phase; phase = ph; phaseChanged(ph, before); }
      interact.enabled = inMatch && (ss === "pick" || ss === "play") && !over.is_open && !(waiting.visible);
      const alive = !!(ctx.my() && ctx.my().alive);
      const barOn = play && alive && !spectating;
      { const sp = spectating && play && !over.is_open; if (sp !== (specPill.style.display !== "none")) specPill.style.display = sp ? "" : "none";
        if (sp) { const k = state.raw.nations[0] ? state.raw.nations[0].killer || 0 : 0; const t = k > 0 ? `Conquered by ${state.owner_name(k)} · the war goes on without you` : "Your nation fell · the war goes on without you"; if (specSub.textContent !== t) specSub.textContent = t; } }
      if (barOn !== wasPlay) { wasPlay = barOn; bar.visible = barOn; if (barOn) { bar.reset_rate(); bar.refresh(false); } else interact.cancel_aim(false); layout(); }
      if (play) {
        sampleStats();
        if (!alive && matchStats.fellAt < 0 && ctx.play_start_tick >= 0) {
          matchStats.fellAt = matchSecs(); const o = ctx.my(), killer = o ? state.raw.nations[0].killer || 0 : 0;
          over.set_award(awardFor(false));
          over.open("eliminated", 0, killer, { peak_share: matchStats.peak, max_troops: matchStats.maxTroops, kills: matchStats.kills, duration_s: matchStats.fellAt, capital_fell: false }); alert.clear();
        }
      }
      capitalAlert();
      top.visible && top.update(dt); spawn.update(dt); waiting.update(dt); feed.update(dt); notices.update(dt); over.update(dt); tooltip.update(dt); radial.update(dt); placeConfirm.update(); targetCard.update(dt); interact.update(dt); unitCard.update(dt);
      if (interact.unit_dest !== lastDest) { lastDest = interact.unit_dest; if (lastDest >= 0) { unitCard.mark_destination(lastDest); interact.unit_dest = -1; lastDest = -1; } }
      diploT += dt; if (diploT >= 0.25) { diploT = 0; syncDiplomacy(); }
      coach.visible = (play || ss === "pick") && !over.is_open; tutorial.visible = (play || ss === "pick") && !over.is_open; tutorial.update(dt); coach.eff_a = radial.is_open || interact.aim_kind ? 0 : 1; coach.update(dt);
      adviseT += dt; if (adviseT >= 0.5 && inMatch) { adviseT = 0; advisor.check_threats(); advisor.check_tips(); if (!attackedSeen && state.attacks().some((a) => a.t === ctx.me() && a.a !== ctx.me())) { attackedSeen = true; coach.offer("attacked", () => (attacks.visible ? (() => { const r = ctx.rect_of(attacks.panel); return r.w ? [r.x + r.w / 2, r.y + 12] : null; })() : null)); } }
      if (!play) return;
      statsT += dt; if (statsT >= 0.25) { statsT = 0; bar.refresh(true); board.mark_dirty(); }
      growthT += dt; if (growthT >= 0.5) { growthT = 0; bar.sample_growth(); }
      alert.update(dt); bar.update(dt); board.update(dt); attacks.update(dt);
    },
    relayout: () => { relayout(); layout(); },
  };
  void glass; void label; void show; void PHASE_OVER;
  layout();
  return api;
}
