// Port of client/map/fx_layer.gd (upstream FxLayer.luau), the parts an online viewer plays:
//   * a nuke's shockwave grows to 1.5 x its look radius over 1.5 s behind a white flash (ease-out cubic), the "nuke"
//     fireball from the MapFx atlas and its debris (fire, smoke) for 6 s at seeded spots (the same on every client);
//     MIRV warheads share one debris budget; shells, air strikes and slugs land as a plain ring; the EMP is a cyan pulse;
//   * a SAM intercept: a small ring and the "sam" burst (rep.gd _new_sam_bursts, once per shot).
// Sprites are N full-size tiles wide with a minimum on-screen size; the atlas is drawn without smoothing.
import { R } from "./ui/rules.js";

const NUKE_SHOCK_S = 1.5, NUKE_SHOCK_K = 1.5, POP_S = 0.8, POP_RADIUS = 40, DEBRIS_S = 6, DEBRIS_FADE_IN = 0.1, DEBRIS_FADE_OUT = 0.8;
const BURST_MAX = 96, DEBRIS_MAX = 240, WARHEAD_DEBRIS = 28, WARHEAD_WINDOW_S = 10, NUKE_FLAT = [6, 7, 8], N_MIRV = 2, N_WARHEAD = 3, N_EMP = 9;
export const BURSTS = {
  building: { y: 146, w: 17, h: 15, frames: 10, frame_s: 0.07, world: 18, min_px: 32, loop: false },
  sam: { y: 108, w: 48, h: 38, frames: 9, frame_s: 0.08, world: 40, min_px: 60, loop: false },
  nuke: { y: 0, w: 60, h: 60, frames: 12, frame_s: 0.07, world: 60, min_px: 36, loop: false },
  fire: { y: 161, w: 7, h: 13, frames: 6, frame_s: 0.1, world: 7, min_px: 4, loop: true },
  smoke: { y: 174, w: 11, h: 12, frames: 4, frame_s: 0.12, world: 11, min_px: 6, loop: true },
  big_smoke: { y: 186, w: 24, h: 16, frames: 5, frame_s: 0.12, world: 24, min_px: 12, loop: true },
  smoke_fire: { y: 202, w: 24, h: 16, frames: 5, frame_s: 0.12, world: 24, min_px: 12, loop: true },
};
const NUKE_FX_RADIUS = { 0: 70, 1: 160, 3: 70, 4: 120, 5: 70 };
const DEBRIS_PLAN = [{ kind: "fire", factor: 1, density: 1 / 25 }, { kind: "smoke", factor: 1, density: 1 / 28 }, { kind: "big_smoke", factor: 0.9, density: 1 / 70 }, { kind: "smoke_fire", factor: 0.9, density: 1 / 70 }];

/** a repeatable random number in [0, 1) for a seed (fx_layer.gd seeded_random, mulberry32's step) */
export function seededRandom(seed) {
  const s = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s) >>> 0;
  t = ((t + Math.imul(t ^ (t >>> 7), 61 | t)) >>> 0 ^ t) >>> 0;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function debrisPlan(tile, radius, k) {
  const out = []; let idx = 0;
  for (const d of DEBRIS_PLAN) {
    const count = Math.max(0, Math.floor(radius * d.density)), r = radius * d.factor;
    for (let i = 0; i < count; i++) { const seed = tile * 997 + idx++, angle = seededRandom(seed) * Math.PI * 2, dist = seededRandom(seed + 0x10000) * (r / 2); out.push({ kind: d.kind, du: Math.floor(Math.cos(angle) * dist) / k, dv: Math.floor(Math.sin(angle) * dist) / k }); }
  }
  return out;
}

export function createFx(atlasUrl) {
  const tex = new Image(); tex.src = atlasUrl;
  let rings = [], bursts = [], debris = [], warheads = [];
  const sec = () => performance.now() / 1000;
  const add = (u, v, r0, r1, dur, col, flash) => rings.push({ u, v, r0, r1, t0: sec(), dur, col, flash });
  const api = {
    k: 1, W: 1, warheadsFlying: () => 0,
    reset() { rings = []; bursts = []; debris = []; warheads = []; },
    get counts() { return { rings: rings.length, bursts: bursts.length, debris: debris.length }; },
    burst(kind, u, v) { if (BURSTS[kind] && bursts.length < BURST_MAX) bursts.push({ u, v, t0: sec(), row: BURSTS[kind] }); },
    /** a nuke of kind landed on tile with blast radius (tiles) */
    nuke(kind, tile, radius) {
      if (kind === N_MIRV) return; const k = api.k, W = api.W, u = (tile % W) + 0.5, v = ((tile / W) | 0) + 0.5;
      let r = radius; const outer = (R.NUKE_OUTER_FULL[kind] || 0) / k; if (outer > 0) r = outer;
      if (kind === N_EMP) { add(u, v, 0, Math.max(r, 2.5), 1.4, [102, 230, 255], false); return; } // CUSTOM (owner 2026-12-07): a cyan pulse
      if (NUKE_FLAT.includes(kind)) { add(u, v, 0, Math.max(r, 2.5) * 1.15, kind === 6 ? 0.45 : 0.8, kind === 8 ? [191, 153, 255] : [255, 184, 89], false); return; }
      const look = NUKE_FX_RADIUS[kind];
      add(u, v, 0, (look != null ? look / k : r) * NUKE_SHOCK_K, NUKE_SHOCK_S, [255, 235, 191], kind !== N_WARHEAD);
      if (look == null || tile < 0) return;
      api.burst("nuke", u, v);
      if (kind === N_WARHEAD) { const now = sec(); warheads = warheads.filter((t) => now - t <= WARHEAD_WINDOW_S); warheads.push(now); if (seededRandom(tile * 31 + 7) >= WARHEAD_DEBRIS / Math.max(1, warheads.length + api.warheadsFlying())) return; }
      const now = sec(); for (const d of debrisPlan(tile, look, k)) { if (debris.length >= DEBRIS_MAX) break; debris.push({ u: u + d.du, v: v + d.dv, t0: now, row: BURSTS[d.kind], life: DEBRIS_S, fade_in: DEBRIS_FADE_IN, fade_out: DEBRIS_FADE_OUT }); }
    },
    /** the small ring of a ship or nuke shot down */
    pop(u, v, col = [255, 153, 64]) { add(u, v, 0, (POP_RADIUS / api.k) * 0.25, POP_S, col, false); },
    /** rep.gd _new_sam_bursts */
    sam(u, v) { api.pop(Math.floor(u) + 0.5, Math.floor(v) + 0.5, [255, 217, 128]); api.burst("sam", u, v); },
    draw(ctx, view, cw, ch) {
      if (!rings.length && !bursts.length && !debris.length) return;
      const now = sec(), ppt = view.zoom, k = api.k, sx = (u) => (u - view.cx) * ppt + cw / 2, sy = (v) => (v - view.cy) * ppt + ch / 2, dpr = view.dpr || 1;
      const on = (x, y, m) => x >= -m && y >= -m && x <= cw + m && y <= ch + m;
      ctx.save();
      rings = rings.filter((f) => {
        const t = (now - f.t0) / f.dur; if (t >= 1) return false;
        const e = 1 - Math.pow(1 - t, 3), r = (f.r0 + (f.r1 - f.r0) * e) * ppt, x = sx(f.u), y = sy(f.v); if (r < 0.5 || !on(x, y, r)) return true;
        const fill = f.flash ? Math.max(0, Math.min(1, 0.25 + t * 3)) : 0.8 + 0.2 * t, c = f.col.join(",");
        if (fill < 0.999) { ctx.fillStyle = `rgba(${c},${1 - fill})`; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
        ctx.strokeStyle = `rgba(${c},${1 - t})`; ctx.lineWidth = Math.max(1.5 * dpr, r * 0.04); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); return true;
      });
      ctx.imageSmoothingEnabled = false;
      const drawList = (list) => list.filter((b) => {
        const row = b.row, el = now - b.t0; let frame = Math.floor(el / row.frame_s), a = 1;
        if (b.life) { if (el >= b.life) return false; if (row.loop) frame %= row.frames; const t = el / b.life; if (t < b.fade_in) a = t / b.fade_in; else if (t > b.fade_out) a = (1 - t) / (1 - b.fade_out); }
        else if (frame >= row.frames) return false;
        frame = Math.min(frame, row.frames - 1);
        const x = sx(b.u), y = sy(b.v), w = Math.max(row.min_px * dpr, (row.world / k) * ppt), h = (w * row.h) / row.w;
        if (on(x, y, w) && tex.complete && tex.naturalWidth) { ctx.globalAlpha = Math.max(0, a); ctx.drawImage(tex, frame * row.w, row.y, row.w, row.h, x - w / 2, y - h / 2, w, h); }
        return true;
      });
      bursts = drawList(bursts); debris = drawList(debris); // (the debris over the fireball)
      ctx.restore();
    },
  };
  return api;
}
