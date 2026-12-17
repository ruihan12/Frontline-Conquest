// Port of client/ui/coach.gd (Coach: one tip card at a time with a dashed arrow to what it is about, priority queue,
// seen-once memory in the settings) and client/ui/ui_advisor.gd (UIAdvisor: the big-neighbour warning, which tips to offer
// when, the WAR BEGINS banner).
import { T, css, h, label, caption, icon, glass, setAccent, button, fmtTroops, setIcon } from "./theme.js";
import { closeButton } from "./target_card.js";
import { showBanner } from "./banner.js";
import { MSG } from "./event_feed.js";
import { PHASE_PLAYING, KIND_NATION } from "./ctx.js";

const FLOOR_TIP = "Keep 20% of your army at home, or neighbours walk right in. In your first 5 matches, attacks hold that much back.";
const TIPS = {
  floor: { icon: "troops", again: true, desktop: FLOOR_TIP, touch: FLOOR_TIP },
  expand: { icon: "attack", desktop: "Click neutral land next to you to expand. Space does the same under the cursor.", touch: "Tap neutral land next to you to expand." },
  ratio: { icon: "troops", desktop: "The Attack bar sets how many of your troops each click sends. Q / E change it.", touch: "Tap a % on the Attack bar to choose how many troops each tap sends." },
  city: { icon: "city", desktop: "Place a new City (1) on your land to raise your troop cap.", touch: "Open BUILD and place a new City to raise your troop cap." },
  contact: { icon: "alliance", desktop: "You now border %s. Click their land to attack, or right-click it to propose an alliance.", touch: "You now border %s. Tap their land to size them up, tap again to attack. Long-press for more." },
  boat: { icon: "boat", desktop: "You reached the sea. Click a distant coast to send a boat invasion.", touch: "You reached the sea. Tap a distant coast to send a boat invasion." },
  select: { icon: "target", desktop: "Target selected. Click it again, or press the big button, to send the order.", touch: "Target selected: check their troops, then tap it again or press the big button to attack." },
  tray: { icon: "city", desktop: "Hover a slot to see what it does.", touch: "Hold any slot to see what it does and why it may be locked." },
  attacked: { icon: "defense", desktop: "You are under attack! Track every front in the Attacks panel. Defense Posts (4) make borders much harder to take.", touch: "You are under attack! Track every front in the Attacks panel. Defense Posts make borders much harder to take." },
};
const PRIORITY = ["attacked", "floor", "select", "expand", "contact", "tray", "ratio", "city", "boat"];
const LIFETIME = 16, KEEPOUT_WEIGHT = 12, KEEPOUT_MARGIN = 6;
const overlap = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), hh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && hh > 0 ? w * hh : 0; };
const inside = (r, p) => p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h;
const grow = (r, g) => ({ x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g });

export function createCoach(ctx, parent) {
  const arrow = h("canvas", { style: "position:absolute;left:0;top:0;pointer-events:none" }); parent.append(arrow);
  const card = glass(14, 11, 10); setAccent(card, T.AMBER); card.style.borderColor = css(T.AMBER, 0.45); Object.assign(card.style, { display: "none", minWidth: "320px", maxWidth: "360px" }); parent.append(card);
  card.addEventListener("pointerdown", (e) => e.stopPropagation());
  const row = h("div.row", { style: "gap:12px;align-items:flex-start" }); card.append(row);
  const disc = h("div", { style: `flex:0 0 34px;width:34px;height:34px;border-radius:17px;display:flex;align-items:center;justify-content:center;background:${css(T.AMBER, 0.16)};border:1px solid ${css(T.AMBER, 0.5)}` });
  const ic = icon("info", 17, T.AMBER); disc.append(ic);
  const v = h("div", { style: "display:flex;flex-direction:column;gap:6px;flex:1;min-width:0" });
  const cap = caption("Tip", 10, T.AMBER), text = label("", 13, 500, T.TEXT); text.style.whiteSpace = "normal";
  const ok = button("Got it", "GhostButton", "", 30, () => api.dismiss()); Object.assign(ok.style, { alignSelf: "flex-end", fontSize: "12px", padding: "4px 12px" });
  v.append(cap, text, ok);
  const x = closeButton(12, () => api.dismiss()); x.style.display = "none";
  row.append(disc, v, x);
  let queue = [], target = null, age = 0, t = 0, point = null, pointHidden = false, pos = null, alpha = 0;
  const seenMap = () => { const d = ctx.setting("tips_seen", {}); return d && typeof d === "object" ? d : {}; };
  const seen = (id) => seenMap()[id] === true;
  const markSeen = (id) => ctx.set_setting("tips_seen", Object.assign({}, seenMap(), { [id]: true }));
  function next() {
    if (!queue.length || api.current) return;
    const q = queue.shift(), tip = TIPS[q.id]; if (!tip.again && seen(q.id)) return next();
    api.current = q.id; target = q.target; let txt = ctx.touch ? tip.touch : tip.desktop; if (txt.includes("%s")) txt = txt.replace("%s", q.arg);
    text.textContent = txt; setIcon(ic, tip.icon, T.AMBER); if (!tip.again) markSeen(q.id); age = 0;
    const c = ctx.compact; card.style.minWidth = c ? "0" : "320px"; text.style.fontSize = (c ? 12 : 13) + "px"; cap.style.display = c ? "none" : ""; ok.style.display = c ? "none" : ""; x.style.display = c ? "" : "none";
    disc.style.flexBasis = disc.style.width = disc.style.height = (c ? 26 : 34) + "px"; row.style.alignItems = c ? "center" : "flex-start";
    card.style.padding = c ? "2px 2px 2px 10px" : "11px 14px";
    card.style.display = ""; pos = null; alpha = 1; place();
    card.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "scale(1)" }], { duration: 350, easing: "cubic-bezier(.2,1.4,.4,1)" });
    ctx.sfx("open", -8);
  }
  function place() {
    const vp = ctx.vp, ins = ctx.insets, sz = { w: card.offsetWidth || 320, h: card.offsetHeight || 90 }, blocked = api.blockers ? api.blockers() : [], m = 12, topLim = 70 + ins.y;
    let botLim = vp.y - m - ins.w;
    for (const b of blocked) { const docked = b.y + b.h >= vp.y - ins.w - 40 && b.w >= vp.x * 0.25; if (docked && b.y - 8 - topLim >= sz.h) botLim = Math.min(botLim, b.y - 8); }
    const pt = point; let hidden = false;
    if (pt) { if (pt[1] > botLim + m || pt[0] < ins.x || pt[0] > vp.x - ins.z) hidden = true; else for (const b of blocked) if (inside(b, pt)) { hidden = true; break; } }
    pointHidden = hidden; const cands = [];
    if (pt && !hidden) { const gap = 70; cands.push([pt[0] - sz.w / 2, pt[1] - sz.h - gap], [pt[0] - sz.w - gap, pt[1] - sz.h / 2], [pt[0] - sz.w / 2, pt[1] + gap], [pt[0] + gap, pt[1] - sz.h / 2]); }
    else cands.push([(vp.x - sz.w) / 2, vp.y * 0.24]);
    const keep = api.keepout ? api.keepout() : []; let best = cands[0], bestCost = Infinity;
    cands.forEach((p, i) => {
      const xx = Math.max(m + ins.x, Math.min(p[0], Math.max(m + ins.x, vp.x - sz.w - m - ins.z))), yy = Math.max(topLim, Math.min(p[1], Math.max(topLim, botLim - sz.h)));
      const r = { x: xx, y: yy, w: sz.w, h: sz.h }; let cost = i * 400;
      for (const b of blocked) cost += overlap(r, b); for (const b of keep) cost += overlap(grow(r, KEEPOUT_MARGIN), b) * KEEPOUT_WEIGHT;
      if (pt && !hidden && inside(grow(r, 8), pt)) cost += 1e6;
      if (cost < bestCost) { bestCost = cost; best = [xx, yy]; }
    });
    pos = pos ? [pos[0] + (best[0] - pos[0]) * 0.25, pos[1] + (best[1] - pos[1]) * 0.25] : best;
    card.style.left = pos[0] + "px"; card.style.top = pos[1] + "px";
  }
  function drawArrow() {
    const vp = ctx.vp; if (arrow.width !== Math.ceil(vp.x) || arrow.height !== Math.ceil(vp.y)) { arrow.width = Math.ceil(vp.x); arrow.height = Math.ceil(vp.y); }
    const g = arrow.getContext("2d"); g.clearRect(0, 0, arrow.width, arrow.height);
    if (!api.current || !point || pointHidden || card.style.display === "none" || !pos) return;
    const a = alpha * api.eff_a; if (a <= 0.001) return;
    const r = { x: pos[0], y: pos[1], w: card.offsetWidth, h: card.offsetHeight }, to = point;
    const from = [Math.max(r.x + 18, Math.min(to[0], Math.max(r.x + 18, r.x + r.w - 18))), to[1] > r.y + r.h ? r.y + r.h : r.y];
    const dx = to[0] - from[0], dy = to[1] - from[1], dist = Math.hypot(dx, dy); if (dist < 24) return;
    const dir = [dx / dist, dy / dist], col = css(T.AMBER, 0.9 * a); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2; g.lineCap = "round";
    for (let d = 0; d < dist - 16; d += 8 * 1.8) { g.beginPath(); g.moveTo(from[0] + dir[0] * d, from[1] + dir[1] * d); const e = Math.min(d + 8, dist - 16); g.lineTo(from[0] + dir[0] * e, from[1] + dir[1] * e); g.stroke(); }
    const tb = [to[0] - dir[0] * 16, to[1] - dir[1] * 16], n = [-dir[1], dir[0]];
    g.beginPath(); g.moveTo(tb[0] + dir[0] * 10, tb[1] + dir[1] * 10); g.lineTo(tb[0] - dir[0] * 4 + n[0] * 7, tb[1] - dir[1] * 4 + n[1] * 7); g.lineTo(tb[0] - dir[0] * 4 - n[0] * 7, tb[1] - dir[1] * 4 - n[1] * 7); g.closePath(); g.fill();
    const k = (t % 1.2) / 1.2; g.strokeStyle = css(T.AMBER, (1 - k) * 0.9 * a); g.beginPath(); g.arc(to[0], to[1], 8 + 18 * k, 0, 6.2832); g.stroke();
    g.fillStyle = css(T.AMBER, a); g.beginPath(); g.arc(to[0], to[1], 4, 0, 6.2832); g.fill();
  }
  const api = {
    current: "", muted: false, blockers: null, keepout: null, eff_a: 1,
    set visible(on) { arrow.style.display = on ? "" : "none"; card.style.visibility = on ? "" : "hidden"; },
    seen,
    offer(id, tgt = null, arg = "") {
      if (api.muted || !TIPS[id] || id === api.current || ctx.setting("tutorial_off", false)) return;
      if (!TIPS[id].again && seen(id)) return; if (queue.some((q) => q.id === id)) return;
      queue.push({ id, target: tgt, arg }); queue.sort((a, b) => PRIORITY.indexOf(a.id) - PRIORITY.indexOf(b.id)); if (!api.current) next();
    },
    complete(id) { if (!seen(id)) markSeen(id); queue = queue.filter((q) => q.id !== id); if (api.current === id) api.dismiss(); },
    dismiss() {
      if (!api.current) return; api.current = ""; target = null;
      card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200 }).onfinish = () => { if (!api.current) { card.style.display = "none"; drawArrow(); next(); } };
    },
    reset() { ctx.set_setting("tips_seen", {}); queue = []; api.dismiss(); },
    clear() { queue = []; api.current = ""; card.style.display = "none"; drawArrow(); },
    card_rect() { return api.current && card.style.display !== "none" ? ctx.rect_of(card) : null; },
    apply_layout() { ok.style.minHeight = (ctx.touch ? 44 : 30) + "px"; if (api.current) place(); },
    update(dt) {
      if (!api.current) return; t += dt; age += dt;
      if (age > (ctx.compact ? LIFETIME * 0.65 : LIFETIME)) { api.dismiss(); return; }
      let p = null; if (target) { const v2 = target(); if (v2 && v2[0] >= 0) p = v2; } point = p; place(); drawArrow();
    },
  };
  return api;
}

/** UIAdvisor: hud = { feed, coach, bar, top, layers }, focusOwner(id) */
export function createAdvisor(ctx, hud) {
  const warned = new Map();
  const cooldown = (key, ms) => { const now = performance.now(); if (warned.has(key) && now - warned.get(key) < ms) return false; warned.set(key, now); return true; };
  const centre = (el) => { if (!el || !el.isConnected || el.offsetParent === null) return null; const r = ctx.rect_of(el); return [r.x + r.w / 2, r.y + r.h / 2]; };
  let fTile = -1, fAt = 0; // (the frontier tile is looked up at most once a second; the screen position follows pan and zoom every call)
  function frontierPoint() {
    const now = performance.now(); if (fTile >= 0 && now - fAt < 1000) { const p = ctx.tile_screen_pos(fTile); if (p && p[0] >= 0) return p; }
    const s = ctx.state, me = ctx.me(), own = s.raw.owner, m = s.map; if (!own || !m) return null; const W = m.W, total = own.length; let n = 0; fAt = now; fTile = -1;
    for (let t = 0; t < total && n < 400; t++) {
      if (own[t] !== me) continue; let border = false;
      for (const d of [1, -1, W, -W]) { const nb = t + d; if (nb < 0 || nb >= total) continue; if (own[nb] !== me) border = true; if (own[nb] === 0 && m.is_contestable(nb) && !s.has_fallout(nb)) { const p = ctx.tile_screen_pos(nb); if (p && p[0] >= 0) { fTile = nb; return p; } } }
      if (border) n++;
    }
    const lt = hud.labelTile ? hud.labelTile(me) : -1; if (lt >= 0) fTile = lt; return lt >= 0 ? ctx.tile_screen_pos(lt) : null;
  }
  return {
    frontier_point: frontierPoint,
    reset() { warned.clear(); },
    check_threats() {
      const s = ctx.state, o = ctx.my(); if (!o || !ctx.alive_player() || s.phase !== PHASE_PLAYING || o.troops <= 0) return;
      let worst = 0, worstT = 0;
      for (const id of s.neighbour_ids()) { const n = s.get_owner(id); if (!n || !n.alive || s.are_allies(o.id, id)) continue; if (n.troops >= 5 * o.troops && n.troops > worstT) { worst = id; worstT = n.troops; } }
      if (worst && cooldown("big:" + worst, 120000) && cooldown("big:any", 25000))
        hud.feed.toast(MSG.BAD, `${s.owner_name(worst)} (${fmtTroops(worstT)} troops) borders you with ${Math.floor(worstT / Math.max(o.troops, 1))}× your army. Fortify or find allies.`, "defense");
    },
    check_tips() {
      const s = ctx.state, o = ctx.my(); if (!o || !ctx.alive_player() || s.phase !== PHASE_PLAYING) return;
      const coach = hud.coach, secs = ctx.match_seconds();
      if (secs > 3.4) coach.offer("expand", frontierPoint);
      if (secs > 22) coach.offer("ratio", () => centre(hud.bar.slider.el));
      const cityCost = ctx.rules.cost("city");
      if (secs > 25 && cityCost > 0 && o.gold >= cityCost) coach.offer("city", () => { const cb = hud.bar.button("city"); return centre(cb && cb.el && cb.el.offsetParent !== null ? cb.el : hud.bar.trayBtn); });
      const ns = s.neighbour_ids();
      if (ns.length && secs > 8) { const first = ns[0]; coach.offer("contact", () => { const fo = s.get_owner(first); const lt = hud.labelTile ? hud.labelTile(first) : -1; return fo && fo.alive && lt >= 0 ? ctx.tile_screen_pos(lt) : null; }, s.owner_name(first)); }
      if (s.has_coast() && secs > 40) coach.offer("boat");
    },
    war_begins() {
      const me = ctx.me(); if (me && hud.focusOwner) hud.focusOwner(me);
      const vp = ctx.vp; let top = ctx.insets.y, bottom = vp.y - ctx.insets.w;
      if (hud.bar.visible) bottom = Math.min(bottom, hud.bar.top_edge()); if (hud.top.visible) top = Math.max(top, hud.top.bottom_edge());
      const capY = (top + bottom) / 2, gap = ctx.compact ? 30 : 60, above = capY - gap - top, below = bottom - (capY + gap);
      let hh = ctx.compact ? 70 : 96; const small = Math.max(above, below) < hh; if (small) hh = 38;
      const topY = Math.max(above >= below ? capY - gap - hh : capY + gap, top - 12);
      let nations = 0; for (const o of ctx.state.owners()) if (o.kind === KIND_NATION && o.alive) nations++;
      showBanner(ctx, hud.layers.float, "THE WAR BEGINS", `Expand, build and outlast ${nations} nations`, T.AMBER, 1.6, topY, hh, small);
    },
  };
}
