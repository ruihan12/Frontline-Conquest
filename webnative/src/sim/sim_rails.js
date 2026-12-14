// sim/rails.gd (SimRails), the Luau-driven path (Core/SimRails.luau): rail geometry, station links, trains and their gold.
import { Link } from "./link.js";
import { RULE_FIELDS } from "./sim_attacks.js";
const f32 = Math.fround;
const LMOD = "Core/SimRails", LSNAP = 8, TR_IN = 5, ID_MUL = 16777216;
const F64 = (u8) => new Float64Array(u8.buffer, u8.byteOffset, u8.byteLength >> 3);
const nb_ver = (rail_sv, allies_n, emb_n) => `${rail_sv}|${allies_n}|${emb_n}`;

export class SimRails {
  constructor(main) { this.g = main; this.luau_calls = 0; this.luau_reset(); }
  luau_reset() { this._ser = new Map(); this._seen = new Map(); this._cur_id = new Map(); this._ids_at = new Map(); this._by_id = new Map(); this._live = new Map(); this._tlist = []; this._tids = []; this._by_tid = new Map(); this._rc_n = 0; this._nb_n = 0; }
  lu_on() { return this.g.net_remote ? null : this.g.luau_link; }
  curve(a, b) { const r = this._lrun("curve", [a, b], []); return r ? this.g.rail_cache.get(`r${Math.min(a, b)}:${Math.max(a, b)}`) || [] : []; }
  neighbors(st) {
    if (st == null) return []; const ex = [], id = this._arg_id(st, ex), r = this._lrun("neighbors", [id, 0], ex);
    return Array.from(F64(r)).map((x) => this._by_id.get(x));
  }
  has_link(a, b) { if (a == null || b == null) return false; const ex = [], ia = this._arg_id(a, ex), ib = this._arg_id(b, ex); return !!this._lrun("link", [ia, ib], ex); }
  spawn(f) { if (f == null) return false; const ex = [], id = this._arg_id(f, ex); return !!this._lrun("spawn", [id, 0], ex); }
  tick() { this._lrun("tick", [0, 0], []); }
  _arg_id(st, ex) {
    const tile = st.tile; if (this._seen.get(tile) === st) return this._cur_id.get(tile);
    const ids = this._ids_at.get(tile); if (ids) for (const x of ids) if (this._by_id.get(x) === st) return x;
    const id = this._new_id(tile, st); ex.push(st); return id;
  }
  _new_id(tile, st) {
    const s = (this._ser.get(tile) || 0) + 1; this._ser.set(tile, s); const id = tile + s * ID_MUL; this._by_id.set(id, st);
    let a = this._ids_at.get(tile); if (!a) this._ids_at.set(tile, a = []); a.push(id); return id;
  }
  _put(f, j, id, st) { f[j] = id; f[j + 1] = st.k; f[j + 2] = st.tile; f[j + 3] = st.o; f[j + 4] = st.level !== undefined ? st.level : NaN; f[j + 5] = st.bt !== undefined ? st.bt : NaN; f[j + 6] = st.trucks !== undefined ? st.trucks : NaN; f[j + 7] = st.last_spawn !== undefined ? st.last_spawn : NaN; }
  _snapshot(f, gone, ex) {
    const structs = this.g.structs, live = new Map(); let j = 0;
    for (const st of structs) {
      const tile = st.tile; let id;
      if (this._seen.get(tile) === st) id = this._cur_id.get(tile);
      else {
        id = -1.0; const ids = this._ids_at.get(tile); if (ids) for (const x of ids) if (this._by_id.get(x) === st) { id = x; break; }
        if (id < 0.0) id = this._new_id(tile, st); this._seen.set(tile, st); this._cur_id.set(tile, id);
      }
      live.set(id, true); this._put(f, j, id, st); j += LSNAP;
    }
    const drop = []; for (const id of this._live.keys()) if (!live.has(id)) drop.push(id);
    for (const st of ex) drop.push(this._arg_id(st, []));
    gone.length = drop.length * LSNAP; j = 0; for (const id of drop) { this._put(gone, j, id, this._by_id.get(id)); j += LSNAP; }
    this._live = live;
  }
  _recon_trains() {
    const out = [], keep = [], ids = []; let j = 0; const n = this._tlist.length;
    for (const tr of this.g.trains) {
      let k = j; while (k < n && this._tlist[k] !== tr) k++;
      if (k < n) { out.push(this._tids[k], tr.leg, tr.t, tr.dur, tr.stops); keep.push(tr); ids.push(this._tids[k]); j = k + 1; }
    }
    this._tlist = keep; this._tids = ids; return new Float64Array(out);
  }
  _hostile_pairs() {
    const g = this.g, nv = g.sim_naval, q = [];
    if (nv._hp_tick === g.sim_atk.tick) { for (const k of nv._hp.keys()) q.push(k | 0); return new Int32Array(q); }
    const W = 1 << 16; for (const at of g.attacks) { if (at.dead) continue; q.push(at.a * W + at.t, at.t * W + at.a); } return new Int32Array(q);
  }
  _lrun(op, a, ex) {
    const g = this.g, lu = this.lu_on(); if (!lu.flush(g)) return null;
    const wc = g.sim_atk.world_call(); lu.call(LMOD, wc[0], wc[1]);
    const gone = [], fl = new Float64Array(g.structs.length * LSNAP); this._snapshot(fl, gone, ex);
    const trn = this._recon_trains();
    const hdr = new Float64Array([g.sim_atk.tick, g.elapsed, g.allies.size, g.embargoes.size, g._rail_bfs_left, g._rail_calc_left, g._rail_frame, g._rail_pending ? 1.0 : 0.0, g.PLAYER, g.rail_cache.size < this._rc_n ? 1.0 : 0.0, g._rail_nb_cache.size < this._nb_n ? 1.0 : 0.0, g._rail_sv]);
    const rf = new Float64Array(RULE_FIELDS.length); RULE_FIELDS.forEach((k, i) => { rf[i] = Number(g.sim_rules[k]); });
    const rg = Link.rngArgs(g), goneF = new Float64Array(gone);
    const out = lu.call(LMOD, "call", [op, rg[0], rg[1], hdr, rf, fl, goneF, trn, new Int32Array(0), this._hostile_pairs(), a[0], a[1]]);
    this.luau_calls++; this._apply_out(out); return out.ret;
  }
  _apply_out(out) {
    const g = this.g, W = g.W; g.rng.setState(out.rhi, out.rlo);
    g._rail_bfs_left = out.bfs_left | 0; g._rail_calc_left = out.calc_left | 0; g._rail_pending = !!out.pending;
    if (out.hq) g.sim_naval.hostile(0, 0);
    const rc = F64(out.rc); let q = 0;
    while (q < rc.length) {
      const key = `r${rc[q] | 0}:${rc[q + 1] | 0}`, n = rc[q + 2] | 0; q += 3;
      if (n === 0) { g.rail_cache.set(key, []); continue; }
      const pts = []; for (let m = 0; m < n; m++) { const t = rc[q + m] | 0; pts.push([f32((t % W) + 0.5), f32(((t / W) | 0) + 0.5)]); } q += n;
      const cum = [0.0]; for (let m = 1; m < pts.length; m++) { const dx = f32(pts[m][0] - pts[m - 1][0]), dy = f32(pts[m][1] - pts[m - 1][1]); cum.push(f32(cum[m - 1] + f32(Math.sqrt(f32(f32(dx * dx) + f32(dy * dy)))))); }
      g.rail_cache.set(key, [pts, cum, []]);
    }
    this._rc_n = g.rail_cache.size;
    const nb = F64(out.nb); q = 0;
    while (q < nb.length) {
      const tile = nb[q] | 0, n = nb[q + 2] | 0; q += 3; const l = []; for (let m = 0; m < n; m++) l.push(this._by_id.get(nb[q + m])); q += n;
      g._rail_nb_cache.set(tile, [nb_ver(g._rail_sv, g.allies.size, g.embargoes.size), g.elapsed, l]);
    }
    this._nb_n = g._rail_nb_cache.size;
    const sw = F64(out.sw);
    for (let k = 0; k < sw.length; k += 3) { const st = this._by_id.get(sw[k]); if (!Number.isNaN(sw[k + 1])) st.trucks = sw[k + 1] | 0; if (!Number.isNaN(sw[k + 2])) st.last_spawn = sw[k + 2] | 0; }
    const ntr = F64(out.ntr); q = 0;
    while (q < ntr.length) {
      const tid = ntr[q] | 0, n = ntr[q + 4] | 0, route = []; for (let m = 0; m < n; m++) route.push(this._by_id.get(ntr[q + 5 + m]));
      const a = [f32((route[0].tile % W) + 0.5), f32(((route[0].tile / W) | 0) + 0.5)], b = [f32((route[1].tile % W) + 0.5), f32(((route[1].tile / W) | 0) + 0.5)];
      this._by_tid.set(tid, { o: ntr[q + 1] | 0, fac: this._by_id.get(ntr[q + 2]), route, leg: 0, src: route[0], dst: route[1], from: a, to: b, t: 0.0, dur: 0.0, stops: 0, lvl: ntr[q + 3] | 0 });
      q += 5 + n;
    }
    const trs = F64(out.trs), trains = g.trains; trains.length = 0; this._tlist = []; this._tids = []; const alive = new Set();
    for (let k = 0; k < trs.length; k += TR_IN) {
      const tid = trs[k] | 0, tr = this._by_tid.get(tid), leg = trs[k + 1] | 0;
      if (leg !== tr.leg) { const route = tr.route; tr.leg = leg; tr.src = route[leg]; tr.dst = route[leg + 1]; tr.from = [f32((tr.src.tile % W) + 0.5), f32(((tr.src.tile / W) | 0) + 0.5)]; tr.to = [f32((tr.dst.tile % W) + 0.5), f32(((tr.dst.tile / W) | 0) + 0.5)]; }
      tr.t = trs[k + 2]; tr.dur = trs[k + 3]; tr.stops = trs[k + 4] | 0; trains.push(tr); this._tlist.push(tr); this._tids.push(tid); alive.add(tid);
    }
    for (const tid of [...this._by_tid.keys()]) if (!alive.has(tid)) this._by_tid.delete(tid);
    const pay = F64(out.pay);
    for (let k = 0; k < pay.length; k += 5) {
      const o = pay[k] | 0, so = pay[k + 1] | 0, p = pay[k + 3]; g.nations[o].gold += p; g.note_bonus(o, p);
      if (so >= 0) { g.nations[so].gold += p; g.note_bonus(so, p); }
    }
  }
}
