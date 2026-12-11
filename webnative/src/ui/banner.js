// Port of client/ui/banner.gd (Banner.luau): a full-width announcement ("WAR BEGINS", "VICTORY") on a soft dark band across
// the screen: the title scales in, holds and fades. placed: a band at top_y with `height` (else 36%..56% of the screen).
import { T, css, lerp, h, label } from "./theme.js";

export function showBanner(ctx, parent, title, sub, col, hold = 1.6, topY = -1, height = 0, small = false) {
  const placed = topY >= 0 && height > 0;
  const root = h("div", { style: "position:absolute;left:0;right:0;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;opacity:0;transition:opacity .35s;background:linear-gradient(to bottom,rgba(3,4,13,0),rgba(3,4,13,.62),rgba(3,4,13,0))" });
  if (placed) Object.assign(root.style, { top: topY + "px", height: height + "px" }); else Object.assign(root.style, { top: "36%", height: "20%" });
  const t = label(title, small ? 22 : ctx.compact ? 26 : 40, 900, lerp(col, [1, 1, 1, 1], 0.25), small ? 4 : ctx.compact ? 5 : 8);
  Object.assign(t.style, { textAlign: "center", textShadow: "0 3px 6px rgba(0,0,0,.5)", transform: "scale(1.12)", transition: "transform .9s cubic-bezier(.16,1,.3,1)" });
  root.append(t);
  if (sub && !small) { const s = label(sub, ctx.compact ? 12 : 15, 600, T.TEXT_2, 1); s.style.textAlign = "center"; root.append(s); }
  parent.append(root);
  requestAnimationFrame(() => requestAnimationFrame(() => { root.style.opacity = 1; t.style.transform = "scale(1)"; }));
  setTimeout(() => { root.style.transition = "opacity .6s"; root.style.opacity = 0; setTimeout(() => root.remove(), 650); }, (0.35 + hold) * 1000);
  return root;
}
void css;
