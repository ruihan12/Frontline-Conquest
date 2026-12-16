// sim/luau_link.gd + sim/luau_vm.gd in JS: the transpiled Luau sim modules (src/sim/gen) keep a copy of the tile layer; the match flushes its
// changes before every call and applies what the call did (owner changes through the match's own _set_owner, events, troops).
import { loadModules, Buf, LT } from "./luart.js";
import mods from "./gen/modules.js";
import { install as fastRng } from "./fast_rng.js";

const STATE = "Core/SimState";
export const EV_VIEWER_ATTACK = 1, EV_HOSTILE = 2, EV_CONQUEST = 3;
const MODULES = ["Core/SimState", "Core/SimAttacks", "Core/SimStructures", "Core/SimArsenal", "Core/SimRails"];

export function toLua(v) {
  if (v === null) return undefined;
  if (ArrayBuffer.isView(v)) return Buf.from(v);
  if (Array.isArray(v)) { const t = new LT(); v.forEach((x, i) => t.set(i + 1, toLua(x))); return t; }
  return v;
}
export function fromLua(v) {
  if (v instanceof Buf) return v.u8;
  if (v instanceof LT) {
    if (!v.h || v.h.size === 0) return v.a.map(fromLua);
    const o = {}; for (const [k, x] of v.pairs()) o[k] = fromLua(x); return o;
  }
  return v;
}

export class Link {
  constructor(g) {
    this.g = g; const { R, require } = loadModules(mods); this.R = R; this.req = require; this.on = true; this.epoch = -1; this.error = "";
    this.modsLoaded = {};
    fastRng(this.req("Core/GodotRng"), this.R);
    for (const m of MODULES) this.mod(m);
    this.applied_owner = 0; this.applied_fall = 0; this.applied_ev = 0;
  }
  mod(name) { return this.modsLoaded[name] || (this.modsLoaded[name] = this.req(name)); }
  /** vm.call_fn: the module function's first result; a table becomes an object */
  call(module, fn, args) {
    const f = this.mod(module).get(fn); if (typeof f !== "function") throw new Error(`no ${module}.${fn}`);
    return fromLua(f(...args.map(toLua)));
  }
  sync(g) { if (this.flush(g)) this.pull(g); }
  flush(g) {
    if (!this.on) return false;
    if (this.epoch !== g.sim_epoch || !g.luau_rec) { this._begin(g); return this.on; }
    if (!g.luau_dirty.length && !g.luau_fdirty.length) return true;
    this.call(STATE, "push", [new Int32Array(g.luau_dirty), new Int32Array(g.luau_fdirty), g.nations.length]);
    g.luau_dirty.length = 0; g.luau_fdirty.length = 0; return true;
  }
  pull(g) { if (!this.on) return; this.apply(g, this.call(STATE, "take", [])); }
  lcall(g, module, fn, args) {
    if (!this.flush(g)) return null;
    const out = this.call(module, fn, args); this.apply(g, out); return out;
  }
  apply(g, out) {
    const ops = new Int32Array(out.ops.buffer, out.ops.byteOffset, out.ops.byteLength >> 2), ev = new Float64Array(out.evs.buffer, out.evs.byteOffset, out.evs.byteLength >> 3);
    this.applied_owner = this.applied_fall = this.applied_ev = 0;
    if (ops.length) {
      g.luau_rec = false;
      for (let k = 0; k < ops.length; k += 2) {
        const i = ops[k], v = ops[k + 1];
        if (i >= 0) { g._set_owner(i, v); this.applied_owner++; }
        else if (i === -1) { this._event(g, ev, v * 5); this.applied_ev++; }
        else {
          const t = -2 - i; g.fallout[t] = v; if (g.net_rec) g.net_fdirty.push(t);
          if (v === 1) g.fallout_list.set(t, true); else g.fallout_list.delete(t);
          this.applied_fall++;
        }
      }
      g.luau_rec = true;
    }
    const tr = new Float64Array(out.troops.buffer, out.troops.byteOffset, out.troops.byteLength >> 3);
    for (let k = 0; k < tr.length; k += 2) g.nations[tr[k]].troops = tr[k + 1];
    if (out.rhi !== undefined) g.rng.setState(out.rhi, out.rlo);
  }
  _event(g, ev, k) {
    const kind = ev[k] | 0, a = ev[k + 1] | 0, b = ev[k + 2] | 0;
    switch (kind) {
      case EV_VIEWER_ATTACK: g._viewer_event({ type: "attack", actor: a, target: b }, [b]); break;
      case EV_HOSTILE: { const n = g.nations[a]; n.attacked_tick = ev[k + 3] | 0; const gk = "grudge_" + b; n[gk] = Math.max(n[gk] | 0, ev[k + 4] | 0); break; }
      case EV_CONQUEST: { const taken = ev[k + 3], nv = g.nations[a]; g.nations[b].gold += taken; nv.gold = 0.0; nv.conq_sent = true; g._on_conquest(a, b, taken); nv.last_by = b; nv.killer = b; break; }
      default: if (kind >= 10) g.sim_ars.on_luau_event(ev, k);
    }
  }
  static rngArgs(g) { return [g.rng.shi, g.rng.slo]; }
  _begin(g) {
    g.luau_dirty.length = 0; g.luau_fdirty.length = 0;
    const nats = g.nations, nn = nats.length, land = new Int32Array(nn), bb = new Int32Array(nn * 4), lb = new Int32Array(nn), borders = [];
    for (let id = 0; id < nn; id++) {
      const n = nats[id]; land[id] = n.land | 0; const r = n.bb || { x: 0, y: 0, w: 0, h: 0 };
      bb[id * 4] = r.x; bb[id * 4 + 1] = r.y; bb[id * 4 + 2] = r.w; bb[id * 4 + 3] = r.h; lb[id] = n.last_by | 0;
      if (id < g.border.length) { const keys = [...g.border[id].keys()]; borders.push(keys.length, ...keys); } else borders.push(0);
    }
    const mt = g.mtn.length === g.W * g.H ? g.mtn : new Uint8Array(0);
    this.call(STATE, "begin", [g.W, g.H, new Int32Array(g.owner_map), g.fallout.slice(), mt.slice(), nn, land, bb, lb, new Int32Array(borders)]);
    for (const m of ["Core/SimAttacks", "Core/SimArsenal", "Core/SimRails"]) this.call(m, "reset", []);
    if (g.sim_atk) g.sim_atk.luau_reset(); if (g.sim_ars) g.sim_ars.luau_reset(); if (g.sim_rails) g.sim_rails.luau_reset();
    this.epoch = g.sim_epoch; g.luau_rec = true; g.luau_frec = true;
  }
}
