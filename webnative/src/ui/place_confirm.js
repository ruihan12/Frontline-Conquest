// Port of client/ui/place_confirm.gd (PlaceConfirm.luau): touch placement / launch confirmation: a caption and two big round
// buttons (cancel, build or launch) beside the ghost on the map, never over it; they follow the ghost every frame.
import { T, css, h, label, icon, glass, measure } from "./theme.js";

const BTN = 52, CLEAR = 34;
const inside = (a, r) => r.x >= a.x && r.y >= a.y && r.x + r.w <= a.x + a.w && r.y + r.h <= a.y + a.h;
const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function createPlaceConfirm(ctx, parent) {
  const panel = glass(8, 6); panel.style.display = "none"; panel.style.pointerEvents = "auto"; parent.append(panel);
  const caption = label("", 12, 700, T.TEXT); caption.classList.add("ell"); caption.style.textAlign = "center"; caption.style.display = "block";
  const round = (name, primary) => {
    const b = h("button", { style: `width:${BTN}px;height:${BTN}px;min-height:${BTN}px;padding:0;border-radius:50%;justify-content:center;background:${primary ? css(T.AMBER) : "rgba(20,26,41,.92)"};border:${primary ? "0" : "1px solid " + css(T.LINE_2)};border-bottom:${primary ? "3px solid " + css(T.AMBER_LO) : ""}` }, icon(name, 22, primary ? T.INK : T.TEXT));
    b.addEventListener("pointerdown", (e) => e.stopPropagation()); return b;
  };
  const no = round("close", false), ok = round("check", true);
  panel.append(h("div.col", { style: "gap:6px" }, caption, h("div.row", { style: "gap:8px;justify-content:center" }, no, ok)));
  let side = -1;
  const pc = {
    tile: -1, is_open: false, blockers: null, bar: null, confirmed: null, cancelled: null,
    show_for(t, text, danger, okOn = true) {
      pc.tile = t; caption.textContent = text; caption.style.width = Math.min(measure(text, 12, 700) + 4, 230) + "px";
      ok.disabled = !okOn; const col = danger ? T.RED : T.AMBER;
      ok.style.background = okOn ? css(col) : "rgba(255,255,255,.1)"; ok.style.borderBottomColor = css([col[0] * 0.7, col[1] * 0.7, col[2] * 0.7, 1]);
      const was = pc.is_open; pc.is_open = true; panel.style.display = ""; side = -1; follow(true);
      if (!was) panel.style.animation = "ui-pop .2s";
    },
    hide_confirm() { if (!pc.is_open) return; pc.is_open = false; pc.tile = -1; panel.style.display = "none"; },
    panel_rect: () => (pc.is_open ? ctx.rect_of(panel) : null),
    button_rects: () => (pc.is_open ? [ctx.rect_of(ok), ctx.rect_of(no)] : []),
    update() { if (pc.is_open) follow(false); },
  };
  no.addEventListener("click", (e) => { e.stopPropagation(); pc.cancelled && pc.cancelled(); });
  ok.addEventListener("click", (e) => { e.stopPropagation(); if (!ok.disabled) pc.confirmed && pc.confirmed(); });
  function follow(force) {
    const p = ctx.tile_screen_pos(pc.tile);
    if (!p || p[0] < 0) { panel.style.visibility = "hidden"; return; }
    panel.style.visibility = "";
    const sz = { w: panel.offsetWidth || 130, h: panel.offsetHeight || 80 }, area = ctx.clear_rect();
    if (pc.bar && pc.bar.visible) { const bottom = Math.min(area.y + area.h, pc.bar.top_edge() - 6); area.h = bottom - area.y; }
    const cands = [[p[0] + CLEAR, p[1] - sz.h / 2], [p[0] - CLEAR - sz.w, p[1] - sz.h / 2], [p[0] - sz.w / 2, p[1] - CLEAR - sz.h], [p[0] - sz.w / 2, p[1] + CLEAR]];
    const blocked = pc.blockers ? pc.blockers() : [];
    let order = [0, 1, 2, 3]; if (!force && side >= 0) order = [side, ...order.filter((i) => i !== side)];
    let best = -1, bp = null;
    for (const i of order) { const r = { x: cands[i][0], y: cands[i][1], w: sz.w, h: sz.h }; if (!inside(area, r)) continue; if (blocked.some((b) => b && hits(r, b))) continue; best = i; bp = cands[i]; break; }
    if (best < 0) {
      let x = Math.min(Math.max(cands[0][0], area.x), Math.max(area.x, area.x + area.w - sz.w)), y = Math.min(Math.max(cands[0][1], area.y), Math.max(area.y, area.y + area.h - sz.h));
      const g = CLEAR / 2; if (p[0] >= x - g && p[0] <= x + sz.w + g && p[1] >= y - g && p[1] <= y + sz.h + g) y = p[1] - CLEAR - sz.h >= area.y ? p[1] - CLEAR - sz.h : p[1] + CLEAR;
      bp = [x, y];
    }
    side = best; panel.style.left = Math.round(bp[0]) + "px"; panel.style.top = Math.round(bp[1]) + "px";
  }
  return pc;
}
