// sim/warships.gd (SimWarships), the Luau-driven tick (Core/SimWarships.luau). Ships are {pos: [x, y], tgt, ...} in tile units.
import { Link } from "./link.js";
import { RULE_FIELDS } from "./sim_attacks.js";
import * as RULES from "./rules.js";
const f32 = Math.fround, LMOD = "Core/SimWarships", KINDS = ["boat", "ws", "trade"];
const F64 = (u8) => new Float64Array(u8.buffer, u8.byteOffset, u8.byteLength >> 3);
const NOTES = ["%s's warship sank your transport", "Your warship sank a transport from %s", "%s's warship sank your warship", "You sank a warship from %s", "Your warship reached veterancy %d", "%s's warships are capturing your trade ships", "Your warship captured a trade ship from %s"];
const NOTE_KIND = ["bad", "good", "bad", "good", "good", "bad", "good"];
const idx = (list, x) => list.indexOf(x);

export class SimWarships {
  constructor(main, rules) {
    this.g = main; this.R = rules; this.shells = []; this.next_uid = 1; this.tref = new Map(); this.stats = { shots: 0, sunk_transports: 0, sunk_warships: 0, captures: 0, post_shots: 0, rerouted: 0 };
    this.defense_posts_shoot = RULES.DEFENSE_POST_SHOOTS; this._post_last = new Map(); this._post_shelled = new Map(); this._capture_msg = new Map();
    this._ret_prev = new Map(); this._ret_last = new Map(); this.luau_calls = 0; this.luau_resumes = 0; this._bt_prev = []; this._bt_ids = []; this._tr_prev = []; this._tr_ids = []; this._next_id = 1; this._tr_sent = new Map();
  }
  reset() { this.shells.length = 0; this.tref.clear(); this.next_uid = 1; this._post_last.clear(); this._post_shelled.clear(); for (const k in this.stats) this.stats[k] = 0; }
  now() { return this.g.sim_atk ? this.g.sim_atk.tick : 0; }
  init_ship(ws) {
    ws.uid = this.next_uid++; ws.vet = 0; ws.vet_p = 0; ws.max_hp = RULES.warship_max_hp(0); ws.hp = ws.max_hp; ws.last_shot = -1000; ws.shelled = new Map(); ws.state = 0; ws.port = null;
    ws.heal_rem = 0.0; ws.manual = -1000; ws.patrol = ws.pos; ws.near_port = false; ws.np_tick = 0; this.tref.delete(ws.uid | 0);
  }
  _tile_of(p) { const g = this.g, clamp = (v, a, b) => (v < a ? a : v > b ? b : v); return clamp(Math.trunc(p[1]), 0, g.H - 1) * g.W + clamp(Math.trunc(p[0]), 0, g.W - 1); }
  _body_at(p) { const t = this._tile_of(p), b = this.g.sim_naval.body; return t < b.length ? b[t] : 0; }
  _ids_of(list, prev, prevIds) {
    const ids = new Array(list.length); let j = 0; const np = prev.length;
    for (let i = 0; i < list.length; i++) { const x = list[i]; while (j < np && prev[j] !== x) j++; if (j < np) { ids[i] = prevIds[j]; j++; } else ids[i] = this._next_id++; }
    return ids;
  }
  _ship_row(q, ws, lports) {
    const pos = ws.pos, tgt = ws.tgt, pat = ws.patrol; let pk = -1; if (ws.port != null) pk = idx(lports, ws.port);
    q.push(ws.uid, ws.o, pos[0], pos[1], tgt[0], tgt[1], pat[0], pat[1], ws.hp, ws.max_hp, ws.vet, ws.vet_p, ws.last_shot, ws.state, pk, ws.heal_rem, ws.manual, ws.near_port ? 1.0 : 0.0, ws.np_tick);
    let fl = 0; if (ws.nav_r !== undefined) fl += 1; if (ws.nav_t !== undefined) fl += 2; if (ws.nav_i !== undefined) fl += 4; q.push(fl);
    const nt = ws.nav_t || [-1e9, -1e9]; q.push(nt[0], nt[1], ws.nav_i ?? 0);
    const route = ws.nav_r || []; q.push(route.length); for (const p of route) q.push(p[0], p[1]);
    q.push(ws.shelled.size); for (const u of ws.shelled.keys()) q.push(u);
  }
  _ships_buf(lports) { const q = []; for (const ws of this.g.warships) { if (ws.port != null && idx(lports, ws.port) < 0) lports.push(ws.port); this._ship_row(q, ws, lports); } return new Float64Array(q); }
  _ports_buf(lports, nfin) { const q = [], g = this.g; for (let i = 0; i < lports.length; i++) { const p = lports[i]; q.push(p.tile, p.o, p.level ?? 1, g.struct_at.get(p.tile) === p ? 1.0 : 0.0, i < nfin ? 1.0 : 0.0); } return new Float64Array(q); }
  /** sim/warships.gd unit_pos: where a shell's target is (a dead ship keeps its last place). CUSTOM (owner 2026-12-24, "warship ammo sometimes become stationary after their target dies"):
   *  this was missing here, so wshellRecords (host/server.js) sent the shooter's own position as the target's, and a shell whose target had died (no ship to follow) hung at its shooter. */
  unit_pos(tg) {
    const g = this.g; if (!tg || !tg.ref) return [0, 0];
    if (tg.kind === "boat") { const p = g._boat_pos(tg.ref)[0]; return [f32(p[0] / g.TS), f32(p[1] / g.TS)]; }
    if (tg.kind === "ws") return tg.ref.pos;
    if (tg.kind === "trade") { const p = g._path_pos(tg.ref)[0]; return [f32(p[0] / g.TS), f32(p[1] / g.TS)]; }
    return [0, 0];
  }
  tick() {
    const g = this.g, lu = g.luau_link, nav = g.sim_nav, t = this.now();
    if (g.warships.length === 0 && this.shells.length === 0 && !(this.defense_posts_shoot && t % 10 === 0 && g.boats.length)) return;
    const tr_ids = this._ids_of(g.traders, this._tr_prev, this._tr_ids);
    if (!lu.flush(g)) return;
    const wc = g.sim_atk.world_call(); lu.call("Core/SimArsenal", wc[0], wc[1]);
    for (const ws of g.warships) if (ws.uid === undefined) this.init_ship(ws);
    const bt_ids = this._ids_of(g.boats, this._bt_prev, this._bt_ids), boat_by = new Map(), ws_by = new Map(), lports = [], lposts = [], qb = [];
    for (const s of g.structs) { const sk = s.k; if ((sk !== 1 && sk !== 3) || (s.bt ?? 0.0) > 0.0) continue; if (sk === 1) lports.push(s); else { qb.push(s.tile, s.o, lposts.length); lposts.push(s); } }
    const nfin = lports.length, sb = this._ships_buf(lports);
    for (const ws of g.warships) ws_by.set(ws.uid | 0, ws);
    const bb = [];
    for (let i = 0; i < g.boats.length; i++) { const bt = g.boats[i]; boat_by.set(bt_ids[i], bt); const bp = g._boat_pos(bt)[0]; bb.push(bt_ids[i], bt.a, bt.uid ?? -1, bp[0], bp[1]); }
    const shb = [];
    for (const s of this.shells) {
      const post = !!s.post, tg = s.target; let tid = -1;
      if (tg.kind === "boat") { const bi = idx(g.boats, tg.ref); if (bi >= 0) tid = bt_ids[bi]; } else tid = tg.ref.uid ?? -1;
      const from = s.from; shb.push(post ? -1 : (s.shooter.uid ?? -1), s.o, tg.kind === "boat" ? 0 : 1, tid, s.t1, s.dmg, from[0], from[1], s.t0 ?? 0, post ? 1.0 : 0.0);
    }
    const trb = [];
    for (const [uid, tg] of this.tref) {
      const kind = KINDS.indexOf(tg.kind); let id = -1;
      if (kind === 0) { const bi = idx(g.boats, tg.ref); if (bi >= 0) id = bt_ids[bi]; } else if (kind === 1) id = tg.ref.uid ?? -1; else { const ti = idx(g.traders, tg.ref); if (ti >= 0) id = tr_ids[ti]; }
      trb.push(uid, kind, id);
    }
    const plb = []; for (const [pt, v] of this._post_last) plb.push(pt, v);
    const psb = [...this._post_shelled.keys()];
    const stats = this.stats, stb = [stats.shots, stats.sunk_transports, stats.sunk_warships, stats.captures, stats.post_shots, stats.rerouted];
    const hdr = [t, nav._lid, g.TS, g.W, g.H, g.PLAYER, g.boat_speed, g.warship_speed ?? 1.0, this.defense_posts_shoot ? 1.0 : 0.0, this._next_id, this._capture_msg.get(g.PLAYER) ?? -1000];
    const others = g.listeners().slice(1); if (others.length) { hdr.push(others.length); for (const id of others) hdr.push(id, this._capture_msg.get(id) ?? -1000); }
    const rf = new Float64Array(RULE_FIELDS.length); RULE_FIELDS.forEach((k, i) => { rf[i] = Number(this.R[k]); });
    let rg = Link.rngArgs(g);
    let out = lu.call(LMOD, "tick", [rg[0], rg[1], new Float64Array(hdr), rf, sb, new Float64Array(bb), this._ports_buf(lports, nfin), new Float64Array(qb), new Float64Array(shb), new Float64Array(trb), new Float64Array(plb), new Float64Array(psb), new Float64Array(stb)]);
    this.luau_calls++;
    const st = { bt_ids, tr_ids, boat_by, tr_gone: new Map(), ws_by, lports, lposts };
    for (;;) {
      if (!this._lapply(out, st)) { lu.call(LMOD, "abort", []); throw new Error("SimWarships: the Luau tick and the lists here no longer match (check " + this._why + ", tick " + t + ")"); }
      if (out.done) break;
      if (out.need_tr) {
        const tb = [], tp = [], sent = new Map();
        for (let i = 0; i < g.traders.length; i++) {
          const tr = g.traders[i], id = st.tr_ids[i], dst_o = tr.dst && typeof tr.dst === "object" ? tr.dst.o ?? 0 : 0;
          tb.push(id, tr.o, dst_o, tr.d, tr.orig ?? 0, tr.sailed ?? 0.0);
          if (!this._tr_sent.has(id)) { tp.push(id, tr.pts.length); for (const p of tr.pts) tp.push(p[0], p[1]); for (const c of tr.cum) tp.push(c); }
          sent.set(id, true);
        }
        this._tr_sent = sent; rg = Link.rngArgs(g);
        out = lu.call(LMOD, "resume", [rg[0], rg[1], new Float64Array(0), new Float64Array(tb), new Float64Array(tp)]);
      } else {
        const ai = F64(out.ai); g.ai_ship_loss(ai[0] | 0, ai[1] | 0, ai[2] | 0);
        for (const ws of g.warships) if (!ws_by.has(ws.uid | 0)) ws_by.set(ws.uid | 0, ws);
        rg = Link.rngArgs(g); this.luau_resumes++; out = lu.call(LMOD, "resume", [rg[0], rg[1], this._ships_buf(lports)]);
      }
    }
    this._bt_prev = g.boats.slice(); this._bt_ids = st.bt_ids; this._tr_prev = g.traders.slice(); this._tr_ids = st.tr_ids;
    this._note_retreats();
  }
  // upstream UIAdvisor (UnitChanged): a warship that starts its run to port tells its owner, at most once per 8 s each (sim/warships.gd _note_retreats)
  _note_retreats() {
    const g = this.g, t = this.now(); if (this._ret_prev.size > 4000) this._ret_prev.clear();
    for (const ws of g.warships) { const uid = ws.uid | 0, st = ws.state | 0, was = this._ret_prev.get(uid) | 0; this._ret_prev.set(uid, st); if (st === 1 && was !== 1 && t - (this._ret_last.get(ws.o) ?? -100000) >= 80) { this._ret_last.set(ws.o, t); g.notify_to(ws.o, "Your warship is returning to port for repairs", "info"); } }
  }
  _no(k) { this._why = k; return false; }
  _tr_ref(st, id) { const i = st.tr_ids.indexOf(id); if (i >= 0) return this.g.traders[i]; return st.tr_gone.get(id); }
  _lapply(out, st) {
    const g = this.g, R = this.R; g.rng.setState(out.rhi, out.rlo);
    const bt_ids = st.bt_ids, tr_ids = st.tr_ids, lports = st.lports, ev = F64(out.ev), ntp = F64(out.ntp); let npk = 0, k = 0;
    while (k < ev.length) {
      const code = ev[k] | 0;
      switch (code) {
        case 1: k += 3; break;
        case 2: k += 2; break;
        case 3: { const n = (ev[k + 1] | 0) - 1, arg = ev[k + 2] | 0, to = ev[k + 3] | 0; if (n >= 0 && n <= 3) g.sfx_to(to, "ship_sink", -2.0); g.notify_to(to, NOTES[n].replace(/%[sd]/, String(n === 4 ? arg : g._nname_to(arg, to))), NOTE_KIND[n]); k += 4; break; }
        case 4: g.shells.push({ pos: [f32(ev[k + 1]), f32(ev[k + 2])], t: 0.0 }); k += 3; break;
        case 5: { const i = bt_ids.indexOf(ev[k + 1] | 0); if (i < 0) return this._no(1); g.boats.splice(i, 1); bt_ids.splice(i, 1); k += 2; break; }
        case 6: { const uid = ev[k + 1] | 0; let i = -1; for (let j = 0; j < g.warships.length; j++) if ((g.warships[j].uid | 0) === uid) { i = j; break; } if (i < 0) return this._no(2); g.warships.splice(i, 1); k += 2; break; }
        case 7: { const i = tr_ids.indexOf(ev[k + 1] | 0); if (i < 0) return this._no(3); st.tr_gone.set(tr_ids[i], g.traders[i]); g.traders.splice(i, 1); tr_ids.splice(i, 1); k += 2; break; }
        case 8: {
          const id = ev[k + 1] | 0, n = ev[k + 6] | 0, pts = [];
          for (let m = 0; m < n; m++) pts.push([f32(ntp[npk + 2 * m]), f32(ntp[npk + 2 * m + 1])]); npk += 2 * n;
          const cum = [0.0]; for (let m = 1; m < pts.length; m++) { const dx = f32(pts[m][0] - pts[m - 1][0]), dy = f32(pts[m][1] - pts[m - 1][1]); cum.push(f32(cum[m - 1] + f32(Math.sqrt(f32(f32(dx * dx) + f32(dy * dy)))))); }
          const sailed = ev[k + 5], gold = Math.floor(R.trade_gold(sailed + f32(cum[cum.length - 1] / g.TS)));
          g.traders.push({ o: ev[k + 3] | 0, pts, cum, d: 0.0, dst: lports[ev[k + 2] | 0], gold, orig: ev[k + 4] | 0, sailed }); tr_ids.push(id); this._tr_sent.set(id, true); k += 7; break;
        }
        default: return this._no(4);
      }
    }
    const so = F64(out.ships), ws_by = st.ws_by; k = 0; let wi = 0;
    while (k < so.length) {
      if (wi >= g.warships.length) return this._no(5);
      const ws = g.warships[wi++]; if ((ws.uid | 0) !== (so[k] | 0)) return this._no(6);
      ws.pos = [f32(so[k + 1]), f32(so[k + 2])]; ws.tgt = [f32(so[k + 3]), f32(so[k + 4])]; ws.hp = so[k + 5]; ws.max_hp = so[k + 6] | 0; ws.vet = so[k + 7] | 0; ws.vet_p = so[k + 8] | 0; ws.last_shot = so[k + 9] | 0; ws.state = so[k + 10] | 0;
      const pk = so[k + 11] | 0; ws.port = pk >= 0 ? lports[pk] : null; ws.heal_rem = so[k + 12]; ws.near_port = so[k + 13] !== 0.0; ws.np_tick = so[k + 14] | 0;
      const fl = so[k + 15] | 0, nt = [f32(so[k + 16]), f32(so[k + 17])], ni = so[k + 18] | 0, nr = so[k + 19] | 0; k += 20; let route = null;
      if (nr >= 0) { route = []; for (let m = 0; m < nr; m++) route.push([f32(so[k + 2 * m]), f32(so[k + 2 * m + 1])]); k += 2 * nr; }
      if (fl & 1) { if (route !== null) ws.nav_r = route; else if (ws.nav_r === undefined) return this._no(7); }
      if (fl & 2) ws.nav_t = nt; if (fl & 4) ws.nav_i = ni; if (!(fl & 1) && ws.nav_r !== undefined) delete ws.nav_r;
      const ns = so[k] | 0; k++; const sh = ws.shelled; for (let m = sh.size; m < ns; m++) sh.set(so[k + m] | 0, true); k += ns;
    }
    if (wi !== g.warships.length) return this._no(8);
    const old = this.shells.slice(); this.shells.length = 0; const sho = F64(out.shells); k = 0;
    while (k < sho.length) {
      const src = sho[k] | 0; if (src >= 0) { if (src >= old.length) return this._no(9); this.shells.push(old[src]); k++; continue; }
      const post = sho[k + 11] !== 0.0, shooter = post ? st.lposts[sho[k + 2] | 0] : ws_by.get(sho[k + 1] | 0), tid = sho[k + 5] | 0;
      const tg = (sho[k + 4] | 0) === 0 ? { kind: "boat", ref: st.boat_by.get(tid) } : { kind: "ws", ref: ws_by.get(tid) };
      if (shooter == null || tg.ref == null) return this._no(10);
      if ((sho[k + 3] | 0) === 1) g.sfx("warship_shot", -4.0, 0.06); const s = { shooter, o: sho[k + 3] | 0, target: tg, t1: sho[k + 6] | 0, dmg: sho[k + 7] | 0, from: [f32(sho[k + 8]), f32(sho[k + 9])], t0: sho[k + 10] | 0 }; if (post) s.post = true; this.shells.push(s); k += 12;
    }
    const oldt = new Map(this.tref); this.tref.clear(); const tro = F64(out.tref); k = 0;
    while (k < tro.length) {
      const uid = tro[k] | 0, kind = tro[k + 1] | 0, id = tro[k + 2] | 0, o = oldt.get(uid); let ref = null;
      if (id >= 0) ref = kind === 0 ? st.boat_by.get(id) : kind === 1 ? ws_by.get(id) : this._tr_ref(st, id);
      if (ref == null) { if (o == null || o.kind !== KINDS[kind]) return this._no(11); ref = o.ref; }
      if (o != null && o.kind === KINDS[kind] && o.ref === ref) this.tref.set(uid, o); else this.tref.set(uid, { kind: KINDS[kind], ref });
      k += 3;
    }
    const pl = F64(out.pl); for (k = 0; k < pl.length; k += 2) this._post_last.set(pl[k] | 0, pl[k + 1] | 0);
    for (const key of F64(out.ps)) this._post_shelled.set(key | 0, true);
    const sv = F64(out.st), s = this.stats; s.shots = sv[0] | 0; s.sunk_transports = sv[1] | 0; s.sunk_warships = sv[2] | 0; s.captures = sv[3] | 0; s.post_shots = sv[4] | 0; s.rerouted = sv[5] | 0;
    this._next_id = out.next_tid | 0; const cm = out.cap_msg | 0; if (cm !== (this._capture_msg.get(g.PLAYER) ?? -1000)) this._capture_msg.set(g.PLAYER, cm);
    if (out.cap_hum) { const ch = F64(out.cap_hum); for (let j = 0; j < ch.length - 1; j += 2) if ((ch[j + 1] | 0) !== (this._capture_msg.get(ch[j] | 0) ?? -1000)) this._capture_msg.set(ch[j] | 0, ch[j + 1] | 0); }
    return true;
  }
}
