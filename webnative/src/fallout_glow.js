// Port of client/map/fallout_glow.gd (upstream FalloutGlow.luau): the green glow of fresh fallout.
// A tile that turns to fallout in play is at heat 1, draining over 25.5 s (heat = (60 - age - 34.5) / 25.5). One tile in
// every 8 x 8 block (its centre) carries the block: two value noises ("broil") mixed cold to hot, a slower meta noise,
// faded in by the heat, plus a flickering dot on some blocks; a 5-tap blur across and down; one image of the blocks
// stretched over the map with linear filtering, times COVERAGE. Recomputed 20 times a second (noise budget 1.5 ms).
const SCALE = 8, BROIL_SPEED_COLD = 0.0018, BROIL_SPEED_HOT = 0, NOISE_FREQ1 = 0.059, NOISE_FREQ2 = 0.171, CONTRAST_LO_COLD = 0.52, CONTRAST_LO_HOT = 0;
const CONTRAST_HI_COLD = 1, CONTRAST_HI_HOT = 0, META_FREQ = 0.02, INTENSITY_COLD = 0.15, INTENSITY_HOT = 1.8, META_INFLUENCE_COLD = 1, META_INFLUENCE_HOT = 0;
const OPACITY_FADE_END = 1, BLOOM = [0.054901960784313725, 0.8196078431372549, 0], COVERAGE = 1.1, HEAT_SECONDS = 25.5, HEAT_FLOOR = 34.5;
const PARTICLE_DARK = [0.05, 0.4, 0.05], PARTICLE_BRIGHT = [0.2, 1, 0.2], PARTICLE_THRESHOLD_UNOWNED = 0.85, PARTICLE_THRESHOLD_OWNED = 0.875;
const PARTICLE_FLICKER_SPEED = 0.2, PARTICLE_STRENGTH = 1, PARTICLE_FRESH_SCALE = 0.2, BLUR = [0.375, 0.25, 0.0625], UPDATE_MS = 50, DUTY = 8, NOISE_BUDGET_MS = 1.5, CUSHION = 2, WIN_MIN = 4;

const fract = (x) => x - Math.floor(x), lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { if (e1 <= e0) return x > e0 ? 1 : 0; const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const hash3 = (x, y, z) => fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
export function vnoise3(px, py, pz) {
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz); let fx = px - ix, fy = py - iy, fz = pz - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  return lerp(lerp(lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), fx), lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), fx), fy),
    lerp(lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), fx), lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), fx), fy), fz);
}
const hashes = (cx, cy) => { const tx = cx - 0.5, ty = cy - 0.5; return [fract(Math.sin(tx * 12.9898 + ty * 78.233) * 43758.5453), fract(Math.sin(tx * 63.7 + ty * 157.3) * 23421.631)]; };
function noiseOf(cx, cy, heat, rt) {
  const t = rt * lerp(BROIL_SPEED_COLD, BROIL_SPEED_HOT, heat);
  return [vnoise3(cx * NOISE_FREQ1, cy * NOISE_FREQ1, t) * 0.6 + vnoise3(cx * NOISE_FREQ2, cy * NOISE_FREQ2, t * 1.3) * 0.4, vnoise3(cx * META_FREQ, cy * META_FREQ, t * 0.5)];
}
/** premultiplied rgba of a block */
export function extract(heat, rt, nz, owned, h1, h2) {
  const broil = smooth(lerp(CONTRAST_LO_COLD, CONTRAST_LO_HOT, heat), lerp(CONTRAST_HI_COLD, CONTRAST_HI_HOT, heat), nz[0]);
  const intensity = lerp(INTENSITY_COLD, INTENSITY_HOT, heat) * lerp(1, nz[1], lerp(META_INFLUENCE_COLD, META_INFLUENCE_HOT, heat)), opacity = smooth(0, OPACITY_FADE_END, heat), s = broil * intensity * opacity;
  let r = BLOOM[0] * s, g = BLOOM[1] * s, b = BLOOM[2] * s, a = s;
  if (h2 > (owned ? PARTICLE_THRESHOLD_OWNED : PARTICLE_THRESHOLD_UNOWNED)) {
    const rate = PARTICLE_FLICKER_SPEED * (0.4 + h1 * 1.2); let f = Math.max(0, Math.sin(rt * rate + h1 * 12) * 0.8 + 0.2); f *= f; f *= lerp(PARTICLE_FRESH_SCALE, 1, 1 - heat); f *= opacity;
    const k = f * PARTICLE_STRENGTH, pr = lerp(PARTICLE_DARK[0], PARTICLE_BRIGHT[0], h1) * k, pg = lerp(PARTICLE_DARK[1], PARTICLE_BRIGHT[1], h1) * k, pb = lerp(PARTICLE_DARK[2], PARTICLE_BRIGHT[2], h1) * k;
    r += pr; g += pg; b += pb; a += Math.max(pr, pg, pb);
  }
  return [Math.min(r, 1), Math.min(g, 1), Math.min(b, 1), Math.min(a, 1)];
}
function blurLine(src, dst, start, stride, n) {
  const [w0, w1, w2] = BLUR;
  for (let i = 0; i < n; i++) {
    const o = (start + i * stride) * 4, a = (start + Math.max(0, i - 2) * stride) * 4, b = (start + Math.max(0, i - 1) * stride) * 4, c = (start + Math.min(n - 1, i + 1) * stride) * 4, d = (start + Math.min(n - 1, i + 2) * stride) * 4;
    for (let ch = 0; ch < 4; ch++) dst[o + ch] = src[o + ch] * w0 + (src[c + ch] + src[b + ch]) * w1 + (src[d + ch] + src[a + ch]) * w2;
  }
}

/** hooks: fall (Uint8Array, 1 = fallout), owner (Uint16Array), W, H */
export function createFalloutGlow(W, H) {
  const bw = Math.max(1, (W / SCALE) | 0), bh = Math.max(1, (H / SCALE) | 0), half = SCALE / 2;
  let hot = new Map(), noise = new Map(), hs = new Map(), rr = 0, next = 0, box = null, canvas = null;
  const api = {
    /** a tile turned to fallout during play (rep.gd apply_fallout with fresh): its block's centre tile makes the block hot */
    on_fallout(tile, now) { const x = tile % W, y = (tile / W) | 0; if (x % SCALE !== half || y % SCALE !== half) return; const b = ((y / SCALE) | 0) * bw + ((x / SCALE) | 0); hot.delete(b); hot.set(b, now); noise.delete(b); next = 0; },
    reset() { hot.clear(); noise.clear(); hs.clear(); box = null; },
    get hotCount() { return hot.size; },
    draw(ctx, v, cw, ch, fall, owner, rt, now) {
      if (!hot.size) { box = null; return; }
      if (now >= next) { const t0 = performance.now(); recompute(v, cw, ch, fall, owner, rt, now); next = now + Math.max(UPDATE_MS, (performance.now() - t0) * DUTY); }
      if (!box || !canvas) return;
      const s = SCALE, x0 = (box[0] * s - v.cx) * v.zoom + cw / 2, y0 = (box[1] * s - v.cy) * v.zoom + ch / 2;
      ctx.save(); ctx.imageSmoothingEnabled = true; ctx.drawImage(canvas, x0, y0, box[2] * s * v.zoom, box[3] * s * v.zoom); ctx.restore();
    },
  };
  function recompute(v, cw, ch, fall, owner, rt, now) {
    const live = [], heats = new Map(); let i0 = 1 << 30, j0 = 1 << 30, i1 = -1, j1 = -1;
    for (const [b, at] of hot) {
      const i = b % bw, j = (b / bw) | 0, tile = (j * SCALE + half) * W + i * SCALE + half;
      const heat = fall[tile] !== 1 ? 0 : Math.max(0, Math.min(1, (60 - (now - at) / 1000 - HEAT_FLOOR) / HEAT_SECONDS));
      if (heat <= 0) { hot.delete(b); noise.delete(b); continue; }
      live.push(b); heats.set(b, heat); i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
    }
    if (!live.length) { box = null; return; }
    const deadline = performance.now() + NOISE_BUDGET_MS, n = live.length, start = rr % n; let spent = false;
    for (let k = 0; k < n; k++) {
      const b = live[(start + k) % n], has = noise.has(b); if (has && spent) continue; if (has && performance.now() > deadline) { spent = true; continue; }
      noise.set(b, noiseOf((b % bw) * SCALE + half + 0.5, ((b / bw) | 0) * SCALE + half + 0.5, heats.get(b), rt)); rr = (start + k + 1) % n;
    }
    // the view's blocks with a cushion (fallout_glow.gd _view_blocks)
    const s = SCALE * v.zoom, ax = v.cx - cw / 2 / v.zoom, ay = v.cy - ch / 2 / v.zoom, bx = v.cx + cw / 2 / v.zoom, by = v.cy + ch / 2 / v.zoom;
    let wi0 = Math.floor(ax / SCALE) - CUSHION, wj0 = Math.floor(ay / SCALE) - CUSHION, wi1 = Math.floor(bx / SCALE) + CUSHION, wj1 = Math.floor(by / SCALE) + CUSHION; void s;
    const mi = Math.max(WIN_MIN, ((wi1 - wi0 + 1) / 4) | 0), mj = Math.max(WIN_MIN, ((wj1 - wj0 + 1) / 4) | 0); wi0 -= mi; wj0 -= mj; wi1 += mi; wj1 += mj;
    const ri0 = Math.max(0, i0 - 2, wi0), rj0 = Math.max(0, j0 - 2, wj0), ri1 = Math.min(bw - 1, i1 + 2, wi1), rj1 = Math.min(bh - 1, j1 + 2, wj1);
    if (ri1 < ri0 || rj1 < rj0) { box = null; return; }
    const ki0 = Math.max(0, ri0 - 2), kj0 = Math.max(0, rj0 - 2), ki1 = Math.min(bw - 1, ri1 + 2), kj1 = Math.min(bh - 1, rj1 + 2), kw = ki1 - ki0 + 1, kh = kj1 - kj0 + 1;
    const grid = new Float32Array(kw * kh * 4);
    for (const b of live) {
      const i = b % bw, j = (b / bw) | 0; if (i < ki0 || i > ki1 || j < kj0 || j > kj1) continue;
      const tile = (j * SCALE + half) * W + i * SCALE + half; let hh = hs.get(b); if (!hh) { hh = hashes(i * SCALE + half + 0.5, j * SCALE + half + 0.5); hs.set(b, hh); }
      const c = extract(heats.get(b), rt, noise.get(b), owner[tile] > 0, hh[0], hh[1]), o = ((j - kj0) * kw + (i - ki0)) * 4; grid[o] = c[0]; grid[o + 1] = c[1]; grid[o + 2] = c[2]; grid[o + 3] = c[3];
    }
    const tmp = new Float32Array(kw * kh * 4), bl = new Float32Array(kw * kh * 4);
    for (let y = 0; y < kh; y++) blurLine(grid, tmp, y * kw, 1, kw);
    for (let x = 0; x < kw; x++) blurLine(tmp, bl, x, kw, kh);
    const w = ri1 - ri0 + 1, h = rj1 - rj0 + 1;
    if (!canvas) canvas = document.createElement("canvas");
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const c2 = canvas.getContext("2d"); const img = c2.createImageData(w, h), out = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = ((y + rj0 - kj0) * kw + (x + ri0 - ki0)) * 4, a = Math.min(1, bl[o + 3] * COVERAGE);
      if (a > 0.002) { const p = (y * w + x) * 4; out[p] = Math.min(255, (Math.min(1, bl[o] * COVERAGE) / a) * 255 + 0.5); out[p + 1] = Math.min(255, (Math.min(1, bl[o + 1] * COVERAGE) / a) * 255 + 0.5); out[p + 2] = Math.min(255, (Math.min(1, bl[o + 2] * COVERAGE) / a) * 255 + 0.5); out[p + 3] = a * 255 + 0.5; }
    }
    c2.putImageData(img, 0, 0); box = [ri0, rj0, w, h];
  }
  return api;
}
