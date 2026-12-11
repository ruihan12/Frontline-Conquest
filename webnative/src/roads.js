// Port of client/map/road_layer.gd (upstream RoadLayer.luau): railroads on the 2D map, drawn on the overlay canvas.
// The data: S_LISTS {"rails": [Int32Array corner tiles]} (the "rails" cap in C_JOIN; net/mp_host.gd _send_rails).
// Fades in up to MIN_ZOOM (device px per tile); zoomed out a line one tile wide along the straight runs; from
// DETAIL_ZOOM the track art (assets/rw/rails: h, v, tl, tr, bl, br) per tile. Coloured by the land under each run or
// piece: grey unclaimed, light on the local player's land (dark over light territory), the owner's border colour
// elsewhere; recoloured every RECOLOR_S.
const MIN_ZOOM = 3, FADE_RANGE = 2, DETAIL_ZOOM = 6, THICKNESS = 1, RUN_MAX = 12, RECOLOR_S = 0.5, BORDER_DARKEN = 0.125, LIGHT_ABOVE = 0.8;
const H = 0, V = 1, TL = 2, TR = 3, BL = 4, BR = 5, KIND_ART = ["h", "v", "tl", "tr", "bl", "br"], ART_CELL = 24;
const UNOWNED = [191, 191, 191], LIGHT = [230, 230, 230], DARK = [0, 0, 0];

/** StructureLayer.border_color: the colour's lightness lowered by BORDER_DARKEN (rgb 0..255 in and out) */
export function borderColor(rgb) {
  const [r, g, b] = rgb.map((v) => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b); let l = (mx + mn) / 2, s = 0, hh = 0;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh /= 6; }
  l = Math.max(0, l - BORDER_DARKEN); if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const hue = (t) => { if (t < 0) t += 1; else if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [hue(hh + 1 / 3) * 255, hue(hh) * 255, hue(hh - 1 / 3) * 255];
}
/** the tiles a rail curve (corner tiles) passes through, in order */
export function tilesOf(corners, w) {
  const out = []; for (let m = 0; m < corners.length; m++) {
    const cx = corners[m] % w, cy = Math.floor(corners[m] / w); if (m === 0) { out.push(corners[m]); continue; }
    let x = corners[m - 1] % w, y = Math.floor(corners[m - 1] / w); const sx = Math.sign(cx - x), sy = Math.sign(cy - y);
    while (x !== cx || y !== cy) { x += sx; y += sy; out.push(y * w + x); }
  }
  return out;
}
export function buildRuns(tiles, w, runMax = RUN_MAX) {
  const runs = [], n = tiles.length; if (!n) return runs;
  if (n === 1) { const t = tiles[0]; return [{ x0: t % w, y0: (t / w) | 0, x1: t % w, y1: (t / w) | 0, mid: t }]; }
  let i0 = 0;
  while (i0 < n - 1) {
    const a = tiles[i0], b = tiles[i0 + 1], dx = (b % w) - (a % w), dy = ((b / w) | 0) - ((a / w) | 0); let j = i0 + 1;
    while (j < n - 1 && j - i0 < runMax) { const c = tiles[j], d = tiles[j + 1]; if ((d % w) - (c % w) !== dx || ((d / w) | 0) - ((c / w) | 0) !== dy) break; j++; }
    const s = tiles[i0], e = tiles[j]; runs.push({ x0: s % w, y0: (s / w) | 0, x1: e % w, y1: (e / w) | 0, mid: tiles[(i0 + j) >> 1] }); i0 = j;
  }
  return runs;
}
const extremity = (t, n, w) => ((n % w) - (t % w) === 0 ? V : ((n / w) | 0) - ((t / w) | 0) === 0 ? H : V);
function direction(p, c, n, w) {
  const dx1 = (c % w) - (p % w), dy1 = ((c / w) | 0) - ((p / w) | 0), dx2 = (n % w) - (c % w), dy2 = ((n / w) | 0) - ((c / w) | 0);
  if (dx1 === dx2 && dy1 === dy2) return dx1 !== 0 ? H : V;
  if ((dx1 === 0 && dx2 !== 0) || (dx1 !== 0 && dx2 === 0)) {
    if (dx1 === 0 && dx2 === 1 && dy1 === -1) return BR; if (dx1 === 0 && dx2 === -1 && dy1 === -1) return BL;
    if (dx1 === 0 && dx2 === 1 && dy1 === 1) return TR; if (dx1 === 0 && dx2 === -1 && dy1 === 1) return TL;
    if (dx1 === 1 && dx2 === 0 && dy2 === -1) return TL; if (dx1 === -1 && dx2 === 0 && dy2 === -1) return TR;
    if (dx1 === 1 && dx2 === 0 && dy2 === 1) return BL; if (dx1 === -1 && dx2 === 0 && dy2 === 1) return BR;
  }
  return V;
}
export function railKinds(tiles, w) {
  const n = tiles.length, k = new Array(n).fill(V);
  if (n >= 2) { k[0] = extremity(tiles[0], tiles[1], w); for (let i = 1; i < n - 1; i++) k[i] = direction(tiles[i - 1], tiles[i], tiles[i + 1], w); k[n - 1] = extremity(tiles[n - 1], tiles[n - 2], w); }
  return k;
}
export function buildPieces(tiles, w, runMax = RUN_MAX) {
  const kinds = railKinds(tiles, w), pieces = []; let cur = null, lx = 0, ly = 0;
  tiles.forEach((t, i) => {
    const x = t % w, y = (t / w) | 0, k = kinds[i];
    if (cur && cur.kind === k && cur.n < runMax && ((k === H && y === ly && Math.abs(x - lx) === 1) || (k === V && x === lx && Math.abs(y - ly) === 1))) { cur.x0 = Math.min(cur.x0, x); cur.x1 = Math.max(cur.x1, x); cur.y0 = Math.min(cur.y0, y); cur.y1 = Math.max(cur.y1, y); cur.n++; }
    else { cur = { x0: x, y0: y, x1: x, y1: y, kind: k, n: 1 }; pieces.push(cur); }
    lx = x; ly = y;
  });
  for (const pc of pieces) pc.mid = ((pc.y0 + pc.y1) >> 1) * w + ((pc.x0 + pc.x1) >> 1);
  return pieces;
}

/** artBase: the assets/rw folder; returns {set(list, w), draw(ctx, view, owner, colors, me, now)} */
export function createRoads(artBase) {
  const art = KIND_ART.map((n) => { const im = new Image(); im.src = `${artBase}/rails/${n}.png`; return im; });
  let roads = [], recolorAt = -1e9, w = 0;
  const tinted = new Map(); // "kind|r,g,b" -> canvas (the white art times the colour)
  function tintedArt(kind, rgb) {
    const key = kind + "|" + rgb.map((v) => v | 0).join(","); let c = tinted.get(key); if (c) return c;
    const im = art[kind]; if (!im.complete || !im.naturalWidth) return null;
    c = document.createElement("canvas"); c.width = c.height = ART_CELL * 4; const g = c.getContext("2d"); if (!g) return null;
    g.drawImage(im, 0, 0, ART_CELL * 4, ART_CELL * 4, 0, 0, ART_CELL * 4, ART_CELL * 4); g.globalCompositeOperation = "multiply"; g.fillStyle = `rgb(${rgb.map((v) => v | 0).join(",")})`; g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = "destination-in"; g.drawImage(im, 0, 0, ART_CELL * 4, ART_CELL * 4, 0, 0, ART_CELL * 4, ART_CELL * 4);
    if (tinted.size > 400) tinted.clear(); tinted.set(key, c); return c;
  }
  return {
    get count() { return roads.length; },
    set(list, mapW) {
      w = mapW; roads = (list || []).map((corners) => {
        const tiles = tilesOf(Array.from(corners), w); let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
        for (const t of tiles) { const x = t % w, y = (t / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        return { runs: buildRuns(tiles, w), pieces: buildPieces(tiles, w), bb: [x0 - 1, y0 - 1, x1 + 2, y1 + 2] };
      });
      recolorAt = -1e9;
    },
    /** v: the territory view {cx, cy, zoom (device px per tile)}; owner: Uint16Array; colors: [rgb] by owner id; me: the local owner */
    draw(ctx, v, cw, ch, owner, colors, me, now) {
      if (!roads.length) return;
      const ppt = v.zoom, zoom = ppt, a = Math.max(0, Math.min(1, (zoom - (MIN_ZOOM - FADE_RANGE)) / FADE_RANGE)); if (a <= 0.01) return;
      const recolor = now - recolorAt >= RECOLOR_S * 1000; if (recolor) recolorAt = now;
      const detail = zoom >= DETAIL_ZOOM; let thick = THICKNESS * ppt, lineA = a; if (thick < 1) { lineA = a * thick; thick = 1; }
      const mc = colors[me] || [128, 128, 128], meCol = (0.299 * mc[0] + 0.587 * mc[1] + 0.114 * mc[2]) / 255 > LIGHT_ABOVE ? DARK : LIGHT;
      const colour = (it) => { if (recolor || !it.col) { const o = owner[it.mid]; it.col = o <= 0 ? UNOWNED : o === me ? meCol : borderColor(colors[o] || UNOWNED); } return it.col; };
      const sx = (x) => (x - v.cx) * ppt + cw / 2, sy = (y) => (y - v.cy) * ppt + ch / 2;
      const vx0 = v.cx - cw / 2 / ppt, vy0 = v.cy - ch / 2 / ppt, vx1 = v.cx + cw / 2 / ppt, vy1 = v.cy + ch / 2 / ppt;
      ctx.save(); ctx.lineCap = "butt"; ctx.imageSmoothingEnabled = true;
      for (const r of roads) {
        if (r.bb[2] < vx0 || r.bb[0] > vx1 || r.bb[3] < vy0 || r.bb[1] > vy1) continue;
        if (detail) {
          ctx.globalAlpha = a;
          for (const pc of r.pieces) {
            const tlx = sx(pc.x0), tly = sy(pc.y0), tw = pc.x1 - pc.x0 + 1, th = pc.y1 - pc.y0 + 1;
            if (tlx > cw + ppt || tly > ch + ppt || tlx + tw * ppt < -ppt || tly + th * ppt < -ppt) continue;
            const img = tintedArt(pc.kind, colour(pc)); if (!img) continue;
            for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) ctx.drawImage(img, tlx + tx * ppt, tly + ty * ppt, ppt, ppt);
          }
          continue;
        }
        ctx.globalAlpha = lineA; ctx.lineWidth = thick;
        for (const run of r.runs) {
          const p0x = sx(run.x0 + 0.5), p0y = sy(run.y0 + 0.5), p1x = sx(run.x1 + 0.5), p1y = sy(run.y1 + 0.5), m = thick + 4;
          if (Math.max(p0x, p1x) < -m || Math.max(p0y, p1y) < -m || Math.min(p0x, p1x) > cw + m || Math.min(p0y, p1y) > ch + m) continue;
          let dx = p1x - p0x, dy = p1y - p0y; const len = Math.hypot(dx, dy); if (len > 0) { dx /= len; dy /= len; } else { dx = 1; dy = 0; }
          const c = colour(run); ctx.strokeStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
          ctx.beginPath(); ctx.moveTo(p0x - dx * thick * 0.5, p0y - dy * thick * 0.5); ctx.lineTo(p1x + dx * thick * 0.5, p1y + dy * thick * 0.5); ctx.stroke();
        }
      }
      ctx.restore();
    },
  };
}
