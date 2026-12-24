// sim/arsenal.gd (SimArsenal), the Luau-driven path (Core/SimArsenal.luau runs the arsenal tick, missiles and munitions).
// Sounds, effect layers and notes of the Godot client are reduced to match events (g.emit) and g.notify_to.
import { Link } from "./link.js";
import { RULE_FIELDS } from "./sim_attacks.js";
import * as RULES from "./rules.js";
const f32 = Math.fround;
const LMOD = "Core/SimArsenal", LSNAP = 7, MS_REC = 17, MU_REC = 8, EXT_K = [4, 5, 10, 14, 15];
const EV = { STRUCT_REMOVE: 10, STRUCT_DOWN: 11, BOATS_SCALE: 12, BOATS_WARHEAD: 13, GRUDGE_SET: 14, LAST_BY: 15, STRIKE_FX: 16, SAM_FIRED: 17, SAM_HIT: 18, SAM_CLEAR: 19, DETONATE: 20, FALLOUT_VIEW: 21, UNITS_BLAST: 22, BREAK: 23 };
const W_BT = 1, W_CD = 2, W_CM = 4, W_NF = 8, W_HP = 16, W_LV = 32, W_SH = 64;
const STAT_KEYS = ["sam_fired", "sam_hits", "shells", "strikes", "struct_dmg", "struct_down", "killed"];
export const DT_TICK = 0.02;
export const tpos = (t, W) => [f32((t % W) + 0.5), f32(((t / W) | 0) + 0.5)];
const nan = NaN;
const F64 = (u8) => new Float64Array(u8.buffer, u8.byteOffset, u8.byteLength >> 3), I32 = (u8) => new Int32Array(u8.buffer, u8.byteOffset, u8.byteLength >> 2);

export class SimArsenal {
  constructor(main, rules) {
    this.g = main; this.R = rules; this.munitions = []; this.emp_lock = new Map(); this.sam_shots = [];
    this.stats = { sam_fired: 0, sam_hits: 0, shells: 0, strikes: 0, struct_dmg: 0, struct_down: 0, killed: 0 };
    this.luau_reset(); this._cur_ft = new Int32Array(0);
  }
  reset() { this.munitions.length = 0; this.sam_shots.length = 0; this.emp_lock.clear(); for (const k in this.stats) this.stats[k] = 0; }
  now() { return this.g.sim_atk ? this.g.sim_atk.tick : 0; }
  luau_reset() { this._ser = new Map(); this._seen = new Map(); this._mlist = []; this._mids = []; this._by_mid = new Map(); this._ulist = []; this._uids = []; this._by_uid = new Map(); this._snap = []; }
  _alive_struct(st) { return st != null && this.g.struct_at.get(st.tile) === st; }
  _recon(list, known, ids) {
    const keep = []; let j = 0; const n = known.length;
    for (const x of list) { let k = j; while (k < n && known[k] !== x) k++; if (k < n) { keep.push(ids[k]); j = k + 1; } }
    return keep;
  }
  _snapshot(f, e, t) {
    const structs = this.g.structs; this._snap = structs.slice(); let need = false, j = 0, i = 0;
    for (const st of structs) {
      const tile = st.tile;
      if (this._seen.get(tile) !== st) { this._seen.set(tile, st); this._ser.set(tile, (this._ser.get(tile) || 0) + 1); }
      const k = st.k ?? -1, bt = st.bt ?? 0.0;
      f[j] = k; f[j + 1] = tile; f[j + 2] = st.o ?? 0; f[j + 3] = st.level ?? 1; f[j + 4] = bt; f[j + 5] = st.hp !== undefined ? st.hp : nan; f[j + 6] = this._ser.get(tile);
      j += LSNAP;
      if (EXT_K.includes(k)) {
        e.push(i, st.next_fire !== undefined ? st.next_fire : nan, st.up_tick !== undefined ? st.up_tick : nan, st.cd !== undefined ? st.cd : nan, st.cmax !== undefined ? st.cmax : nan);
        if (st.shots) { e.push(st.shots.length); for (const v of st.shots) e.push(v); } else e.push(-1.0);
        if (k === 10 && bt <= 0.0 && st.next_fire !== undefined && t >= st.next_fire) need = true;
      }
      i++;
    }
    return need;
  }
  _tkd() { const q = []; const g = this.g; for (let id = 0; id < g.nations.length; id++) q.push(id, g.troop_kind(id), g.troop_diff(id)); return new Int32Array(q); }
  lu_on() { return this.g.net_remote ? null : this.g.luau_link; }
  _lrun(op, extra, world, warheads) {
    const g = this.g, lu = this.lu_on(); if (!lu.flush(g)) return null;
    const t = this.now(), f = new Float64Array(g.structs.length * LSNAP), e = [];
    const bat = this._snapshot(f, e, t);
    const rms = this._recon(g.missiles, this._mlist, this._mids), rmu = this._recon(this.munitions, this._ulist, this._uids);
    if (world || bat || rms.length || rmu.length) { const w = g.sim_atk._world(); lu.call(LMOD, "world", w); }
    const hdr = [t, g.PLAYER, g.rapid_reload(g.PLAYER) ? 1.0 : 0.0, g.nuke_outer(9, RULES.N_WARHEAD)];
    const others = []; for (const id of g.listeners()) if (id !== g.PLAYER && g.rapid_reload(id)) others.push(id);
    if (others.length) { hdr.push(others.length); for (const id of others) hdr.push(id); }
    const rf = new Float64Array(RULE_FIELDS.length); RULE_FIELDS.forEach((k, i) => { rf[i] = Number(this.R[k]); });
    const rg = Link.rngArgs(g);
    const out = lu.call(LMOD, "call", [op, rg[0], rg[1], new Float64Array(hdr), rf, f, new Float64Array(e), new Int32Array(rms), new Int32Array(rmu), warheads ? this._tkd() : new Int32Array(0), ...extra]);
    this._apply_out(lu, out, rms, rmu); return out.ret;
  }
  _apply_out(lu, out, rms, rmu) {
    const g = this.g, W = g.W;
    const kept_m = [], ids_m = []; for (const mid of rms) { kept_m.push(this._by_mid.get(mid)); ids_m.push(mid); }
    const nms = F64(out.nms), new_m = [];
    for (let k = 0; k < nms.length; k += MS_REC) {
      const mid = nms[k] | 0, nk = nms[k + 3] | 0, from = [f32(nms[k + 4]), f32(nms[k + 5])], to = [f32(nms[k + 6]), f32(nms[k + 7])], ft = nms[k + 9] | 0;
      const arc = nk === RULES.N_WARHEAD ? g.sim_rules.nuke_arc(g.H, from, to) : g.sim_rules.munition_arc(g.H, from, to, nk);
      const ms = { o: nms[k + 1] | 0, k: nms[k + 2] | 0, nk, from, to, lt: nms[k + 8] | 0, ft, t: 0.0, dur: ft * DT_TICK, r: nms[k + 10], arc, tgt_o: nms[k + 11] | 0, mirv: nms[k + 12] !== 0.0, mirv_bus: nms[k + 13] !== 0.0, branched: nms[k + 14] !== 0.0, evade: nms[k + 15] !== 0.0, icbm: nms[k + 16] !== 0.0 };
      this._by_mid.set(mid, ms); new_m.push(ms); ids_m.push(mid);
    }
    const kept_u = [], ids_u = []; for (const uid of rmu) { kept_u.push(this._by_uid.get(uid)); ids_u.push(uid); }
    const nmu = F64(out.nmu), new_u = [];
    for (let k = 0; k < nmu.length; k += MU_REC) {
      const uid = nmu[k] | 0, from_t = nmu[k + 3] | 0, to_t = nmu[k + 4] | 0;
      const m = { nk: nmu[k + 1] | 0, o: nmu[k + 2] | 0, from: tpos(from_t, W), to: tpos(to_t, W), tile: to_t, t0: nmu[k + 5] | 0, t1: nmu[k + 6] | 0, victim: nmu[k + 7] | 0 };
      this._by_uid.set(uid, m); new_u.push(m); ids_u.push(uid);
    }
    const sq = F64(out.sam); let q = 0;
    while (q < sq.length) {
      const ms = this._by_mid.get(sq[q] | 0), flags = sq[q + 1] | 0, cand = sq[q + 2] | 0, nc = sq[q + 3] | 0; q += 4;
      const cands = []; for (let c = 0; c < nc; c++) cands.push(this._snap[sq[q + c] | 0]); q += nc;
      if (ms && (flags & 1)) { ms.cand_tick = cand; ms.plan_fire = new Map(); ms.plan_k = new Map(); ms.cands = cands; }
      if (ms && (flags & 2)) this._traj(ms, 0);
      const npf = sq[q] | 0; q++; for (let c = 0; c < npf; c++) { if (ms) ms.plan_fire.set(sq[q] | 0, sq[q + 1] | 0); q += 2; }
      const npk = sq[q] | 0; q++; for (let c = 0; c < npk; c++) { if (ms) ms.plan_k.set(sq[q] | 0, sq[q + 1] | 0); q += 2; }
    }
    const gone_m = new Set(I32(out.gms)), gone_u = new Set(I32(out.gmu));
    const all_m = kept_m.concat(new_m), alive_m = all_m.map((_, c) => (gone_m.has(ids_m[c]) ? 0 : 1));
    const all_u = kept_u.concat(new_u), alive_u = all_u.map((_, c) => (gone_u.has(ids_u[c]) ? 0 : 1));
    this._relist(g.missiles, all_m, alive_m, kept_m.length); this._relist(this.munitions, all_u, alive_u, kept_u.length);
    this._cur_ft = I32(out.ft); lu.apply(g, out);
    const sw = F64(out.sw); q = 0;
    while (q < sw.length) {
      const st = this._snap[sw[q] | 0], mask = sw[q + 1] | 0; q += 2;
      if (mask & W_BT) { st.bt = sw[q]; q++; } if (mask & W_CD) { st.cd = sw[q]; q++; } if (mask & W_CM) { st.cmax = sw[q]; q++; }
      if (mask & W_NF) { st.next_fire = sw[q] | 0; q++; } if (mask & W_HP) { st.hp = sw[q] | 0; q++; } if (mask & W_LV) { st.level = sw[q] | 0; q++; }
      if (mask & W_SH) { const n = sw[q] | 0; q++; const sh = st.shots || []; sh.length = n; for (let c = 0; c < n; c++) sh[c] = sw[q + c] | 0; q += n; st.shots = sh; }
    }
    g.sim_atk._mirror(out);
    this._mlist = []; this._mids = []; this._by_mid = new Map();
    all_m.forEach((m, c) => { if (!alive_m[c]) return; this._mlist.push(m); this._mids.push(ids_m[c]); this._by_mid.set(ids_m[c], m); });
    this._ulist = []; this._uids = []; this._by_uid = new Map();
    all_u.forEach((m, c) => { if (!alive_u[c]) return; this._ulist.push(m); this._uids.push(ids_u[c]); this._by_uid.set(ids_u[c], m); });
    const stv = F64(out.stats); STAT_KEYS.forEach((k, c) => { if (stv[c] !== 0.0) this.stats[k] += stv[c] | 0; });
  }
  _relist(list, all, alive, nk) {
    const out = []; let ki = 0;
    for (const x of list) { if (ki < nk && x === all[ki]) { if (alive[ki]) out.push(x); ki++; continue; } out.push(x); }
    for (let c = nk; c < all.length; c++) if (alive[c]) out.push(all[c]);
    list.length = 0; for (const x of out) list.push(x);
  }
  on_luau_event(ev, k) {
    const g = this.g, kind = ev[k] | 0, a = ev[k + 1] | 0, b = ev[k + 2] | 0, W = g.W;
    switch (kind) {
      case EV.STRUCT_REMOVE: {
        const st = this._snap[a]; if (!this._alive_struct(st)) return; const title = g.build_data[st.k][1], so = st.o; g._struct_remove(st);
        if ((ev[k + 3] | 0) === 1 || b !== so) g.notify_to(so, `${g._nname_to(b, so)} destroyed your ${title}`, "bad"); break;
      }
      case EV.STRUCT_DOWN: { const st = this._snap[a]; g._sv++; g.notify_to(st.o, `${g._nname_to(b, st.o)} knocked your ${g.build_data[st.k][1]} down to level ${ev[k + 3] | 0}`, "bad"); break; }
      case EV.BOATS_SCALE: { const f = ev[k + 2]; for (const bt of g.boats) if (bt.a === a) bt.troops *= f; break; }
      case EV.BOATS_WARHEAD: {
        const cap = ev[k + 3], kk = this.R.k_area;
        for (const bt of g.boats) { if (bt.a !== a) continue; let t = bt.troops; for (let i = 0; i < b; i++) { const d3 = Math.min(kk * RULES.warhead_death(t, cap, this.R.ts), Math.max(0.0, t - 0.03 * cap)); if (d3 <= 0.0) break; t -= d3; } bt.troops = t; }
        break;
      }
      case EV.GRUDGE_SET: { const n = g.nations[a]; n["grudge_" + b] = ev[k + 3] | 0; if ((ev[k + 4] | 0) >= 0) n.attacked_tick = ev[k + 4] | 0; break; }
      case EV.LAST_BY: g.nations[a].last_by = b; break;
      case EV.STRIKE_FX: this._strike_fx(a, b, ev[k + 3] | 0); break;
      case EV.SAM_FIRED: {
        const ms = this._by_mid.get(a), st = this._snap[b], kk = ev[k + 3] | 0; if (st.o === 1 || ms.o === 1) g.sfx("sam_shoot", 0.0, 0.04); ms.sam_st = st; ms.sam_hit = ev[k + 4] | 0; ms.sam_k = kk;
        this.sam_shots.push({ from: tpos(st.tile, W), ms, k: kk, t0: this.now(), t1: ms.sam_hit, o: st.o }); break;
      }
      case EV.SAM_HIT: this._sam_hit_fx(this._by_mid.get(a), b); break;
      case EV.SAM_CLEAR: { const ms = this._by_mid.get(a); ms.sam_st = null; if (b !== 0) ms.cand_tick = this.now(); break; }
      case EV.DETONATE: this._detonate_fx(this._by_mid.get(a), b, ev[k + 3] | 0); break;
      case EV.FALLOUT_VIEW: for (let c = a; c < a + b; c++) { const tt = this._cur_ft[c]; g.fallout_t[tt] = 60.0; g.fallout_hot.set(tt, true); } break;
      case EV.UNITS_BLAST: {
        const cc = [a, b], r2 = ev[k + 3]; const d2 = (p) => { const dx = f32(p[0] - cc[0]), dy = f32(p[1] - cc[1]); return f32(f32(dx * dx) + f32(dy * dy)); };
        for (const ws of g.warships.slice()) if (d2(ws.pos) <= r2) eraseRef(g.warships, ws);
        for (const bt of g.boats.slice()) { const p = g._boat_pos(bt)[0]; if (d2([f32(p[0] / g.TS), f32(p[1] / g.TS)]) <= r2) eraseRef(g.boats, bt); }
        for (const tr of g.traders.slice()) { const p = g._path_pos(tr)[0]; if (d2([f32(p[0] / g.TS), f32(p[1] / g.TS)]) <= r2) eraseRef(g.traders, tr); }
        if (g.ruins.size) for (const t of [...g.ruins.keys()]) { const dx = (t % g.W) - a, dy = ((t / g.W) | 0) - b; if (dx * dx + dy * dy <= r2) { g.ruins.delete(t); g._sv++; } } // CUSTOM (owner 2026-12-24): ruins in the blast go too (game/economy.gd _blast_ruins)
        break;
      }
      case EV.BREAK: g.break_alliance(a, b); break;
    }
  }
  _strike_fx(nk, to, shooter) {
    const g = this.g, victim = g.owner_map[to];
    g.emit("strike", { nk, tile: to, shooter, victim });
    if (nk !== RULES.N_SHELL && victim > 0 && victim !== shooter) g.notify_to(victim, `${nk === RULES.N_AIRSTRIKE ? "An air strike" : "A railgun slug"} from ${g._nname_to(shooter, victim)} hit your land`, "bad");
  }
  _sam_hit_fx(ms, sam_o) {
    const g = this.g; ms.shot_down = true;
    const f = Math.min(Math.max((ms.sam_k | 0) / this.flight_ticks(ms), 0.0), 1.0), ip = g._missile_world_pos(ms, f).map((v) => v / g.TS);
    g._viewer_event({ type: "sam", actor: sam_o, target: ms.o, point: ip }, [sam_o, ms.o]);
    if ((ms.nk | 0) !== RULES.N_WARHEAD) { const title = g.build_data[ms.k][1]; g.notify_to(sam_o, `Your SAM shot down ${title} from ${g._nname_to(ms.o, sam_o)}`, "good"); g.notify_to(ms.o, `Your ${title} was intercepted by ${g._nname_to(sam_o, ms.o)}`, "bad"); }
  }
  emp_blast(o, c, r) {
    const g = this.g, rb = RULES.BUNKER_RADIUS_FULL / g.sim_rules.k_lin, bunkers = [], bunker_r2 = [];
    for (const b of g.structs) if (b.k === 17 && (b.bt ?? 0.0) <= 0.0) { bunkers.push(tpos(b.tile, g.W)); const rl = rb * RULES.defense_range_mult(b.level ?? 1); bunker_r2.push(rl * rl); }
    const r2 = r * r; let shut = 0;
    const d2 = (p, q) => { const dx = f32(p[0] - q[0]), dy = f32(p[1] - q[1]); return f32(f32(dx * dx) + f32(dy * dy)); };
    for (const st of g.structs) {
      if (!RULES.EMP_KINDS.includes(st.k) || st.o === o || g.allied(st.o, o)) continue;
      if (g.sim_cap && g.sim_cap.on && g.sim_cap.is_capital_struct(st)) continue;
      const p = tpos(st.tile, g.W); if (d2(p, c) > r2) continue;
      let safe = false; for (let bi = 0; bi < bunkers.length; bi++) if (d2(p, bunkers[bi]) <= bunker_r2[bi]) { safe = true; break; }
      if (safe) continue; st.bt = RULES.EMP_SECS; st.bmax = RULES.EMP_SECS; st.emp = true; shut++;
    }
    if (shut > 0) { g._sv++; g._rail_sv++; } return shut;
  }
  _detonate_fx(ms, victim, tile) {
    const g = this.g, nk = ms.nk | 0;
    if (nk === RULES.N_EMP) { const shut = this.emp_blast(ms.o | 0, ms.to, ms.r); g._viewer_event({ type: "nuke_hit", actor: ms.o, target: victim, kind: ms.k, nk: RULES.N_EMP, tile, radius: ms.r }); g.notify_to(ms.o | 0, `EMP landed: ${shut} structures shut for ${RULES.EMP_SECS | 0} s`, "info"); if (victim > 0 && victim !== (ms.o | 0)) g.notify_to(victim, `An EMP from ${g._nname_to(ms.o | 0, victim)} shut ${shut} structures`, "bad"); return; }
    if (g.sim_cap) g.sim_cap.on_blast(ms.to, ms.r, ms.o | 0);
    g._viewer_event({ type: "nuke_hit", actor: ms.o, target: victim, kind: ms.k, nk, tile, radius: ms.r });
    if (victim > 0 && nk !== RULES.N_WARHEAD && victim !== ms.o) g.notify_to(victim, `A ${g.build_data[ms.k][1]} from ${g._nname_to(ms.o, victim)} hit your land`, "bad");
    if (nk === RULES.N_HYDROGEN) g.notify_each((r) => `Hydrogen bomb detonated over ${g._nname_to(victim, r)}`, "info", [victim]);
  }
  interceptable(ms) { if (ms.mirv_bus) return false; if (ms.evade) return false; return RULES.NUKE_INTERCEPT_P[ms.nk | 0] > 0.0; }
  flight_ticks(ms) { return Math.max(1, ms.ft !== undefined ? ms.ft | 0 : Math.ceil(ms.dur / DT_TICK)); }
  _traj(ms, k) {
    let traj = ms.traj; const g = this.g;
    if (!traj) {
      const ft = this.flight_ticks(ms), arc = g._missile_arc(ms); traj = [];
      for (let i = 0; i <= ft; i++) { const p = RULES.nuke_arc_at(arc, i / ft); traj.push([Math.min(Math.max(Math.floor(p[0]), 0), g.W - 1) + 0.5, Math.min(Math.max(Math.floor(p[1]), 0), g.H - 1) + 0.5]); }
      ms.traj = traj;
    }
    return traj[Math.min(Math.max(k, 0), traj.length - 1)];
  }
  s_kind(st) { return RULES.S_OF[st.k] ?? -1; }
  reload_ticks(st) { const sk = this.s_kind(st); if (sk < 0) return 0; const base = RULES.RELOAD_TICKS[sk]; return st.k === 4 ? Math.max(1, Math.ceil(base * RULES.SAM_RELOAD_MULT)) : base; }
  shot_stamp(st, emp = false) {
    const t = this.now();
    if (emp) { const eb = this.reload_ticks(st), full = Math.ceil(eb * RULES.EMP_SAM_RELOAD_X); if (this.g.rapid_reload(st.o)) return t + eb - (full - Math.max(1, Math.ceil(full * RULES.RAPID_RELOAD_EMP_MULT))); return t + eb; }
    if (this.g.rapid_reload(st.o)) { const base = this.reload_ticks(st); return t - (base - Math.max(1, Math.ceil(base * RULES.RAPID_RELOAD_MULT))); } return t;
  }
  ready_missiles(st) {
    if ((st.bt ?? 0.0) > 0.0) return 0; const cd = this.reload_ticks(st), shots = st.shots ?? [], t = this.now();
    while (shots.length && (shots[0] | 0) + cd <= t) shots.shift(); st.shots = shots; const lvl = RULES.SLOT_KINDS.includes(st.k) ? (st.level ?? 1) : 1; return lvl - shots.length;
  }
  fire_shot(st, emp = false) { const shots = st.shots ?? []; shots.push(this.shot_stamp(st, emp)); st.shots = shots; }
  struct_hp_full(st) { const sk = this.s_kind(st); return sk >= 0 ? RULES.STRUCT_HP[sk] : 1000; }
  break_nuked_alliances(o, c, r, nk) { const ret = this._lrun("break", [o, c[0], c[1], r, nk], true, false); if (ret === null) throw new Error("break failed"); return Array.from(new Int32Array(ret.buffer, ret.byteOffset, ret.byteLength >> 2)); }
  tick() {
    const t = this.now(); this._lrun("tick", [], this.munitions.length > 0, false);
    this.sam_shots = this.sam_shots.filter((s) => !(t > (s.t1 | 0) + 2));
  }
  luau_missiles() {
    const g = this.g, t = this.now(); let due = false, wh = false;
    for (const ms of g.missiles) {
      if (ms.lt === undefined) continue; ms.t = (t - ms.lt) * DT_TICK;
      if ((ms.sam_st && t >= (ms.sam_hit ?? 2 ** 60)) || t >= ms.lt + g.due_k(ms)) { due = true; if ((ms.nk | 0) === RULES.N_WARHEAD) wh = true; }
    }
    if (!due) return true; return this._lrun("missiles", [], true, wh) !== null;
  }
  // sim/arsenal.gd launch_strike (SimNukes.launch_nuke for NUKE_FLAT kinds): the nearest (manhattan) loaded airfield within reach / railgun fires a munition at `tile`
  launch_strike(o, nk, tile) {
    const g = this.g, W = g.W; if (tile < 0 || tile >= g.owner_map.length) return false;
    const tg = g.owner_map[tile];
    if (tg === o) { g.notify_to(o, "You can't strike your own land", "info"); return false; }
    if (tg > 0 && g.allied(o, tg)) { g.notify_to(o, g.same_team(o, tg) ? "You can't strike a teammate" : "You can't strike an ally", "info"); return false; }
    const air = nk === RULES.N_AIRSTRIKE, lk = air ? 14 : 15, con = g.nations[o].con || {}, free = !!(con.god || con.no_cd);
    let best = null, bd = 0, out = false;
    for (const st of g.structs) {
      if (st.o !== o || st.k !== lk || (st.bt ?? 0.0) > 0.0) continue;
      if (!free && this.ready_missiles(st) <= 0) continue;
      const reach = air ? this.R.airfield_range(st.level ?? 1) : 0.0, dx = (st.tile % W) - (tile % W), dy = ((st.tile / W) | 0) - ((tile / W) | 0);
      if (reach > 0.0 && dx * dx + dy * dy > reach * reach) { out = true; continue; }
      const d = Math.abs(dx) + Math.abs(dy); if (best === null || d < bd) { best = st; bd = d; }
    }
    const what = air ? "airfield" : "railgun";
    if (best === null) { g.notify_to(o, out ? `That is out of your ${what}'s reach` : `No ${what} is ready`, "bad"); return false; }
    if (!free) this.fire_shot(best);
    this._spawn_munition(nk, o, best.tile, tile); this.stats.strikes++;
    g.notify_to(o, `${air ? "Air Strike" : "Railgun slug"} on its way to ${g._nname_to(tg, o)}`, "info");
    if (tg > 0) g.notify_to(tg, `${air ? "An air strike" : "A railgun slug"} from ${g._nname_to(o, tg)} is inbound!`, "bad");
    return true;
  }
  luau_launch(o, k, nk, silo_tile, tile, r, icbm, victim) {
    const mid = this._lrun("launch", [o, k, nk, silo_tile, tile, r, icbm, victim], true, false); if (mid === null) return {};
    return this._by_mid.get(mid | 0) || {};
  }
  _spawn_munition(nk, o, from_tile, to_tile) { const uid = this._lrun("munition", [nk, o, from_tile, to_tile], false, false); return uid === null ? {} : this._by_uid.get(uid | 0) || {}; }
}
export function eraseRef(list, x) { const i = list.indexOf(x); if (i >= 0) list.splice(i, 1); }
