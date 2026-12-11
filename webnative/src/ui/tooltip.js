// Port of client/ui/tooltip.gd (Tooltip.luau) + hold_ring.gd (HoldRing.luau).
// Tooltip: a small glass info card; follows the cursor (tile hover), anchored above an element (button hints) or pinned in a
// corner (tap-to-inspect on touch screens, closes itself after 6 s).
// Spec: {title, title_color, swatch, badge, badge_color, sub, rows: [[k, v, color]], body, hint, hint_color, hint_icon, footer}
import { T, css, h, label, icon, glass, swatch, button } from "./theme.js";

export const PLACE_FOLLOW = 0, PLACE_ANCHOR = 1, PLACE_PINNED = 2;
const PIN_SECONDS = 6;

export function createTooltip(ctx, parent) {
  const panel = glass(12, 10); Object.assign(panel.style, { left: "0px", top: "0px", opacity: 0, display: "none", zIndex: 50, transition: "opacity .12s", pointerEvents: "none" }); parent.append(panel);
  const box = h("div.col", { style: "gap:6px" }); panel.append(box);
  let place = PLACE_FOLLOW, anchor = null, key = "", shown = false, pinRect = null, pinAge = 0, pos = [0, 0], target = [0, 0], hideT = 0;
  const tip = { panel, closed: null };
  function badge(text, c) { return h("span", { style: `flex:0 0 auto;padding:1px 7px;border-radius:999px;background:${css(c, 0.16)};border:1px solid ${css(c, 0.5)};color:${css(c)};font-size:10px;font-weight:700;letter-spacing:1px`, text: String(text).toUpperCase() }); }
  function build(spec) {
    box.replaceChildren();
    const head = h("div.row", { style: "gap:8px" });
    if (spec.swatch != null) head.append(swatch(spec.swatch, 11, 3));
    const title = label(String(spec.title ?? ""), ctx.compact ? 14 : 15, 700, spec.title_color || T.TEXT); title.style.flex = "1 1 auto"; head.append(title);
    if (spec.badge) head.append(badge(spec.badge, spec.badge_color || T.TEXT_2));
    if (place === PLACE_PINNED) { const b = button("", "b-ghost", "close", 44, (e) => { e.stopPropagation(); tip.hide(); tip.closed && tip.closed(); }); Object.assign(b.style, { width: "44px", height: "44px", padding: "12px", background: css(T.FILL), border: `1px solid ${css(T.LINE)}`, borderRadius: "10px" }); head.append(b); }
    box.append(head);
    if (spec.sub) box.append(label(String(spec.sub), 12, 500, T.TEXT_2));
    if (spec.rows && spec.rows.length) {
      const grid = h("div.col", { style: "gap:3px" });
      for (const r of spec.rows) { const v = label(String(r[1]), 13, 600, r[2] || T.TEXT); v.classList.add("tab"); v.style.cssText += ";flex:1 1 auto;text-align:right"; grid.append(h("div.row", { style: "gap:18px" }, label(String(r[0]), 12, 500, T.TEXT_3), v)); }
      box.append(grid);
    }
    if (spec.body) { const b = label(String(spec.body), 12, 500, T.TEXT_2); b.style.cssText += ";white-space:normal;max-width:260px;min-width:220px"; box.append(b); }
    if (spec.hint) {
      const hc = spec.hint_color || T.AMBER; box.append(h("div.div-h"));
      const hl = label(String(spec.hint), 12, 600, hc); hl.style.cssText += ";white-space:normal;flex:1 1 auto;min-width:196px;max-width:250px";
      box.append(h("div.row", { style: "gap:6px" }, spec.hint_icon ? icon(String(spec.hint_icon), 14, hc) : "", hl));
    }
    if (spec.footer) box.append(label(String(spec.footer), 11, 500, T.TEXT_3));
    panel.style.minWidth = (place !== PLACE_ANCHOR ? 236 : 220) + "px";
  }
  function compute() {
    const vp = ctx.vp, ins = ctx.insets, m = 8, w = panel.offsetWidth, hh = panel.offsetHeight; let p = [0, 0];
    if (place === PLACE_FOLLOW) { const mp = ctx.mouse_pos(); p = [mp[0] + 20, mp[1] + 22]; if (p[0] + w > vp.x - m - ins.z) p[0] = mp[0] - 16 - w; if (p[1] + hh > vp.y - m - ins.w) p[1] = mp[1] - 14 - hh; }
    else if (place === PLACE_ANCHOR) { if (anchor) { const r = ctx.rect_of(anchor); let y = r.y - hh - 10; if (y < m) y = r.y + r.h + 10; p = [r.x + r.w / 2 - w / 2, y]; } }
    else if (pinRect) p = [pinRect.x + pinRect.w - w, pinRect.y + pinRect.h - hh];
    return [Math.min(Math.max(p[0], m + ins.x), Math.max(m, vp.x - w - m - ins.z)), Math.min(Math.max(p[1], m + ins.y), Math.max(m, vp.y - hh - m - ins.w))];
  }
  const setPos = (p) => { pos = p; panel.style.transform = `translate(${p[0]}px,${p[1]}px)`; };
  function show(spec, p, a) {
    const k = JSON.stringify(spec) + "#" + p, was = shown; place = p; anchor = a;
    panel.style.pointerEvents = p === PLACE_PINNED ? "auto" : "none";
    if (k !== key) { key = k; build(spec); }
    shown = true; clearTimeout(hideT); panel.style.display = ""; target = compute();
    if (!was) { setPos(target); requestAnimationFrame(() => (panel.style.opacity = 1)); } else panel.style.opacity = 1;
  }
  Object.assign(tip, {
    is_shown: () => shown, anchor_is: (el) => anchor === el,
    show_follow: (spec) => show(spec, PLACE_FOLLOW, null),
    show_anchor: (spec, el) => show(spec, PLACE_ANCHOR, el),
    show_pinned: (spec, rect) => { pinRect = rect; pinAge = 0; show(spec, PLACE_PINNED, null); },
    hide() { if (!shown) return; shown = false; key = ""; panel.style.opacity = 0; hideT = setTimeout(() => { if (!shown) panel.style.display = "none"; }, 110); },
    target_rect: () => ({ x: target[0], y: target[1], w: panel.offsetWidth, h: panel.offsetHeight }),
    update(dt) {
      if (!shown) return;
      if (place === PLACE_ANCHOR && (!anchor || !anchor.isConnected || !anchor.offsetParent)) return tip.hide();
      if (place === PLACE_PINNED) { pinAge += dt; if (pinAge > PIN_SECONDS) return tip.hide(); }
      target = compute(); const dx = target[0] - pos[0], dy = target[1] - pos[1];
      if (Math.hypot(dx, dy) < 0.25) { if (dx || dy) setPos(target); return; }
      if (place === PLACE_FOLLOW) { const f = 1 - Math.exp(-dt * 22); setPos([pos[0] + dx * f, pos[1] + dy * f]); } else setPos(target);
    },
  });
  return tip;
}

/** Touch: a ring that closes in around a finger held on the map until the long-press menu opens */
export function createHoldRing(parent) {
  const SHOW_FROM = 0.2, SIZE = 58;
  const el = h("div", { style: "position:absolute;left:0;top:0;border-radius:50%;pointer-events:none;display:none;border-style:solid;border-color:rgb(255,214,120)" }); parent.append(el);
  return {
    el,
    set_hold(pos, k) {
      if (!pos || k < SHOW_FROM || k >= 1) { el.style.display = "none"; return; }
      const q = (k - SHOW_FROM) / (1 - SHOW_FROM), e = 1 - (1 - q) * (1 - q), r = SIZE * (1.9 - 0.9 * e) * 0.5, bw = 2 + 2 * e;
      Object.assign(el.style, { display: "", width: r * 2 + "px", height: r * 2 + "px", transform: `translate(${pos[0] - r}px,${pos[1] - r}px)`, background: `rgba(255,214,120,${0.05 + 0.25 * e})`, borderWidth: bw + "px", borderColor: `rgba(255,214,120,${0.15 + 0.7 * e})`, boxSizing: "border-box" });
    },
  };
}
