// sim/nav.gd (SimNav): the region graph and its searches live in Core/SimNav.luau (built there from the water-body map);
// the pure helpers (to_points, seg_water, steer) are here.
import * as V from "./vec.js";
const LMOD = "Core/SimNav", f32 = Math.fround;
export class SimNav {
  constructor() { this.ready = false; this.W = 0; this.H = 0; this.N = 0; this.body = new Int32Array(0); this.budget_n = 12; this._spent = 0; this._lid = -1; this._lg = null; this.last_deferred = false; this.fails = 0; this.searches = 0; }
  luau_attach(main) { this._lg = main; }
  build(waterBody, w, h) {
    this.W = w; this.H = h; this.N = w * h; this.body = waterBody;
    const id = this._lg.luau_link.call(LMOD, "build", [waterBody, w, h]); this._lid = id | 0; this.ready = true;
    this._lg.luau_link.call(LMOD, "begin_tick", [this._lid, this.budget_n]);
  }
  begin_tick() { this._spent = 0; if (this.ready) this._lg.luau_link.call(LMOD, "begin_tick", [this._lid, this.budget_n]); }
  is_water(t) { return t >= 0 && t < this.N && this.body[t] > 0; }
  body_of(t) { return t >= 0 && t < this.N ? this.body[t] : 0; }
  water_next_to(t, wb = 0) {
    const { W, N, body } = this, x = t % W, hw = x > 0, he = x < W - 1, c = [];
    if (hw) c.push(t - 1); if (he) c.push(t + 1);
    if (t >= W) { c.push(t - W); if (hw) c.push(t - W - 1); if (he) c.push(t - W + 1); }
    if (t < N - W) { c.push(t + W); if (hw) c.push(t + W - 1); if (he) c.push(t + W + 1); }
    for (const k of c) { const b = body[k]; if (b > 0 && (wb <= 0 || b === wb)) return k; }
    return -1;
  }
  coast_body(t) { const w = this.water_next_to(t); return w >= 0 ? this.body[w] : 0; }
  find_route(src, dst, urgent = true) { const out = this._lg.luau_link.call(LMOD, "find_route", [this._lid, src, dst, urgent]); this.last_deferred = !!out.d; return new Int32Array(out.r.buffer, out.r.byteOffset, out.r.byteLength >> 2); }
  boat_route(owner_map, a, dest, max_tiles = 1 << 30) {
    const g = this._lg, lk = g.luau_link; let om = null;
    if (owner_map.length !== this.N || !lk.flush(g) || owner_map !== g.owner_map) om = new Int32Array(owner_map);
    const out = lk.call(LMOD, "boat_route", [this._lid, om, a, dest, max_tiles]); return new Int32Array(out.buffer, out.byteOffset, out.byteLength >> 2);
  }
  water_path_px(from, to, ts, urgent = true) {
    const out = this._lg.luau_link.call(LMOD, "water_path_px", [this._lid, from, to, ts, urgent]); this.last_deferred = !!out.d;
    const f = new Float32Array(out.p.buffer, out.p.byteOffset, out.p.byteLength >> 2), pts = []; for (let k = 0; k < f.length / 2; k++) pts.push([f[2 * k], f[2 * k + 1]]); return pts;
  }
  to_points(corners, end_tile, ts, rounds = 2) {
    const W = this.W; let pts = []; for (const t of corners) pts.push(V.tile(t, W)); if (end_tile >= 0) pts.push(V.tile(end_tile, W));
    let last = pts.length - (end_tile >= 0 ? 1 : 0);
    for (let it = 0; it < rounds; it++) {
      if (last < 3) break; const np = [pts[0]];
      for (let m = 1; m < last - 1; m++) { const a = pts[m - 1], p = pts[m], c = pts[m + 1], q1 = V.lerp(p, a, 0.25), q2 = V.lerp(p, c, 0.25); if (this.seg_water(q1, q2)) { np.push(q1); np.push(q2); } else np.push(p); }
      for (let m = last - 1; m < pts.length; m++) np.push(pts[m]);
      const nlast = np.length - (end_tile >= 0 ? 1 : 0); let ok = true;
      for (let m = 1; m < nlast; m++) if (!this.seg_water(np[m - 1], np[m])) { ok = false; break; }
      if (!ok) break; last = nlast; pts = np;
    }
    return pts.map((p) => V.mul(p, ts));
  }
  seg_water(p0, p1) {
    const { W, H, body } = this, n = Math.trunc(V.dist(p0, p1) * 4.0) + 1;
    for (let s = 0; s <= n; s++) {
      const p = V.lerp(p0, p1, s / n), x = Math.trunc(p[0]), y = Math.trunc(p[1]);
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      if (body[y * W + x] !== 0) continue;
      const ex = Math.abs(p[0] - Math.fround(Math.round(p[0]))) < 1e-4, ey = Math.abs(p[1] - Math.fround(Math.round(p[1]))) < 1e-4;
      if (!ex && !ey) return false;
      let ok = false; const xs = ex ? [x - 1, x] : [x], ys = ey ? [y - 1, y] : [y];
      for (const yy of ys) for (const xx of xs) if (xx >= 0 && yy >= 0 && xx < W && yy < H && body[yy * W + xx] !== 0) ok = true;
      if (!ok) return false;
    }
    return true;
  }
  steer(ws, step) {
    if (!this.ready) return false; const { W, H, body } = this; let pos = ws.pos, tgt = ws.tgt;
    const cl = (v, a, b) => (v < a ? a : v > b ? b : v);
    const pt = cl(Math.trunc(pos[1]), 0, H - 1) * W + cl(Math.trunc(pos[0]), 0, W - 1), b = body[pt]; if (b === 0) return false;
    let route = ws.nav_r || [], rt = ws.nav_t || [-1e9, -1e9]; const ri = ws.nav_i || 0;
    if (route.length === 0 || V.dist(rt, tgt) > 3.0 || (ri >= route.length && V.dist(pos, tgt) > 0.01)) {
      let tt = cl(Math.trunc(tgt[1]), 0, H - 1) * W + cl(Math.trunc(tgt[0]), 0, W - 1);
      if (body[tt] !== b) { const alt = this.water_next_to(tt, b); if (alt < 0) return false; tt = alt; tgt = V.tile(tt, W); ws.tgt = tgt; }
      const corners = this.find_route(pt, tt, false); if (corners.length === 0) return false;
      route = []; for (let m = 0; m < corners.length; m++) route.push(V.tile(corners[m], W)); route.push(tgt);
      ws.nav_r = route; ws.nav_t = tgt; ws.nav_i = 0;
    }
    let i = ws.nav_i || 0, left = step;
    while (left > 0.0 && i < route.length) {
      const wp = i === route.length - 1 ? tgt : route[i], d = V.dist(pos, wp);
      if (d <= left) { if (body[cl(Math.trunc(wp[1]), 0, H - 1) * W + cl(Math.trunc(wp[0]), 0, W - 1)] !== b) break; pos = wp; left = f32(left - d); i++; }
      else { const np = V.add(pos, V.mul(V.div(V.sub(wp, pos), d), left)); if (body[cl(Math.trunc(np[1]), 0, H - 1) * W + cl(Math.trunc(np[0]), 0, W - 1)] !== b) { delete ws.nav_r; break; } pos = np; left = 0.0; }
    }
    ws.pos = pos; ws.nav_i = i; return true;
  }
}
