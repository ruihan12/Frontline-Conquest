// sim/sim_colors.gd (SimColors) in JS: OKLab distance, the human palette, nudge / pick. Godot Color and Vector3 hold float32 components.
import { f32 } from "./rng.js";
const MIN_DE = 0.12, NUDGE_BELOW = 0.08, TAU = Math.PI * 2;
const DLS = [0.0, 0.05, -0.05, 0.1, -0.1, 0.15, -0.15], DHS = [0.0, 0.26, -0.26, 0.52, -0.52, 0.79, -0.79, 1.05, -1.05];
let human = null;
const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const gamma = (v) => { v = Math.min(Math.max(v, 0), 1); return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
export const color = (r, g, b) => ({ r: f32(r), g: f32(g), b: f32(b) });
export function html(hex) { const s = hex.replace("#", ""); return color(parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255); }
export function toHtml(c) { const h = (v) => Math.round(v * 255).toString(16).padStart(2, "0"); return h(c.r) + h(c.g) + h(c.b); }
export function oklab(c) {
  const r = lin(c.r), g = lin(c.g), b = lin(c.b);
  const l = Math.pow(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 1 / 3), m = Math.pow(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 1 / 3), s = Math.pow(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b, 1 / 3);
  return [f32(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s), f32(1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s), f32(0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)];
}
export function toColor(lab) {
  const l_ = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2], m_ = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2], s_ = lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2];
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return color(gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s));
}
const dist3 = (a, b) => { const x = f32(a[0] - b[0]), y = f32(a[1] - b[1]), z = f32(a[2] - b[2]); return f32(Math.sqrt(f32(f32(f32(x * x) + f32(y * y)) + f32(z * z)))); };
const minDe = (lab, refs) => { let d = 10.0; for (const r of refs) d = Math.min(d, dist3(lab, r)); return d; };
export function humanPalette() {
  if (human) return human; human = [];
  for (let i = 0; i < 24; i++) {
    const h = (TAU * i) / 24.0;
    for (const l of [0.64, 0.70, 0.76]) for (const c of [0.11, 0.155]) {
      const deg = (h * 180) / Math.PI; if (deg > 75.0 && deg < 140.0 && l < 0.74) continue;
      const lab = [f32(l), f32(Math.cos(h) * c), f32(Math.sin(h) * c)]; const col = toColor(lab);
      if (dist3(oklab(col), lab) < 0.01) human.push(col);
    }
  }
  return human;
}
export function pick(cands, refs, rng) {
  let best = cands[0], bestD = -1.0; const good = [];
  for (const c of cands) { const d = minDe(oklab(c), refs); if (d >= MIN_DE) good.push(c); if (d > bestD + 1e-4) { bestD = d; best = c; } }
  if (rng && good.length) return good[rng.randi() % good.length];
  return best;
}
export function nudge(c, refs) { if (minDe(oklab(c), refs) >= NUDGE_BELOW) return c; return shift(c, refs); }
export function shift(c, refs) {
  const lab = oklab(c); const chroma = f32(Math.sqrt(f32(f32(lab[1] * lab[1]) + f32(lab[2] * lab[2])))); const hue = Math.atan2(lab[2], lab[1]);
  let best = c, bestCost = 1e9, bestD = minDe(lab, refs);
  for (const dl of DLS) for (const dh of DHS) {
    const h = hue + dh, lx = Math.min(Math.max(lab[0] + dl, 0.35), 0.92);
    const rgb = toColor([f32(lx), f32(Math.cos(h) * chroma), f32(Math.sin(h) * chroma)]); const d = minDe(oklab(rgb), refs);
    const cost = Math.abs(dl) * 2.0 + Math.abs(dh) * Math.max(chroma, 0.05);
    if (d >= MIN_DE && (bestD < MIN_DE || cost < bestCost)) { best = rgb; bestCost = cost; bestD = d; }
    else if (bestD < MIN_DE && d > bestD) { best = rgb; bestD = d; }
  }
  return best;
}

/** Color.from_hsv (h, s, v in 0..1) */
export function fromHsv(h, s, v) {
  h = f32(h); s = f32(s); v = f32(v); if (s === 0) return color(v, v, v);
  h = (h * 6.0) % 6.0; const i = Math.floor(h), f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  switch (i) { case 0: return color(v, t, p); case 1: return color(q, v, p); case 2: return color(p, v, t); case 3: return color(p, q, v); case 4: return color(t, p, v); default: return color(v, p, q); }
}
