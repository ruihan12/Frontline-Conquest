// UITheme.raster_px (client/ui/ui_theme.gd): the sizes map text is rasterised at. Every font size keeps its own glyph
// cache, so text that follows zoom or land is drawn at the nearest size here and scaled to its exact size with the
// canvas transform (an iPad 10 ran out of memory when map text used every size; repo rule, tests/test_font_cache.gd).
// Below 20 px the rounded size; above, the nearest entry by ratio, at most 100 (Roblox TextSize caps at 100).
export const RASTER_PX = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 29, 32, 35, 38, 42, 46, 51, 56, 62, 68, 75, 83, 91, 100];
export function rasterPx(px) {
  if (px < 19.5) return Math.max(1, Math.round(px));
  let best = RASTER_PX[0], bd = Infinity;
  for (const r of RASTER_PX) { const d = Math.abs(Math.log(px / r)); if (d < bd) { bd = d; best = r; } }
  return best;
}
/** draws text of `px` device px at device point (x, y) rasterised at rasterPx(px) and scaled; keeps the ctx's align,
 *  baseline, join and styles. stroke: device px of the stroke's full width (0 = none). Restores the identity transform. */
export function rasterText(ctx, text, x, y, px, weight, stroke, strokeStyle, fillStyle) {
  const fs = rasterPx(px), sk = px / fs;
  ctx.setTransform(sk, 0, 0, sk, 0, 0); ctx.font = `${weight} ${fs}px Rubik, system-ui, sans-serif`;
  if (stroke > 0) { ctx.lineWidth = stroke / sk; ctx.strokeStyle = strokeStyle; ctx.strokeText(text, x / sk, y / sk); }
  ctx.fillStyle = fillStyle; ctx.fillText(text, x / sk, y / sk);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
/** the width in device px text of `px` device px has when drawn by rasterText */
export function rasterWidth(ctx, text, px, weight) { const fs = rasterPx(px); ctx.font = `${weight} ${fs}px Rubik, system-ui, sans-serif`; return ctx.measureText(text).width * (px / fs); }
