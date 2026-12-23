// sim/capitals.gd in JS (GDScript-only rules in the original, see the header there).
import * as RULES from "./rules.js";
const KIND_TRIBE = RULES.KIND_TRIBE;
const MOVE_COST = 5000000.0, MOVE_COOLDOWN_TICKS = 600;
const PROTECT_TICKS = 0, /* CUSTOM (owner 2026-12-22): was 600, the first minute with no capture and no capital move */ WIN_TICKS = 6000, SAFE_RADIUS = 5, IMMUNE_TICKS = 250;
export class SimCapitals {
  constructor(main) { this.g = main; this.on = false; this.start = 0; this.caps = new Map(); this.by_tile = new Map(); this.fallen = new Map(); this.winner = 0; this._holders = 0; this._hit = new Map(); this.in_missiles = false; this._zones = new Map(); this._absorbed = new Map(); }
  begin() { if (this.g.opts.noCapitals) return; this.on = true; this.start = this.g.sim_atk.tick; this.caps.clear(); this.by_tile.clear(); this.fallen.clear(); this._hit.clear(); this._zones.clear(); this._absorbed.clear(); this.winner = 0; this._holders = 0; this._assign(); }
  /** CUSTOM (owner 2026-12-18; sim/capitals.gd move_capital): "" when moved, else why not (nothing paid then) */
  move_capital(id, tile) {
    const g = this.g; if (!this.on || !this.caps.has(id) || this.fallen.has(id) || !g.nations[id].alive) return "You have no capital";
    const cap = this.caps.get(id); if (this.protected_now()) return "Wait for the first minute to end";
    if (this._hit.has(id) || !cap.shield || this._immune(id)) return "Your capital's shield is spent";
    const now = g.sim_atk.tick; if (now < (cap.moved_at ?? -MOVE_COOLDOWN_TICKS) + MOVE_COOLDOWN_TICKS) return "Wait a moment before moving the capital again";
    const st = g.struct_at.get(tile); if (st === undefined || st.o !== id || st.k !== 0) return "Pick one of your own cities";
    if (tile === cap.tile) return "That is already your capital"; if ((st.bt || 0) > 0) return "That city is still being built";
    if (g.nations[id].gold < MOVE_COST) return "Not enough gold";
    g.nations[id].gold -= MOVE_COST; this.by_tile.delete(cap.tile); cap.tile = tile; cap.st = st; cap.level = st.level | 0; cap.moved_at = now; this.by_tile.set(tile, id);
    g.notify_to(id, "Your capital moved", "info"); return "";
  }
  has_capital(id) { return this.caps.has(id); }
  is_capital_struct(st) { const id = this.by_tile.get(st.tile | 0) || 0; return id > 0 && this.caps.get(id).st === st; }
  _immune(id) { return this.caps.has(id) && this.g.sim_atk.tick < (this.caps.get(id).immune_until || 0); }
  protected_now() { return this.g.sim_atk.tick - this.start < PROTECT_TICKS; }
  _assign() {
    const g = this.g;
    for (let id = 1; id < g.nations.length; id++) {
      if (this.caps.has(id) || this.fallen.has(id) || !g.nations[id].alive || (g.nations[id].land | 0) <= 0) continue;
      if (g.kind_of(id) === KIND_TRIBE) continue;
      const t = this._spot(id); if (t < 0) continue;
      let st = g.struct_at.get(t); if (st === undefined) { g._struct_add(0, t, id); st = g.struct_at.get(t); }
      st.k = 0; st.bt = 0.0; this.caps.set(id, { tile: t, shield: true, level: st.level | 0, st }); this.by_tile.set(t, id); this._holders++;
    }
  }
  _spot(id) {
    const g = this.g, n = g.nations[id], W = g.W; const t = n.start_tile ?? -1;
    if (t >= 0 && t < g.owner_map.length && g.owner_map[t] === id) return t;
    const cx = Math.trunc(n.sx / Math.max(1.0, n.land)), cy = Math.trunc(n.sy / Math.max(1.0, n.land)), bb = n.bb; let best = -1, bd = 2 ** 60;
    for (let y = bb.y; y < bb.y + bb.h; y++) for (let x = bb.x; x < bb.x + bb.w; x++) { const i = y * W + x, d = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (d < bd && g.owner_map[i] === id) { bd = d; best = i; } }
    return best;
  }
  before_missiles() {
    this.in_missiles = true; if (!this.on) return; const g = this.g, t = g.sim_atk.tick;
    for (const ms of g.missiles) if (ms.lt !== undefined && ms.nk !== RULES.N_MIRV && t >= ms.lt + g.due_k(ms)) this.before_blast(ms.to, ms.r);
  }
  after_missiles() { this.in_missiles = false; this.flush(); }
  before_blast(c, r) {
    if (!this.on) return; const g = this.g;
    for (const [id, cap] of this.caps) if ((cap.shield || this._immune(id)) && !this._zones.has(id) && this._covers(c, r, cap.tile)) {
      const tiles = []; for (const tt of this._disk(cap.tile, SAFE_RADIUS)) tiles.push([tt, g.owner_map[tt], g.fallout[tt], g.struct_at.get(tt) ?? null]); this._zones.set(id, tiles);
    }
  }
  on_blast(c, r, by) {
    if (!this.on) return;
    for (const [id, cap] of this.caps) {
      if (!this._covers(c, r, cap.tile)) continue;
      if (cap.shield) { cap.shield = false; cap.immune_until = this.g.sim_atk.tick + IMMUNE_TICKS; this._absorbed.set(id, true); this.g.notify_to(id, `Capital shield spent. Nukes can't hurt it for ${IMMUNE_TICKS / 10 | 0} s, then one more blast knocks you out.`, "bad"); }
      else if (this._immune(id)) this._absorbed.set(id, true);
      else this._hit.set(id, by);
    }
  }
  _covers(c, r, tile) { const W = this.g.W, dx = (tile % W) - Math.trunc(c[0]), dy = ((tile / W) | 0) - Math.trunc(c[1]); return dx * dx + dy * dy <= r * r; }
  flush() {
    const g = this.g;
    for (const id of this._absorbed.keys()) for (const e of this._zones.get(id) || []) {
      const t = e[0]; if (g.owner_map[t] !== e[1]) g._set_owner(t, e[1]);
      if (e[2] === 0 && g.fallout[t] === 1) { g.fallout[t] = 0; g.fallout_list.delete(t); g.fallout_t[t] = 0.0; /* (a Float32Array: .delete threw and stopped the offline sim; FIX 2026-12-23) */ g.fallout_hot.delete(t); if (g.net_rec) g.net_fdirty.push(t); if (g.luau_frec) g.luau_fdirty.push(t, 0); }
      if (e[3] !== null && !g.struct_at.has(t)) this._put_back(e[3]);
    }
    this._absorbed.clear(); this._zones.clear();
  }
  _disk(center, r) { const { W, H } = this.g, out = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const x = (center % W) + dx, y = ((center / W) | 0) + dy; if (dx * dx + dy * dy <= r * r && x >= 0 && y >= 0 && x < W && y < H) out.push(y * W + x); } return out; }
  _put_back(st) { const g = this.g; g.structs.push(st); g.struct_at.set(st.tile, st); g._sv++; g._own_sv.set(st.o, (g._own_sv.get(st.o) || 0) + 1); if (g.RAIL_KINDS.includes(st.k)) g._rail_sv++; }
  tick() {
    if (!this.on) return; const g = this.g, falling = new Map();
    for (const id of [...this.caps.keys()]) {
      const cap = this.caps.get(id), t = cap.tile;
      if (!g.nations[id].alive) { this._drop(id); continue; }
      if (this._hit.has(id)) { falling.set(id, this._hit.get(id)); continue; }
      const ow = g.owner_map[t];
      if (ow !== id) { if (this.protected_now()) g._set_owner(t, id); else if (ow > 0) { falling.set(id, ow); continue; } else g._set_owner(t, id); }
      this._repair(cap, id);
    }
    this._hit.clear(); if (falling.size) this._fall(falling);
    if (g.sim_atk.tick % 10 === 0) this._assign();
    this._check_winner();
  }
  _repair(cap, id) {
    const g = this.g, st = cap.st;
    if (g.struct_at.get(cap.tile) !== st) { if (g.struct_at.has(cap.tile)) g._struct_remove(g.struct_at.get(cap.tile)); st.o = id; this._put_back(st); }
    cap.level = st.level | 0; const full = g.sim_ars_struct_hp_full(st);
    if ((st.level | 0) <= 1 && (st.hp ?? full) < full) st.hp = full;
  }
  _drop(id) { this.by_tile.delete(this.caps.get(id).tile); this.caps.delete(id); this.fallen.set(id, true); }
  _fall(falling) {
    const g = this.g;
    if (falling.size === this.caps.size && falling.size > 1 && g.sim_atk.tick - this.start >= WIN_TICKS) { let best = 0; for (const id of falling.keys()) if (best === 0 || g.nations[id].land > g.nations[best].land) best = id; falling.delete(best); this.winner = best; }
    for (const [id, by] of falling) { this._drop(id); this._wipe(id, by); }
  }
  _wipe(id, by) {
    const g = this.g, n = g.nations[id], W = g.W; g.sim_atk.scale_owner(id, 0.0); n.troops = 0.0;
    // CUSTOM (owner 2026-12-22): the attackers' troops go on into the neutral land the fallen nation leaves (started below); sim/capitals.gd _wipe
    const carry = [];
    for (const a of g.attacks.slice()) if (a.t === id && !a.dead) { const at = a.a, tr = Math.max(a.troops, 0) + Math.max(a.pend || 0, 0); a.pend = 0; g.sim_atk.end_attack(a, false); if (g.nations[at].alive && at !== id) carry.push([at, tr]); }
    for (const bt of g.boats.slice()) if (bt.a === id) this._erase(g.boats, bt);
    for (const ws of g.warships.slice()) if (ws.o === id) this._erase(g.warships, ws);
    const bb = n.bb; for (let y = bb.y; y < bb.y + bb.h; y++) for (let x = bb.x; x < bb.x + bb.w; x++) { const i = y * W + x; if (g.owner_map[i] === id) { if (g.struct_at.size && g.struct_at.has(i)) { const rs = g.struct_at.get(i); if (!this.is_capital_struct(rs)) g.ruins.set(i, [rs.k, rs.level ?? 1]); } g._set_owner(i, 0); } }
    for (const c of carry) g.sim_atk.start(c[0], 0, c[1]);
    n.last_by = by !== id ? by : 0; g.capital_knockouts.set(id, true); g.notify_to(id, "Your capital fell. You are out.", "bad");
    if (by > 0 && by !== id) g.notify_to(by, `You knocked out ${g._nname_to(id, by)}. Their capital fell.`, "good");
  }
  _erase(list, x) { const i = list.indexOf(x); if (i >= 0) list.splice(i, 1); }
  _check_winner() {
    const g = this.g; if (this.winner !== 0 || this._holders < 2 || g.sim_atk.tick - this.start < WIN_TICKS || this.caps.size === 0) return;
    const sides = new Set(); for (const id of this.caps.keys()) { const team = g.nations[id].team | 0; sides.add(team > 0 ? team : -id); }
    if (sides.size !== 1) return;
    for (const id of this.caps.keys()) if (this.winner === 0 || g.nations[id].land > g.nations[this.winner].land) this.winner = id;
  }
}
