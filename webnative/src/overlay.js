// Canvas2D layer over the territory canvas: structures (the game's own plate + glyph atlases, tinted by owner), nation names and troop counts.
// Everything is drawn from the viewer's data each frame; a few hundred sprites cost well under a millisecond.
const S_OF = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 10: 6, 14: 7, 15: 8, 17: 9 }; // game kind id -> plate/glyph column
const PLATE = 112, GLYPH = 64;
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(src)); i.src = src; });

const FLAGS = new Map(); let flagBase = "";
function flagImg(code) { let im = FLAGS.get(code); if (!im) { im = new Image(); im.src = `${flagBase}/../flags/${encodeURIComponent(code)}.svg`; FLAGS.set(code, im); } return im; }
export async function createOverlay(canvas, terr, assetBase) {
  flagBase = assetBase;
  const [plates, glyphs] = await Promise.all([loadImg(`${assetBase}/plates.png`), loadImg(`${assetBase}/glyphs.png`)]);
  const ctx = canvas.getContext("2d");
  const tint = new Map(); // "kind|color" -> offscreen canvas with the plate coloured

  function plateFor(col, rgb, constructing) {
    const key = col + "|" + (constructing ? "c" : rgb.join(","));
    let c = tint.get(key); if (c) return c;
    c = document.createElement("canvas"); c.width = c.height = PLATE; const g = c.getContext("2d");
    g.drawImage(plates, col * PLATE, PLATE, PLATE, PLATE, 0, 0, PLATE, PLATE); // row 1 holds the shapes
    g.globalCompositeOperation = "multiply";
    const k = .65; g.fillStyle = constructing ? "rgb(198,198,198)" : `rgb(${(rgb[0] * k) | 0},${(rgb[1] * k) | 0},${(rgb[2] * k) | 0})`; g.fillRect(0, 0, PLATE, PLATE);
    g.globalCompositeOperation = "destination-in"; g.drawImage(plates, col * PLATE, PLATE, PLATE, PLATE, 0, 0, PLATE, PLATE);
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
      for (const n of (api.showNames === false || api.nameLayer ? [] : api.names)) {
        const px = n.tiles * v.zoom * v.zoom; // area on screen, canvas px^2
        const size = Math.min(34 * v.dpr, Math.sqrt(px) * .22);
        if (size < 9 * v.dpr) continue;
        const x = sx(n.x), y = sy(n.y); if (x < -80 || y < -40 || x > cw + 80 || y > ch + 40) continue;
        ctx.font = `700 ${size.toFixed(1)}px system-ui,sans-serif`; ctx.lineWidth = size * .16; ctx.strokeStyle = "rgba(0,0,0,.65)"; ctx.fillStyle = "#fff";
        ctx.strokeText(n.name, x, y); ctx.fillText(n.name, x, y);
        if (n.flag && n.flag.startsWith("flag_")) { const im = flagImg(n.flag.slice(5)); if (im.complete && im.naturalWidth) { const fh = size * .8, fw = fh * 1.5, tw = ctx.measureText(n.name).width; ctx.drawImage(im, x - tw / 2 - fw - size * .25, y - fh / 2, fw, fh); } }
        if (n.troops != null && size > 12 * v.dpr) { const t = Math.round(n.troops / 10); const s2 = size * .75; ctx.font = `600 ${s2.toFixed(1)}px system-ui,sans-serif`; ctx.lineWidth = s2 * .16; const txt = t >= 1e6 ? (t / 1e6).toFixed(1) + "M" : t >= 1e3 ? (t / 1e3).toFixed(1) + "K" : String(t); ctx.strokeText(txt, x, y + size * .85); ctx.fillText(txt, x, y + size * .85); }
      }
      if (api.units) api.units.draw(ctx, v, cw, ch, api.colors, now);
      // structures: a dot when zoomed out, the plate + glyph when close
      const px = v.zoom / v.dpr; // css px per tile
      for (const st of api.structs) {
        const tx = st.tile % W + .5, ty = ((st.tile / W) | 0) + .5, x = sx(tx), y = sy(ty);
        if (x < -40 || y < -40 || x > cw + 40 || y > ch + 40) continue;
        const rgb = api.colors[st.o] || [200, 200, 200], col = S_OF[st.k]; if (col === undefined) continue;
        const constructing = (st.bt || 0) > 0;
        const size = (px <= 1.2 ? 5 : Math.min(30, 4 + px * 4)) * v.dpr;
        if (px <= 1.2) { ctx.fillStyle = constructing ? "#c6c6c6" : `rgb(${rgb[0] * .65 | 0},${rgb[1] * .65 | 0},${rgb[2] * .65 | 0})`; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, size / 2, 0, 6.2832); ctx.fill(); ctx.stroke(); continue; }
        ctx.drawImage(plateFor(col, rgb, constructing), x - size / 2, y - size / 2, size, size);
        ctx.globalAlpha = constructing ? .5 : 1; ctx.drawImage(glyphs, col * GLYPH, 0, GLYPH, GLYPH, x - size * .3, y - size * .3, size * .6, size * .6); ctx.globalAlpha = 1;
        if (st.level >= 2 && size > 14) { ctx.font = `700 ${(size * .42).toFixed(1)}px system-ui`; ctx.lineWidth = size * .08; ctx.strokeStyle = "#000"; ctx.fillStyle = "#fff"; ctx.strokeText(st.level, x, y - size * .72); ctx.fillText(st.level, x, y - size * .72); }
        if (constructing && st.bmax > 0 && size > 12) { const p = 1 - st.bt / st.bmax, bw = size * 1.1, bx = x - bw / 2, by = y + size * .65; ctx.fillStyle = "#000"; ctx.fillRect(bx - 1, by - 1, bw + 2, size * .2 + 2); ctx.fillStyle = p < .25 ? "#e81919" : p < .5 ? "#f07a19" : p < .75 ? "#cae70f" : "#2cef12"; ctx.fillRect(bx, by, bw * p, size * .2); }
      }
      if (api.fx) api.fx.draw(ctx, v, cw, ch); // map effects (client/map/fx_layer.gd)
      if (api.fronts && api.frontData) api.fronts.draw(ctx, v, cw, ch, api.frontData(), now); // troop counts on the fronts (client/map/front_layer.gd)
    },
  };
  return api;
}
