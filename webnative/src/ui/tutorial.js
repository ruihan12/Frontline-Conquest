// Port of client/ui/tutorial.gd (Tutorial): six steps in a small card under the status pill, each with a pulsing mark on
// what to touch, advancing when the player has done it. Starts only from the title's Tutorial button (owner rule: never by
// itself). Online it runs in the solo-vs-bots match: the Godot one's gold gift before the City step and its Stars are
// offline-only (the server holds gold and Stars), so they are left out; the ratio cap and the troop floor are kept.
import { T, css, h, label, glass, setAccent, button, setText } from "./theme.js";
import { PHASE_PLAYING, PHASE_OVER, S_OF } from "./ctx.js";

const DONE_S = 0.9, END_S = 9, SPAWN_TRIES = 240, SPAWN_ROOM = 35, RATIO_CAP = 0.5, AUTO_SPAWN_S = 12, GROW_TAPS = 1, GROW_READY = 0.3, EARLY_S = 2;
const CONTACT_WAIT_S = 25, RATIO_GOAL = 0.35, RATIO_LOW = 0.3, RATIO_HIGH = 0.4, RATIO_HOLD_S = 0.2, RATIO_MAX_S = 30, RATIO_TOO_MUCH = "Too many! Tap 35%", STEP_MAX_S = 75, NUDGE_S = 5;
const STEPS = [
  { id: "spawn", touch: "Tap the map to choose your capital", desktop: "Click the map to choose your capital" },
  { id: "expand", touch: "Tap the land next to you to take it", desktop: "Click the land next to you to take it" },
  { id: "grow", touch: "Tap empty land to expand", desktop: "Click empty land to expand", wait: "Now let your troops refill", early: "Done! Next time, let the bar fill", bar: true },
  { id: "attack", touch: "Tap %s, then tap again to attack", desktop: "Click %s's land to attack them" },
  { id: "ratio", touch: "Tap 35% below. Keep troops home!", desktop: "Click 35% on the Attack bar. Keep troops home!", max_s: RATIO_MAX_S },
  { id: "city", touch: "Open BUILD and place a new City", desktop: "Pick City (1) and place a new City" },
];

/** ui: { top, bar, placeConfirm, interact, advisorFrontier(), labelTile(id), focusTile(t) } */
export function createTutorial(ctx, parent, ui) {
  const mark = h("canvas", { style: "position:absolute;left:0;top:0;pointer-events:none;display:none" }); parent.append(mark);
  const card = glass(12, 8, 10); setAccent(card, T.AMBER); card.style.borderColor = css(T.AMBER, 0.5); card.style.display = "none"; parent.append(card);
  card.addEventListener("pointerdown", (e) => e.stopPropagation());
  const row = h("div.row", { style: "gap:10px" }); card.append(row);
  const count = label("1 / 6", 12, 800, T.AMBER);
  const v = h("div", { style: "display:flex;flex-direction:column;gap:5px;flex:1" });
  const text = label("", 14, 700, T.TEXT); text.style.whiteSpace = "pre-line";
  const bar = h("div", { style: "position:relative;height:5px;border-radius:3px;background:rgba(255,255,255,.15);display:none" }); const fill = h("div", { style: "position:absolute;left:0;top:0;bottom:0;border-radius:3px;min-width:5px" }); bar.append(fill);
  v.append(text, bar);
  const skip = button("Skip", "GhostButton", "", 36, () => { if (ending > 0) close(); else api.stop("skipped"); }); Object.assign(skip.style, { fontSize: "12px", minWidth: "52px", padding: "4px 10px" });
  row.append(count, v, skip);
  let i = 0, t = 0, stepT = 0, flash = 0, ending = 0, idle = 0, spot = -1, picked = false, neighbour = 0, started = false, shown = -1, taps = 0, ready = null, refillF = -1, line = "", ratioOk = 0, ratioHigh = false, fillF = 0, fillCol = T.AMBER;
  let markP = null, markAround = -1; const orders = { any: false, onOwner: false };
  const tint = (col) => { setAccent(card, col); card.style.borderColor = css(col, 0.5); count.style.color = css(col); };
  const pop = (k = 0.94) => card.animate([{ opacity: 0, transform: `scale(${k})` }, { opacity: 1, transform: "scale(1)" }], { duration: 300, easing: "cubic-bezier(.2,1.4,.4,1)" });
  function place() {
    const vp = ctx.vp, ins = ctx.insets, c = ctx.compact; text.style.fontSize = (c ? 13 : 15) + "px"; text.style.width = (ending > 0 ? 256 : c ? 200 : 260) + "px";
    const w = card.offsetWidth || 340; const x = Math.max(ins.x + 8, Math.min((vp.x - w) / 2, Math.max(ins.x + 8, vp.x - ins.z - w - 8)));
    let y = ins.y + (c ? 62 : 74); if (ui.top && ui.top.visible) y = Math.max(y, ui.top.bottom_edge() + 8);
    card.style.left = Math.floor(x) + "px"; card.style.top = Math.floor(y) + "px";
  }
  function setFill(f, col) { fillF = f; fillCol = col; fill.style.width = Math.max(0, Math.min(1, f)) * 100 + "%"; fill.style.background = css(col); }
  function say(n, arg = "") {
    const st = STEPS[n - 1]; let txt = ctx.touch ? st.touch : st.desktop; if (txt.includes("%s")) txt = txt.replace("%s", arg || "them");
    count.textContent = `${n} / ${STEPS.length}`; text.textContent = txt; bar.style.display = st.bar ? "" : "none"; setFill(0, T.AMBER); setText(skip, "Skip"); tint(T.AMBER);
    card.style.display = n > 1 ? "" : "none"; if (n > 1) { place(); pop(); }
  }
  function advance(passed = false) {
    if (!passed) { ctx.sfx("confirm", -4); if (card.style.display !== "none") { tint(T.GREEN); text.textContent = "Nice!"; bar.style.display = "none"; flash = DONE_S; } }
    i++; stepT = 0; idle = 0; shown = -1; if (i > STEPS.length) api.stop("done");
  }
  function close() { ending = 0; card.style.display = "none"; api.closed && api.closed(); }
  function findSpot() {
    const s = ctx.state, m = s.map; if (!m) return -1; const W = m.W, H = m.H, starts = [];
    for (const o of s.owners()) { const lt = ui.labelTile(o.id); if (o.alive && lt >= 0 && o.tiles > 0) starts.push(lt); }
    let best = -1, bestD = -1;
    for (let k = 0; k < SPAWN_TRIES; k++) {
      const tt = Math.floor(Math.random() * W * H); if (!m.is_land(tt) || !m.is_contestable(tt) || s.tile_owner(tt) !== 0 || m.is_coastal(tt)) continue;
      let d = Infinity; for (const o2 of starts) d = Math.min(d, Math.hypot((tt % W) - (o2 % W), Math.floor(tt / W) - Math.floor(o2 / W)));
      d = Math.min(d, SPAWN_ROOM); const off = Math.abs(Math.floor(tt / W) / H - 0.45); d -= Math.max(0, off - 0.27) * 300;
      if (d > bestD) { best = tt; bestD = d; }
    }
    return best;
  }
  function drawMark() {
    const vp = ctx.vp; if (mark.width !== Math.ceil(vp.x) || mark.height !== Math.ceil(vp.y)) { mark.width = Math.ceil(vp.x); mark.height = Math.ceil(vp.y); }
    const g = mark.getContext("2d"); g.clearRect(0, 0, mark.width, mark.height); if (!markP) return;
    const p = markP, k1 = (t % 1.1) / 1.1, k2 = ((t + 0.55) % 1.1) / 1.1, inner = markAround >= 0 ? markAround + 4 : 12, outer = inner + (markAround >= 0 ? 16 : 22);
    g.lineWidth = 3; g.strokeStyle = css(T.AMBER, k1 * 0.95); g.beginPath(); g.arc(p[0], p[1], outer - (outer - inner) * k1, 0, 6.2832); g.stroke();
    g.lineWidth = 2; g.strokeStyle = css(T.AMBER, k2 * 0.95); g.beginPath(); g.arc(p[0], p[1], outer - (outer - inner) * k2, 0, 6.2832); g.stroke();
  }
  function setMark(p, around = -1) { if (!p || p[0] < 0 || p[1] < 0 || p[0] > ctx.vp.x || p[1] > ctx.vp.y) { markP = null; mark.style.display = "none"; return; } markP = p; markAround = around; mark.style.display = ""; }
  const centreOf = (el) => { if (!el || el.offsetParent === null) return null; const r = ctx.rect_of(el); return r.w ? r : null; };
  const api = {
    active: false, closed: null, finished: null,
    /** every order the HUD sends: {type, tile, target} */
    on_order(intent) { if (!api.active || !intent) return; if (intent.type === "attack" || intent.type === "boat") { orders.any = true; const tg = intent.target != null ? intent.target : intent.tile != null ? ctx.state.tile_owner(intent.tile) : 0; if (tg > 0) orders.onOwner = true; } },
    begin() { api.active = true; i = 1; stepT = flash = ending = idle = 0; spot = -1; picked = false; neighbour = 0; shown = -1; started = false; card.style.display = "none"; ctx.ratio_max = 1; ctx.set_ratio(0.2); ctx.ratio_max = RATIO_CAP; },
    stop(how) {
      if (!api.active) return; api.active = false; mark.style.display = "none"; markP = null; ctx.ratio_max = 1;
      if (how === "done") { ending = END_S; count.textContent = "★"; text.textContent = "Tutorial complete!\nSpend Stars in the ARSENAL"; bar.style.display = "none"; setText(skip, "OK"); tint(T.GREEN); card.style.display = ""; place(); ctx.sfx("unlock", -4); }
      else card.style.display = "none";
      ctx.set_setting("tutorial", how); api.finished && api.finished(how); if (how !== "done") api.closed && api.closed();
    },
    apply_layout() { if (card.style.display !== "none") place(); },
    set visible(on) { card.style.visibility = mark.style.visibility = on ? "" : "hidden"; },
    update(dt) {
      t += dt; if (markP) drawMark();
      if (ending > 0) { ending -= dt; if (ending <= 0) close(); return; }
      if (!api.active) return;
      const s = ctx.state; if (s.phase === PHASE_OVER) { api.stop("left"); return; }
      if (flash > 0) { flash -= dt; setMark(null); if (flash > 0) return; }
      const st = STEPS[i - 1], o = ctx.my(), any = orders.any, onOwner = orders.onOwner; orders.any = orders.onOwner = false; stepT += dt;
      if (!started && stepT > 1) started = true; idle = any ? 0 : idle + dt;
      let point = null, around = -1; const id = st.id;
      if (id === "spawn") {
        if (o && o.spawned && o.tiles > 0) { advance(); return; }
        if (spot < 0) { spot = findSpot(); stepT = 0; if (spot >= 0) ui.focusTile(spot); }
        if (spot >= 0) { point = ctx.tile_screen_pos(spot); if (stepT > AUTO_SPAWN_S && !picked && s.tile_owner(spot) === 0) { picked = true; ctx.send({ type: "spawn", tile: spot }); } }
      } else if (o && o.spawned && !o.alive) { api.stop("left"); return; }
      else if (!o || !ctx.alive_player() || s.phase !== PHASE_PLAYING) { setMark(null); return; }
      else {
        if (shown !== i) { shown = i; if (id === "grow") { taps = 0; ready = null; refillF = -1; line = ""; } else if (id === "attack") neighbour = 0; else if (id === "ratio") { ratioOk = 0; ratioHigh = false; } say(i, neighbour ? s.owner_name(neighbour) : ""); if (id === "grow") return; }
        if (id === "expand") { if (any) { advance(); return; } point = ui.advisorFrontier(); }
        else if (id === "grow") {
          if (any) { const early = ready !== true; taps++; if (early) refillF = -1; if (taps >= GROW_TAPS) { advance(); if (early && card.style.display !== "none") { text.textContent = st.early; flash = EARLY_S; } return; } }
          const cap = o.max_troops || 0, need = GROW_READY * cap, f = cap > 0 ? Math.max(need > 0 ? Math.min(1, o.troops / need) : 1, Math.max(refillF, 0)) : 1; refillF = f;
          const rdy = f >= 1; if (ready === null || rdy !== ready) { if (rdy && ready === false) { ctx.sfx("tick", -6); pop(0.97); } ready = rdy; }
          const ln = rdy ? (ctx.touch ? st.touch : st.desktop) : st.wait; if (ln !== line) { line = ln; text.textContent = ln; }
          setFill(f, rdy ? T.GREEN : T.AMBER);
          if (!rdy) { const r = centreOf(ui.bar.troopsEl && ui.bar.troopsEl()); if (r) { point = [r.x + r.w / 2, r.y + r.h / 2]; around = Math.max(r.w, r.h) / 2; } }
          else if (taps === 0 || idle > NUDGE_S) point = ui.advisorFrontier();
        } else if (id === "ratio") {
          const rr = ctx.ratio; if (rr >= RATIO_LOW && rr <= RATIO_HIGH) { ratioOk += dt; if (ratioOk >= RATIO_HOLD_S) { advance(); return; } } else ratioOk = 0;
          const high = rr > RATIO_HIGH; if (high !== ratioHigh) { ratioHigh = high; text.textContent = high ? RATIO_TOO_MUCH : ctx.touch ? st.touch : st.desktop; tint(high ? T.RED : T.AMBER); }
          const sl = ui.bar.slider; if (sl && sl.el.offsetParent !== null) { const r = sl.stop_rect(RATIO_GOAL); const s2 = ctx.ui_scale || 1; if (r) { point = [(r.x + r.w / 2) / s2, (r.y + r.h / 2) / s2]; around = Math.min(r.w, r.h) / 2 / s2; } }
        } else if (id === "attack") {
          if (onOwner) { advance(); return; }
          if (!neighbour || !s.get_owner(neighbour) || !s.get_owner(neighbour).alive) {
            neighbour = 0; const ns = s.neighbour_ids();
            if (ns.length) { neighbour = ns[0]; say(i, s.owner_name(ns[0])); }
            else if (stepT > CONTACT_WAIT_S) { advance(true); return; }
            else { text.textContent = "Keep growing until you meet a neighbour"; if (idle > NUDGE_S) point = ui.advisorFrontier(); }
          }
          if (neighbour) { const lt = ui.labelTile(neighbour); if (lt >= 0) point = ctx.tile_screen_pos(lt); }
        } else if (id === "city") {
          const cap = s.capital_of(ctx.me()), capT = cap ? cap.tile : -1;
          for (const x of s.structures() || []) if (x.o === ctx.me() && S_OF[x.k] === 0 && x.tile !== capT) { advance(); return; }
          const placing = ui.interact.aim_kind === "city"; card.style.display = placing ? "none" : "";
          const pr = ui.placeConfirm.panel_rect && ui.placeConfirm.panel_rect();
          if (placing && pr && pr.w) { const br = ui.placeConfirm.button_rects ? ui.placeConfirm.button_rects() : null; const okR = br && br.length ? br[0] : pr; point = [okR.x + okR.w / 2, okR.y + okR.h / 2]; around = Math.max(okR.w, okR.h) / 2; }
          else if (placing) { const lt = ui.labelTile(ctx.me()); if (lt >= 0) point = ctx.tile_screen_pos(lt); }
          else { const cb = ui.bar.button("city"); const r = centreOf(cb && cb.el && cb.el.offsetParent !== null ? cb.el : ui.bar.trayBtn); if (r) { point = [r.x + r.w / 2, r.y + r.h / 2]; around = Math.max(r.w, r.h) / 2; } }
        }
        if (stepT > (st.max_s || STEP_MAX_S)) { advance(true); return; }
      }
      setMark(point, around);
    },
  };
  return api;
}
