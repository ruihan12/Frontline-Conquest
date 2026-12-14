// sim/attacks.gd (SimAttacks), the Luau-driven path: Core/SimAttacks.luau runs the attacks; g.attacks holds one mirror object per attack.
import { Link } from "./link.js";
const LMOD = "Core/SimAttacks", REC = 15;
export const RULE_FIELDS = ["k_lin", "k_area", "legacy_lin", "spawn_radius", "tribe_spawn_min_dist", "nation_spawn_delta", "max_tiles_per_tick", "defense_range", "struct_min_dist", "log_mid", "ts", "tile_norm", "growth_mult", "attack_speed_mult", "gold_mult", "ai_rate_mult", "pop_cap_mode", "pop_k"];

export class SimAttacks {
  constructor(main, rules) {
    this.g = main; this.R = rules; this.tick = 0; this.next_aid = 1; this.merges = [];
    if (!main.luau_link) main.luau_link = new Link(main);
    this.lu = main.luau_link; this.lu.call(LMOD, "reset", []);
    this._mir = new Map(); this.pass_open = false; this.world_full = false; this.world_lites = 0;
    this._wc_tr = new Float64Array(0); this._wc_gl = new Float64Array(0); this._wc_dead = [];
  }
  reset() { this.tick = 0; this.next_aid = 1; this.merges.length = 0; this.lu.call(LMOD, "reset", []); this._mir.clear(); }
  luau_reset() { if (!this._mir.size) return; for (const d of this._mir.values()) { const k = this.g.attacks.indexOf(d); if (k >= 0) this.g.attacks.splice(k, 1); } this._mir.clear(); }
  _nat(ids) { const out = new Float64Array(ids.length * 3); ids.forEach((id, i) => { const n = this.g.nations[id]; out[i * 3] = id; out[i * 3 + 1] = n.troops; out[i * 3 + 2] = n.alive ? 1 : 0; }); return out; }
  /** what a whole attack pass reads (SimState.nat_all arguments) */
  _world() {
    const g = this.g, nats = g.nations, nn = nats.length;
    if (this._wc_nats !== nats || this._wc_dead.length > nn) { this._wc_nats = nats; this._wc_tr = new Float64Array(nn); this._wc_gl = new Float64Array(nn); this._wc_dead = new Array(nn).fill(null); }
    if (this._wc_dead.length < nn) { const tr = new Float64Array(nn); tr.set(this._wc_tr); const gl = new Float64Array(nn); gl.set(this._wc_gl); this._wc_tr = tr; this._wc_gl = gl; while (this._wc_dead.length < nn) this._wc_dead.push(null); }
    const tr = this._wc_tr, gl = this._wc_gl, dd = this._wc_dead, al = new Uint8Array(nn), full = this.world_full;
    for (let id = 1; id < nn; id++) {
      const d = nats[id];
      if (d.alive) { tr[id] = d.troops; gl[id] = d.gold; al[id] = 1; if (dd[id] !== null) dd[id] = null; }
      else if (full || dd[id] !== d) { tr[id] = d.troops; gl[id] = d.gold; dd[id] = d; }
    }
    const kc = g.kindCache(nn);
    const tm = new Int32Array(g.team_mode ? nn : 0), lf = new Uint8Array(g.team_mode ? nn : 0);
    if (g.team_mode) for (let id = 1; id < nn; id++) { const d = nats[id]; tm[id] = d.team | 0; lf[id] = d.left ? 1 : 0; }
    const trt = []; for (const [id, v] of g.traitor) trt.push(id | 0, v | 0);
    const defs = [];
    for (const [o, arr] of g.def_posts) {
      defs.push(o | 0, arr.length, ...arr); const lvs = g.def_lv.get(o);
      if (lvs && lvs.length === arr.length) defs.push(...lvs); else for (let k = 0; k < arr.length; k++) defs.push(1);
    }
    return [nn, tr.slice(), gl.slice(), al, kc, !!g.team_mode, tm, lf, new Int32Array([...g.allies.keys()]), new Int32Array(trt), new Int32Array(defs), g.fallout_count | 0, g.land_total | 0];
  }
  _world_lite() {
    const g = this.g, nats = g.nations, nn = nats.length, al = new Uint8Array(nn);
    for (let id = 1; id < nn; id++) if (nats[id].alive) al[id] = 1;
    const kc = g.kindCache(nn), tm = new Int32Array(g.team_mode ? nn : 0), lf = new Uint8Array(g.team_mode ? nn : 0);
    if (g.team_mode) for (let id = 1; id < nn; id++) { const d = nats[id]; tm[id] = d.team | 0; lf[id] = d.left ? 1 : 0; }
    return [nn, al, kc, !!g.team_mode, tm, lf, new Int32Array([...g.allies.keys()])];
  }
  world_call() { if (this.world_full) return ["world", this._world()]; this.world_lites++; return ["world_lite", this._world_lite()]; }
  _mirror(out) {
    if (!out) return;
    const recs = new Float64Array(out.atk.buffer, out.atk.byteOffset, out.atk.byteLength >> 3);
    for (let k = 0; k < recs.length; k += REC) {
      const aid = recs[k] | 0; let d = this._mir.get(aid); const troops = recs[k + 3]; const tgt = [Math.fround(recs[k + 12]), Math.fround(recs[k + 13])];
      if (!d) {
        d = { a: recs[k + 1] | 0, t: recs[k + 2] | 0, troops, front: new Map(), head: -1, chew: 0.0, aid, retreat_at: 0, frozen_from: 0, started: recs[k + 8] | 0, counter: recs[k + 9] !== 0, last: -1, sent: 0, shown: troops, vel: [0, 0], pend: 0.0, tgt, disp: tgt };
        this._mir.set(aid, d);
      }
      d.troops = troops; d.pend = recs[k + 4]; d.retreat_at = recs[k + 6] | 0; d.frozen_from = recs[k + 7] | 0; d.last = recs[k + 10] | 0; d.sent = recs[k + 11] | 0; d.tgt = tgt;
      if (recs[k + 5] !== 0.0) { d.dead = true; this._mir.delete(aid); }
    }
    if (out.order) {
      const ids = new Int32Array(out.order.buffer, out.order.byteOffset, out.order.byteLength >> 2); const a = this.g.attacks; a.length = 0;
      for (const aid of ids) a.push(this._mir.get(aid));
    }
  }
  _lcall(fn, args) { const out = this.lu.lcall(this.g, LMOD, fn, [...Link.rngArgs(this.g), ...args]); this._mirror(out); return out; }
  scale_owner(o, f) { this._lcall("scale_owner", [o, f]); }
  set_troops(a, v) { this._lcall("set_troops", [a.aid | 0, v]); }
  attack_between(at, tg) { for (const a of this.g.attacks) if (a.a === at && a.t === tg && !a.dead) return a; return null; }
  troops_in_attacks(id) { let s = 0.0; for (const a of this.g.attacks) if (a.a === id) s += a.troops + (a.pend || 0.0); return s; }
  count_attacks_by(id, playersOnly) { let c = 0; for (const a of this.g.attacks) if (a.a === id && (!playersOnly || a.t > 0)) c++; return c; }
  start(at, tg, troops, beachhead = -1) {
    const a = this._start(at, tg, troops, beachhead);
    if (a && tg > 0 && tg !== at) this.g.note_trade_war(at, tg);
    return a;
  }
  _start(at, tg, troops, beachhead = -1) {
    const out = this._lcall("start", [this._nat(tg <= 0 || tg === at ? [at] : [at, tg]), at, tg, troops, beachhead]);
    if (!out) return null; const aid = out.ret | 0; return aid >= 0 ? this._mir.get(aid) ?? null : null;
  }
  end_attack(a, giveBack, keep = 1.0) { if (a.dead) return; this._lcall("end_attack", [this._nat([a.a | 0]), a.aid | 0, giveBack, keep]); }
  retreat(a) { if (a.retreat_at > 0) return; this._lcall("retreat", [a.aid | 0]); }
  begin_tick() {
    this.tick += 1; this.pass_open = false; const g = this.g;
    if (!this.lu.flush(g)) return;
    const f = new Float64Array(RULE_FIELDS.length); RULE_FIELDS.forEach((k, i) => { f[i] = Number(this.R[k]); });
    this.lu.call(LMOD, "begin_tick", [this.tick, f, this.R.priority_f4, g.TS]); this.pass_open = true;
  }
  run_slice(deadline) {
    if (!this.pass_open) return true;
    const out = this._lcall("run_slice", [...this._world(), -1]);
    if (!out || out.ret) { this.pass_open = false; return true; }
    return false;
  }
  tick_all() { this.begin_tick(); this.run_slice(-1); }
}
