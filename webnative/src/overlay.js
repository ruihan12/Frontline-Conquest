// Canvas2D layer over the territory canvas: structures (the game's own plate + glyph atlases, tinted by owner), nation names and troop counts.
// Everything is drawn from the viewer's data each frame; a few hundred sprites cost well under a millisecond.
import { rasterText, rasterPx as rasterPxOf } from "./raster.js";
const S_OF = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 10: 6, 14: 7, 15: 8, 17: 9 }; // game kind id -> plate/glyph column
const PLATE = 112, GLYPH = 64;
const ICON_SIZE = 30, DEVICE_RATIO = 2, DOTS_ZOOM = 1.2, DOT_SCALE = 0.3, SCALE_FACTOR_OUT = 3, GROW_ZOOM = 7;
const SHAPE_SCALE = [1.0, 1.0, 1.12, 1.1, 1.15, 1.3, 1.2, 1.35, 1.25, 1.1], ICON_FILL = [0.78, 0.74, 0.74, 0.74, 0.8, 0.76, 0.82, 0.8, 0.86, 0.8];
const BAR_W = 14, BAR_H = 3, BAR_OFFSET_Y = 6, BAR_BORDER = 1, BAR_MIN_PX = 10, BAR_COLORS = ["rgb(232,25,25)", "rgb(240,122,25)", "rgb(202,231,15)", "rgb(44,239,18)"];
const RELOAD_TICKS = [0, 0, 0, 0, 90, 90, 0, 300, 250, 0]; // SimRules.RELOAD_TICKS by plate column
/** StructureLayer.icon_scale: zoom = device px per full-size tile */
export function iconScale(zoom) { return zoom <= DOTS_ZOOM ? DOT_SCALE : zoom >= GROW_ZOOM ? zoom / GROW_ZOOM : Math.min(1, zoom / SCALE_FACTOR_OUT); }
/** StructureLayer.border_color: the HSL lightness less 0.125 */
export function borderColor([r, g, b]) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let l = (mx + mn) / 2, s = 0, h = 0;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  l = Math.max(0, l - 0.125); if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const hue = (t) => { if (t < 0) t += 1; else if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255];
}
/** StructureLayer.progress: construction, or missile readiness while reloading, or the launcher cooldown; -1 = none */
export function progressOf(st, tick) {
  const bt = st.bt || 0; if (bt > 0) return Math.max(0, Math.min(1, 1 - bt / Math.max(0.01, st.bmax || 2)));
  const col = S_OF[st.k], shots = st.shots || [], reload = col !== undefined ? RELOAD_TICKS[col] || 0 : 0;
  if (reload > 0 && shots.length) {
    const slots = Math.max(1, st.level || 1); let reloading = 0, done = 0;
    for (const t of shots) { const e = tick - t; if (e < reload) { reloading++; done += Math.max(0, e) / reload; } }
    if (reloading > 0) { const r = Math.max(0, Math.min(1, (slots - reloading) / slots + done / slots)); if (r < 1) return r; }
    return -1;
  }
  const cd = st.cd || 0; return cd > 0 ? Math.max(0, Math.min(1, 1 - cd / Math.max(0.1, st.cmax || 9))) : -1;
}
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(src)); i.src = src; });

export async function createOverlay(canvas, terr, assetBase) {
  const [plates, glyphs] = await Promise.all([loadImg(`${assetBase}/plates.png`), loadImg(`${assetBase}/glyphs.png`)]);
  const ctx = canvas.getContext("2d");
  const tint = new Map(); // "kind|color" -> offscreen canvas with the plate coloured

  // plates.png: row 0 the rim's shape, row 1 the fill's; each tinted (fill: the owner's colour at value x0.65; rim: the border
  // colour, the territory colour itself for the local player, at value x0.1; building: grey 198 / 127)
  function plateFor(col, rgb, building, mine) {
    const key = col + "|" + (building ? "c" : rgb.join(",") + (mine ? "m" : ""));
    let c = tint.get(key); if (c) return c;
    const fill = building ? [198, 198, 198] : rgb.map((x) => x * 0.65), rim = building ? [127, 127, 127] : (mine ? rgb : borderColor(rgb)).map((x) => x * 0.1);
    c = document.createElement("canvas"); c.width = c.height = PLATE; const g = c.getContext("2d");
    const layer = (row, tint) => { const t = document.createElement("canvas"); t.width = t.height = PLATE; const tg = t.getContext("2d");
      tg.drawImage(plates, col * PLATE, row * PLATE, PLATE, PLATE, 0, 0, PLATE, PLATE); tg.globalCompositeOperation = "multiply"; tg.fillStyle = `rgb(${tint[0] | 0},${tint[1] | 0},${tint[2] | 0})`; tg.fillRect(0, 0, PLATE, PLATE);
      tg.globalCompositeOperation = "destination-in"; tg.drawImage(plates, col * PLATE, row * PLATE, PLATE, PLATE, 0, 0, PLATE, PLATE); g.drawImage(t, 0, 0); };
    layer(0, rim); layer(1, fill);
    tint.set(key, c); return c;
  }

  const api = {
    glyphs,
    structs: [], names: [], colors: [], units: null,
    resize() { const r = terr.view.dpr; canvas.width = terr.gl.canvas.width; canvas.height = terr.gl.canvas.height; },
    draw(W, now) {
      const v = terr.view, cw = canvas.width, ch = canvas.height;
      if (cw !== terr.gl.canvas.width || ch !== terr.gl.canvas.height) api.resize();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const sx = (x) => (x - v.cx) * v.zoom + cw / 2, sy = (y) => (y - v.cy) * v.zoom + ch / 2; // map tile -> canvas px
      if (api.glow) api.glow.draw(ctx, v, cw, ch, terr.fall, terr.owner, api.glowTick ? api.glowTick() : 0, now); // fresh fallout glow (client/map/fallout_glow.gd)
      if (api.roads) api.roads.draw(ctx, v, cw, ch, terr.owner, api.colors, 1, now); // railroads under everything (game/planes_fx.gd)
      if (api.ranges) { const sel = api.units && api.units.selected ? api.units.lists.warships.find((s) => s.uid === api.units.selected && s.o === 1) : null;
        if (sel && sel.pos) api.ranges.set_unit_rings(sel.pos[0], sel.pos[1], 130, api.colors[1] || [255, 255, 255]); else api.ranges.clear_unit_rings();
        api.ranges.draw(ctx, v, cw, ch, api.structs, W, terr.h || Math.round(terr.owner.length / W), api.units ? api.units.tick : 0, now); } // range rings (client/map/range_layer.gd)
      // names first (under the plates)
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
      if (api.nameLayer && api.nameData && api.showNames !== false) api.nameLayer.draw(ctx, v, cw, ch, api.nameData(), now); // client/map/name_layer.gd
      if (api.units) api.units.draw(ctx, v, cw, ch, api.colors, now);
      // structures (client/map/structure_layer.gd): the kind's plate (rim + fill rows of plates.png), the white glyph, the
      // level above, a progress bar below (construction, or missiles reloading); sizes follow the zoom as StructureLayer
      {
        const dpr = v.dpr, k = api.k || 1, cssPpt = v.zoom / dpr, zoomD = (cssPpt / k) * DEVICE_RATIO, base = ICON_SIZE * iconScale(zoomD), dots = zoomD <= DOTS_ZOOM;
        const ppt = cssPpt / k, tick = api.units ? api.units.tick || 0 : 0, me = 1;
        for (const st of api.structs) {
          const col = S_OF[st.k]; if (col === undefined) continue;
          const size = base * SHAPE_SCALE[col] * dpr, x0 = sx(st.tile % W + .5), y0 = sy(((st.tile / W) | 0) + .5);
          if (x0 < -size || y0 < -size || x0 > cw + size || y0 > ch + size) continue;
          const px = Math.round(size), x = Math.round(x0), y = Math.round(y0), building = (st.bt || 0) > 0;
          const rgb = api.colors[st.o] || [200, 200, 200];
          ctx.drawImage(plateFor(col, rgb, building, st.o === me), x - px / 2, y - px / 2, px, px);
          if (!dots) {
            const gs = (px * ICON_FILL[col]) / SHAPE_SCALE[col]; ctx.drawImage(glyphs, col * GLYPH, 0, GLYPH, GLYPH, x - gs / 2, y - gs / 2, gs, gs);
            const lv = st.level || 1;
            if (lv >= 2) { // a label 0.6 plate sizes tall, its bottom 0.1 plate sizes below the plate's top (raster_px sizes, scaled)
              const lpx = Math.max(6 * dpr, Math.floor(px * 0.6 * 0.8)); ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round";
              rasterText(ctx, String(Math.min(lv, 999)), x, y - px / 2 + px * 0.1 - lpx * 0.24, lpx, 700, 3 * (lpx / rasterPxOf(lpx)), "#000", "#fff");
            }
          }
          const pr = progressOf(st, tick), w = BAR_W * ppt * dpr;
          if (pr >= 0 && w >= BAR_MIN_PX * dpr) {
            const h = Math.max(3 * dpr, Math.round(BAR_H * ppt * dpr)), bw = Math.max(dpr, Math.round(BAR_BORDER * ppt * dpr)), wr = Math.round(w);
            const bx = Math.round(x0 - wr / 2), by = Math.round(y0 + BAR_OFFSET_Y * ppt * dpr), inner = Math.max(0, wr - 2 * bw);
            ctx.fillStyle = "#000"; ctx.fillRect(bx, by, wr, h);
            ctx.fillStyle = BAR_COLORS[pr < 0.25 ? 0 : pr < 0.5 ? 1 : pr < 0.75 ? 2 : 3]; ctx.fillRect(bx + bw, by + bw, Math.round(pr * inner), Math.max(1, h - 2 * bw));
          }
        }
      }
      if (api.fx) api.fx.draw(ctx, v, cw, ch); // map effects (client/map/fx_layer.gd)
      if (api.fronts && api.frontData) api.fronts.draw(ctx, v, cw, ch, api.frontData(), now); // troop counts on the fronts (client/map/front_layer.gd)
    },
  };
  return api;
}
