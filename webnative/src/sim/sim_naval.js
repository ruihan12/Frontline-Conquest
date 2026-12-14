// sim/naval.gd (SimNaval): water bodies, boat tokens, hostility and the trade ports pass (Core/SimNaval.luau).
import { Link } from "./link.js";
import { RULE_FIELDS } from "./sim_attacks.js";
import * as RULES from "./rules.js";
const f32 = Math.fround, LNAVAL = "Core/SimNaval";
const F64 = (u8) => new Float64Array(u8.buffer, u8.byteOffset, u8.byteLength >> 3);

export class SimNaval {
  constructor(main, rules) {
    this.g = main; this.R = rules; this.body = new Int32Array(0); this.tokens = new Map(); this.path_budget = 0; this.coast_list = new Int32Array(0);
    this._hp_tick = -1; this._hp = new Map(); this.trade_cache = new Map(); this.trade_gen = 0; this._lgen_sent = -1; this.luau_calls = 0;
  }
  own_coast_tile(id) {
    const n = this.coast_list.length; if (n === 0) return -1;
    for (let k = 0; k < 400; k++) { const c = this.coast_list[this.g.rng.randi() % n]; if (this.g.owner_map[c] === id) return c; }
    return -1;
  }
  compute_bodies() {
    const g = this.g, W = g.W, om = g.owner_map, N = om.length, WT = -1, bd = new Int32Array(N), q = new Int32Array(N); let next = 1;
    for (let s = 0; s < N; s++) {
      if (om[s] !== WT || bd[s] !== 0) continue;
      let qn = 1; q[0] = s; bd[s] = next; let qi = 0;
      while (qi < qn) {
        const i = q[qi++], x = i % W; let j = i - W;
        if (j >= 0 && bd[j] === 0 && om[j] === WT) { bd[j] = next; q[qn++] = j; }
        j = i + W; if (j < N && bd[j] === 0 && om[j] === WT) { bd[j] = next; q[qn++] = j; }
        if (x > 0) { j = i - 1; if (bd[j] === 0 && om[j] === WT) { bd[j] = next; q[qn++] = j; } }
        if (x < W - 1) { j = i + 1; if (bd[j] === 0 && om[j] === WT) { bd[j] = next; q[qn++] = j; } }
      }
      next++;
    }
    this.body = bd; const cl = new Int32Array(N); let cn = 0;
    for (let i = 0; i < N; i++) {
      if (om[i] === WT) continue;
      if ((i >= 1 && om[i - 1] === WT) || (i + 1 < N && om[i + 1] === WT) || (i >= W && om[i - W] === WT) || (i + W < N && om[i + W] === WT)) cl[cn++] = i;
    }
    this.coast_list = cl.slice(0, cn);
  }
  coast_body(t) { const W = this.g.W, x = t % W; for (const j of [x > 0 ? t - 1 : -1, x < W - 1 ? t + 1 : -1, t - W, t + W]) if (j >= 0 && j < this.body.length && this.body[j] > 0) return this.body[j]; return 0; }
  water_next_to(t) { const W = this.g.W, x = t % W; for (const j of [x > 0 ? t - 1 : -1, x < W - 1 ? t + 1 : -1, t - W, t + W]) if (j >= 0 && j < this.body.length && this.body[j] > 0) return j; return -1; }
  tick() {
    const g = this.g, t = g.sim_atk.tick;
    if (g.sim_nav) g.sim_nav.begin_tick();
    if (t % 10 === 0) this.tokens.clear();
    const navOk = g.sim_nav && g.sim_nav.ready; this.path_budget = navOk ? 2 : (t % 4 === 0 ? 1 : 0);
    this._ports_tick(t);
  }
  take_token(id) { const left = this.tokens.has(id) ? this.tokens.get(id) : RULES.BOAT_SEARCHES_PER_S; if (left <= 0) return false; this.tokens.set(id, left - 1); return true; }
  boats_of(id) { let c = 0; for (const bt of this.g.boats) if (bt.a === id) c++; return c; }
  max_boats(id) { const g = this.g; if (id === g.PLAYER || (id > 0 && id < g.nations.length && g.nations[id].human && !g.nations[id].bot)) return RULES.MAX_BOATS_PLAYER; return RULES.MAX_BOATS_PER_OWNER; }
  landable(id, t) { const o = this.g.owner_map[t]; if (o < 0) return false; return o !== id && !(o > 0 && this.g.allied(id, o)); }
  alt_landing(id, t, wb) {
    const g = this.g, W = g.W, H = g.H, cx = t % W, cy = (t / W) | 0;
    for (let r = 1; r <= this.R.alt_landing_r(); r++) for (let dy = -r; dy <= r; dy++) { const y = cy + dy; if (y < 0 || y >= H) continue; for (let dx = -r; dx <= r; dx++) { const x = cx + dx; if (x < 0 || x >= W) continue; const c = y * W + x; if (g._coastal(c) && this.coast_body(c) === wb && this.landable(id, c)) return c; } }
    return -1;
  }
  hostile(a, b) {
    const g = this.g; if (g.is_embargoed(a, b)) return true;
    const t = g.sim_atk.tick;
    if (t !== this._hp_tick) { this._hp_tick = t; this._hp.clear(); const W = 1 << 16; for (const at of g.attacks) { if (at.dead) continue; this._hp.set(at.a * W + at.t, true); this._hp.set(at.t * W + at.a, true); } }
    return this._hp.has(a * 65536 + b);
  }
  _ports_tick(t) {
    const g = this.g, nav = g.sim_nav, lu = g.luau_link, slot = t % 10; let need = false;
    for (const p of g.structs) { if (p.k !== 1 || (p.bt ?? 0.0) > 0.0) continue; if (p.slot === undefined || ((p.slot | 0) === slot && (p.water | 0) >= 0 && g.nations[p.o].alive)) { need = true; break; } }
    if (!need) return;
    const ports = [], snap = [];
    for (const p of g.structs) {
      if (p.k !== 1) continue; const has = p.slot !== undefined, bt = p.bt ?? 0.0;
      snap.push(ports.length, p.tile, p.o, p.level ?? 1, bt, has ? 1.0 : 0.0);
      if (has) { snap.push(p.slot, p.rej, p.ptick, p.water, p.body, p.partners.length); for (const v of p.partners) snap.push(v); } else for (let k = 0; k < 6; k++) snap.push(0.0);
      ports.push(p);
    }
    if (!lu.flush(g)) return;
    const wc = g.sim_atk.world_call(); lu.call("Core/SimArsenal", wc[0], wc[1]);
    const fresh = new Map(), hp = [];
    if (this._hp_tick === t) { for (const k of this._hp.keys()) hp.push(k); }
    else { const Wk = 1 << 16; for (const at of g.attacks) { if (at.dead) continue; fresh.set(at.a * Wk + at.t, true); fresh.set(at.t * Wk + at.a, true); } for (const k of fresh.keys()) hp.push(k); }
    for (const k of g.trade_war_keys()) hp.push(k | 0);
    const bodyb = (this.trade_gen !== this._lgen_sent) ? this.body : new Int32Array(0);
    const hdr = new Float64Array([t, nav._lid, this.path_budget, g.traders.length, g.TS, g.W, this.trade_gen]);
    const rf = new Float64Array(RULE_FIELDS.length); RULE_FIELDS.forEach((k, i) => { rf[i] = Number(this.R[k]); });
    const rg = Link.rngArgs(g);
    const out = lu.call(LNAVAL, "ports_tick", [rg[0], rg[1], hdr, rf, new Float64Array(snap), bodyb, new Int32Array(hp)]);
    this._lgen_sent = this.trade_gen; this.luau_calls++; g.rng.setState(out.rhi, out.rlo); this.path_budget = out.pb | 0;
    if (out.hu && this._hp_tick !== t) { this._hp_tick = t; this._hp = fresh; }
    const pw = F64(out.pw); let k = 0;
    while (k < pw.length) {
      const p = ports[pw[k] | 0];
      if (pw[k + 1] !== 0.0) { p.slot = pw[k + 2] | 0; p.rej = pw[k + 3] | 0; p.partners = []; p.ptick = pw[k + 4] | 0; p.water = pw[k + 5] | 0; p.body = pw[k + 6] | 0; }
      else { p.slot = pw[k + 2] | 0; p.rej = pw[k + 3] | 0; p.ptick = pw[k + 4] | 0; p.water = pw[k + 5] | 0; p.body = pw[k + 6] | 0; }
      const np = pw[k + 7] | 0, parts = p.partners; let same = parts.length === np;
      if (same) for (let j = 0; j < np; j++) if ((parts[j] | 0) !== (pw[k + 8 + j] | 0)) { same = false; break; }
      if (!same) { const pa = []; for (let j = 0; j < np; j++) pa.push(pw[k + 8 + j] | 0); p.partners = pa; }
      k += 8 + np;
    }
    const nt = F64(out.nt); k = 0;
    while (k < nt.length) {
      const p = ports[nt[k] | 0], dst = ports[nt[k + 1] | 0], n = nt[k + 2] | 0, pts = [];
      for (let j = 0; j < n; j++) pts.push([f32(nt[k + 3 + 2 * j]), f32(nt[k + 4 + 2 * j])]); k += 3 + 2 * n;
      const cum = [0.0]; for (let m = 1; m < pts.length; m++) { const dx = f32(pts[m][0] - pts[m - 1][0]), dy = f32(pts[m][1] - pts[m - 1][1]); cum.push(f32(cum[m - 1] + f32(Math.sqrt(f32(f32(dx * dx) + f32(dy * dy)))))); }
      g.traders.push({ o: p.o, pts, cum, d: 0.0, dst, src: p, gold: Math.floor(this.R.trade_gold(f32(cum[cum.length - 1] / g.TS))) });
    }
  }
}
