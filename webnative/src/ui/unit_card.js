// Port of client/ui/unit_card.gd (UnitCard): the selected warship's card (owner, HP bar, veterancy chevrons, state) above the
// command bar, placed where it does not cover the ship, plus the pulsing destination marker after a move order.
import { T, css, h, label, icon, glass, swatch, setAccent } from "./theme.js";
import { fillBar } from "./widgets.js";
import { closeButton } from "./target_card.js";

const STATE_TEXT = ["Patrolling", "Returning to port for repairs", "Repairing"];
const DEST_SECONDS = 2.5, WARSHIP_HP = 1000, MAX_VET = 3, VET_TRANSPORTS = 10, VET_TRADES = 25;

export function createUnitCard(ctx, parent, markerLayer) {
  const panel = glass(10, 4, undefined, {}); Object.assign(panel.style, { display: "none", minWidth: "240px" }); setAccent(panel, T.CYAN); parent.append(panel);
  panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  const v = h("div", { style: "display:flex;flex-direction:column;gap:5px;padding:4px 0" }); panel.append(v);
  const head = h("div.row", { style: "gap:7px" });
  const sw = swatch(T.TEXT, 9, 2); const owner = label("", 12, 600, T.TEXT_2); Object.assign(owner.style, { flex: "1", minWidth: "60px", overflow: "hidden", textOverflow: "ellipsis" });
  const x = closeButton(12, () => api.hide_card(true));
  head.append(icon("warship", 16, T.CYAN), label("Warship", 14, 700), sw, owner); if (x) head.append(x); v.append(head);
  const hpRow = h("div.row", { style: "gap:8px" }); const hp = fillBar(5, T.GREEN); hp.el.style.flex = "1"; hp.el.style.height = "8px"; hp.glow = false;
  const hpL = label("", 12, 700); Object.assign(hpL.style, { minWidth: "76px", textAlign: "right" }); hpRow.append(hp.el, hpL); v.append(hpRow);
  const vetRow = h("div.row", { style: "gap:6px" }); const chevs = []; const cb = h("div.row", { style: "gap:2px" });
  for (let i = 0; i < 3; i++) { const c = icon("chevron", 14, T.GOLD); c.style.transform = "scaleY(-1)"; chevs.push(c); cb.append(c); }
  const vetL = label("", 12, 600, T.TEXT_2); vetRow.append(cb, vetL); v.append(vetRow);
  const nextL = label("", 12, 500, T.TEXT_3), stateL = label("", 12, 600, T.TEXT_2), hint = label("", 12, 600, T.CYAN); v.append(nextL, stateL, hint);
  const marker = h("canvas", { style: "position:absolute;left:0;top:0;pointer-events:none;display:none" }); (markerLayer || parent).append(marker);
  let accum = 0, destTile = -1, destT = 0;
  const unit = () => { const ws = (ctx.state.raw.units && ctx.state.raw.units.warships) || []; return ws.find((w) => w.uid === api.uid) || null; };
  function refresh() {
    const u = unit(); if (!u) { api.hide_card(); return; }
    const o = ctx.state.get_owner(u.o); sw.style.background = css(o ? o.color : T.TEXT); owner.textContent = api.own ? "Yours" : ctx.state.owner_name(u.o); sw.style.display = api.own ? "none" : "";
    const maxHp = u.max_hp > 0 ? u.max_hp : WARSHIP_HP, cur = u.hp ?? maxHp, frac = Math.max(0, Math.min(1, cur / Math.max(maxHp, 1)));
    hp.fill_color = frac > 0.75 ? T.GREEN : frac > 0.35 ? T.GOLD : T.RED; hp.set_target(frac, true); hpL.textContent = `${Math.floor(cur + 0.5)} / ${Math.floor(maxHp + 0.5)}`;
    const vet = u.vet | 0; chevs.forEach((c, i) => (c.style.opacity = i < vet ? 1 : 0.22)); vetL.textContent = `Veterancy ${vet} of ${MAX_VET}`;
    nextL.style.display = vet < MAX_VET ? "" : "none";
    if (u.vet_p != null) nextL.textContent = `${Math.floor(Math.min(1, u.vet_p / (VET_TRANSPORTS * VET_TRADES)) * 100 + 0.5)}% to the next rank`; else nextL.textContent = `Next: sink a warship or ${VET_TRANSPORTS} boats`;
    const st = Math.max(0, Math.min(2, u.state | 0)); stateL.textContent = STATE_TEXT[st]; stateL.style.color = css(st === 1 ? T.ORANGE : st === 2 ? T.GREEN : T.TEXT_2);
    hint.style.display = api.own ? "" : "none"; hint.textContent = ctx.touch ? "Tap the sea to move it" : "Click the sea to move it";
    setAccent(panel, api.own ? T.CYAN : T.ORANGE);
  }
  function shipPos() { const u = unit(); if (!u || !u.pos) return null; const t = Math.floor(u.pos[1]) * ctx.state.W + Math.floor(u.pos[0]); const p = ctx.tile_screen_pos(t); return p && p[0] >= 0 ? p : null; }
  function place() {
    const vp = ctx.vp, w = panel.offsetWidth || 240, hh = panel.offsetHeight || 120; let bottom = vp.y - ctx.insets.w;
    if (api.bar && api.bar.visible) bottom = Math.min(bottom, api.bar.top_edge());
    const y = Math.max(bottom - hh - 10, 4 + ctx.insets.y), cands = [];
    if (!ctx.compact) cands.push([(vp.x - w) / 2, y]); cands.push([10 + ctx.insets.x, y], [vp.x - w - 10 - ctx.insets.z, y], [10 + ctx.insets.x, 4 + ctx.insets.y]);
    const sp = shipPos(); let p = cands[0];
    for (const c of cands) { if (!sp || !(sp[0] >= c[0] - 24 && sp[0] <= c[0] + w + 24 && sp[1] >= c[1] - 24 && sp[1] <= c[1] + hh + 24)) { p = c; break; } }
    panel.style.left = Math.round(p[0]) + "px"; panel.style.top = Math.round(p[1]) + "px";
  }
  function drawMarker() {
    const vp = ctx.vp; if (marker.width !== Math.ceil(vp.x) || marker.height !== Math.ceil(vp.y)) { marker.width = Math.ceil(vp.x); marker.height = Math.ceil(vp.y); }
    const g = marker.getContext("2d"); g.clearRect(0, 0, marker.width, marker.height); if (destTile < 0 || destT <= 0) return;
    const p = ctx.tile_screen_pos(destTile); if (!p || p[0] < 0) return;
    const a = Math.max(0, Math.min(1, destT / DEST_SECONDS)), k = 1 - (destT % 0.8) / 0.8, c = T.CYAN; g.lineWidth = 2;
    g.strokeStyle = css(c, a * (1 - k)); g.beginPath(); g.arc(p[0], p[1], 6 + 16 * k, 0, 6.2832); g.stroke();
    g.strokeStyle = css(c, a); g.beginPath(); g.arc(p[0], p[1], 9, 0, 6.2832); g.stroke(); g.fillStyle = css(c, a); g.beginPath(); g.arc(p[0], p[1], 3, 0, 6.2832); g.fill();
  }
  const api = {
    uid: 0, is_open: false, own: false, bar: null, closed: null,
    show_unit(uid) {
      const ws = (ctx.state.raw.units && ctx.state.raw.units.warships) || []; const u = ws.find((w) => w.uid === uid); if (!u) return;
      api.uid = uid; api.own = u.o === ctx.me() && ctx.me() !== 0; const was = api.is_open; api.is_open = true; panel.style.display = ""; refresh(); place();
      if (!was) panel.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "scale(1)" }], { duration: 220, easing: "cubic-bezier(.2,1.4,.4,1)" });
      ctx.sfx("click", -8);
    },
    hide_card(user = false) { if (!api.is_open) return; api.is_open = false; api.uid = 0; panel.style.display = "none"; if (user) ctx.sfx("close", -8); api.closed && api.closed(); },
    panel_rect() { return api.is_open ? ctx.rect_of(panel) : null; },
    mark_destination(tile) { destTile = tile; destT = DEST_SECONDS; marker.style.display = ""; },
    place,
    update(dt) {
      if (destT > 0) { destT -= dt; if (destT <= 0) { destTile = -1; marker.style.display = "none"; } drawMarker(); }
      if (!api.is_open) return; accum += dt; if (accum >= 0.25) { accum = 0; refresh(); place(); }
    },
  };
  return api;
}
