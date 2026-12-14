// sim/ai.gd (SimAI): nation and tribe AI. A line-for-line port; dictionaries are Maps where order matters.
import { Link } from "./link.js";
import * as RULES from "./rules.js";
import * as V from "./vec.js";
const f32 = Math.fround, KT = RULES.KIND_TRIBE, KH = RULES.KIND_HUMAN, KN = RULES.KIND_NATION;
const NATION_THINK = 15, NATION_ATTACK_RATE = [[65, 100], [55, 70], [45, 60]], TRIBE_ATTACK_RATE = [40, 79], TRIBE_TRAITOR_ODDS = 3, TRIBE_SKIP_PLAYER_ODDS = 2;
const TRIBE_DELETE_COOLDOWN = 300, TRIBE_DELETE_DELAY = 300, WAR_RATIO = [1.0, 1.0, 1.0], HUMAN_SKIP = [0.75, 0.25, 0.0];
const NUKE_GAP = 1800, NUKE_TARGET_COOL = 600, HUMAN_NUKE_EXTRA = 1200, LATE_WAR_FROM = 12000, LATE_WAR_SPAN = 9000, INVASION_GAP = 150, MOPUP_GAP = 200;
const HUMAN_GRACE_NEAR = 40, HUMAN_GRACE_PER_TILE = 3, HUMAN_GRACE_MAX_EXTRA = 1200;
const NUKE_AGE = [4800, 3600, 2700], NATION_WAR_AGE = 1200, SILO_TOP_RANK = 12, PORT_PER_CITY = 0.75, FACTORY_PER_CITY = 0.75, FACTORY_COASTAL_MULT = 0.33;
const SAM_PER_CITY = [0.15, 0.2, 0.25], SILO_PER_CITY = 0.2, FIRST_SILO_PER_CITY = 0.4, MAX_SILOS = 3;
const PERCEIVED_COST_STEP = { 0: 1.0, 1: 1.0, 2: 1.0, 3: 0.0, 4: 0.3, 5: 1.0 };
const UPGRADE_DENSITY_FULL_TILES = 1500.0, BUILD_ORDER = [1, 2, 4, 5], CROWDED_FULL_TILES_PER_NATION = 7500.0, PORT_FIRST = true, CITIES_BEFORE_SAVING = 3;
const PORT_WATER_FULL_TILES = 3000.0, PORT_RETRY_TICKS = 300, DEFENSE_PER_BORDER = 250, DEFENSE_CAP = 6, DEFENSE_GAP = 600, WARSHIP_FLEET_CAP = 10;
const STRUCT_KINDS = [0, 1, 2, 3, 4, 5, 10, 14, 15], TRIBE_STRUCT_KINDS = [0, 1, 2, 3, 4, 5];
const K_CITY = 0, K_PORT = 1, K_FACTORY = 2, K_DEFENSE = 3, K_SAM = 4, K_SILO = 5, K_ATOM = 7, K_HYDROGEN = 8, K_MIRV = 9, NOVICE_GRACE_MULT = 2;
const clampi = (v, a, b) => (v < a ? a : v > b ? b : v), clampf = clampi, F64 = (u) => new Float64Array(u.buffer, u.byteOffset, u.byteLength >> 3);
const itrunc = Math.trunc;
const count = (m, k) => m.get(k) ?? 0;

export class SimAI {
  constructor(main, rules) {
    this.g = main; this.R = rules; this.st = new Map(); this.attackers_on = new Map(); this.rank = new Map(); this.leader = 0; this.leader_share = 0.0; this.runaway_human = 0;
    this.nuke_cool = new Map(); this.doomed = []; this.last_capitulation = -100000; this._crowded = null; this._body_sizes = new Map(); this._body_src_size = -1; this._ocean_body = -1;
    this.stats = { builds: 0, upgrades: 0, nukes: 0, asks: 0, breaks: 0, capitulations: 0, tribe_boats: 0, deletes: 0, boats: 0 };
    this.sc_list = []; this.sc_count = new Map(); this.sc_tile = new Map(); this.sc_neutral = 0; this.sc_neutral_tile = -1; this.sc_fallout_tile = -1; this._near = [];
    this.INVASION_AGE = 6000; this.MOPUP_AGE = 3000; this.pass_open = false; this._cursor = 2; this.luau_scans = 0;
  }
  setup() {
    const g = this.g; this.st.clear(); this.rank.clear(); this.nuke_cool.clear(); this.doomed = []; this.leader = 0; this.leader_share = 0.0; this.runaway_human = 0; this.last_capitulation = -100000;
    this._crowded = null; this._body_src_size = -1; if (g.sim_naval) this._body_size(0);
    for (const k in this.stats) this.stats[k] = 0;
    for (let id = 2; id < g.nations.length; id++) this.prepare_seat(id);
  }
  prepare_seat(id) {
    if (this.st.has(id)) return; const g = this.g, R = this.R, rng = g.rng;
    const s = {
      aggression: rng.randfRange(0.8, 1.25), naval: rng.randfRange(0.5, 1.5), next_think: id % NATION_THINK, grace_jitter: rng.randiRange(0, RULES.HUMAN_GRACE_JITTER),
      last_ally_ask: rng.randiRange(0, 600), trigger_r: rng.randiRange(50, 59) / 100.0, reserve_r: rng.randiRange(30, 39) / 100.0, expand_r: rng.randiRange(10, 19) / 100.0,
      started: false, tribe_tn: true, next_attack: 0, attack_rate: 0, attack_tick: 0, last_boat: 0, last_nuke: -100000, last_build: 0, crowded_first: false, port_wait: 0,
      last_defense: -100000, last_delete: -1, last_mop: 0, last_inv: 0, coast: -1,
    };
    if (g.kind_of(id) === KT) { const rate = itrunc(rng.randiRange(TRIBE_ATTACK_RATE[0], TRIBE_ATTACK_RATE[1]) * R.ai_rate_mult); s.attack_rate = rate; s.attack_tick = rng.randiRange(0, rate - 1); }
    this.st.set(id, s);
  }
  _troops(id) { return this.g.nations[id].troops; }
  _cap(id) { return Math.max(this.g.troop_cap(id), 1.0); }
  _diff(id = -1) { return id > 0 ? itrunc(this.g.ai_difficulty(id)) : clampi(this.g.diff_i, 0, 2); }
  _ai_nation(id) { return this.g.kind_of(id) === KN || this.g.is_bot(id); }
  _L() { return this.R.legacy_lin; }
  _LA() { return this.R.legacy_lin * this.R.legacy_lin; }
  tribe_answers(id) { const s = this.st.get(id); if (!s) return true; return s.started && s.attack_rate > 0 && this.g.sim_atk.tick % itrunc(s.attack_rate) === itrunc(s.attack_tick); }
  tick() { this.begin_tick(); this.run_slice(0); }
  begin_tick() {
    const g = this.g, t = g.sim_atk.tick;
    if (t % 50 === 0 || this.rank.size === 0) this._update_leader();
    this.attackers_on.clear(); const pairs = new Map();
    for (const a of g.attacks) if (!a.counter && a.t > 0 && this._ai_nation(a.a)) pairs.set(a.a * 4096 + a.t, true);
    for (const bt of g.boats) { const tg = g.owner_map[bt.dest]; if (tg > 0 && g.kind_of(tg) === KH && this._ai_nation(bt.a)) pairs.set(bt.a * 4096 + tg, true); }
    for (const k of pairs.keys()) this.attackers_on.set(k % 4096, count(this.attackers_on, k % 4096) + 1);
    if (this.doomed.length) this._delete_doomed();
    this._cursor = g.is_bot(g.PLAYER) ? 1 : 2; this.pass_open = true;
  }
  run_slice(_deadline) {
    const g = this.g, t = g.sim_atk.tick, total = g.nations.length; let id = this._cursor;
    while (id < total) {
      const cur = id++, n = g.nations[cur];
      if (!n.alive || n.land <= 0 || !this.st.has(cur)) continue;
      if ((cur === g.PLAYER && !g.is_bot(cur)) || n.human) continue;
      const s = this.st.get(cur);
      if (g.kind_of(cur) === KT) {
        if (t % s.attack_rate === s.attack_tick) { if (!s.started) { s.started = true; this.scan_border(cur); this._tribe_send_tn(cur); } else this._think_tribe(cur); }
        continue;
      }
      if (s.next_think > t) continue;
      if (!s.started) { this._first_attack(cur); continue; }
      s.next_think = t + NATION_THINK + g.rng.randiRange(-3, 3);
      this._think_nation(cur);
    }
    this.pass_open = false; return true;
  }
  _update_leader() {
    const g = this.g; let best = 0, bt = 0, second = 0; const ids = [];
    for (let id = 1; id < g.nations.length; id++) { const n = g.nations[id]; if (!n.alive) continue; const land = n.land; if (land > bt) { second = bt; bt = land; best = id; } else if (land > second) second = land; if (land > 0) ids.push(id); }
    this.leader = best; this.leader_share = best > 0 ? this._land_share(best) : 0.0;
    ids.sort((p, q) => g.nations[q].land - g.nations[p].land); // (Godot's sort is not stable: ties may rank differently)
    this.rank.clear(); ids.forEach((id, k) => this.rank.set(id, k + 1));
    this.runaway_human = 0; if (best > 0 && g.kind_of(best) === KH && this.leader_share >= 0.15 && bt >= 1.3 * second) this.runaway_human = best;
  }
  scan_border(id) { this._scan_border(id); }
  _scan_border(id) {
    const g = this.g, R = this.R; this.sc_list = []; this.sc_count.clear(); this.sc_tile.clear(); this.sc_neutral = 0; this.sc_neutral_tile = -1; this.sc_fallout_tile = -1;
    if (id >= g.border.length) return;
    const cap = g.kind_of(id) === KT ? g.border[id].size : Math.ceil(400 * R.legacy_lin);
    if (this._scan_luau(id, g.kind_of(id) === KT ? -1 : cap)) return;
    throw new Error("scan_border: no Luau");
  }
  _ai_luau(fn, args) {
    const g = this.g, lu = g.luau_link; if (!lu.flush(g)) return null; const rg = Link.rngArgs(g);
    const out = lu.call("Core/SimAI", fn, [rg[0], rg[1], ...args]); g.rng.setState(out.rhi, out.rlo);
    const sc = F64(out.sc); for (let k = 0; k < sc.length; k += 3) { const o = sc[k] | 0; this.sc_list.push(o); this.sc_count.set(o, sc[k + 1] | 0); this.sc_tile.set(o, sc[k + 2] | 0); }
    this.sc_neutral = out.nt | 0; this.sc_neutral_tile = out.ntile | 0; this.sc_fallout_tile = out.ftile | 0; return out;
  }
  _scan_luau(id, cap) { if (this._ai_luau("scan", [id, cap]) === null) return false; this.luau_scans++; return true; }
  _above(id, keep) { const troops = this._troops(id); return (troops - keep * this._cap(id)) / Math.max(troops, 1.0); }
  _first_attack(id) {
    const g = this.g, s = this.st.get(id); s.started = true; const r = NATION_ATTACK_RATE[this._diff(id)];
    s.attack_rate = itrunc(g.rng.randiRange(r[0], r[1]) * this.R.ai_rate_mult); s.next_attack = g.sim_atk.tick + g.rng.randiRange(0, s.attack_rate);
    this.scan_border(id); if (this.sc_neutral > 0 && this.sc_neutral_tile >= 0) g.intent_attack(id, this.sc_neutral_tile, 0.5);
  }
  _attack_due(id) { const s = this.st.get(id); if (this.g.sim_atk.tick < s.next_attack) return false; s.next_attack = this.g.sim_atk.tick + s.attack_rate; return true; }
  static _great_powers(a, b) { return (a >= 0.12 && b >= 0.08) || (b >= 0.12 && a >= 0.08); }
  _grudge_of(me, other) { return (this.g.nations[me]["grudge_" + other] ?? -1) > this.g.sim_atk.tick; }
  _hostile(a, b) { return this._grudge_of(a, b) || this._grudge_of(b, a); }
  _spawn_tile(id) { return id === this.g.PLAYER ? this.g.start_tile : (this.g.nations[id].spawn_tile ?? -1); }
  may_attack_human(id, h) { const g = this.g; if (g.kind_of(id) === KT) return g.elapsed >= g.peace && !g.shielded(h); return this._may_attack_human(id, h, g.sim_atk.tick); }
  _may_attack_human(id, h, age) {
    const g = this.g, R = this.R; if (g.elapsed < g.peace) return false; if (g.shielded(h)) return false;
    const d = g.human_difficulty(id); let grace = R.human_grace_ticks(d) + this.st.get(id).grace_jitter; if (g.is_novice_bot(id)) grace *= NOVICE_GRACE_MULT;
    let a = this._spawn_tile(id); if (a < 0) a = this.centre_tile(id); const b = this._spawn_tile(h);
    if (a >= 0 && b >= 0) { const W = g.W, dist = itrunc(V.len([f32((a % W) - (b % W)), f32(((a / W) | 0) - ((b / W) | 0))]) / R.legacy_lin); grace += clampi((dist - HUMAN_GRACE_NEAR) * HUMAN_GRACE_PER_TILE, 0, HUMAN_GRACE_MAX_EXTRA); }
    if (age < grace) return false;
    if (this._ai_nation(id) && count(this.attackers_on, h) >= RULES.MAX_AI_WARS_ON_HUMAN[d]) return false;
    return true;
  }
  _think_nation(id) {
    const g = this.g, s = this.st.get(id), age = g.sim_atk.tick, troops = this._troops(id), fill = troops / this._cap(id);
    this.scan_border(id); if (this._consider_capitulation(id, age)) return;
    const defended = this._defend(id), due = this._attack_due(id); let expanded = false;
    if (due && this.sc_neutral > 0 && this.sc_neutral_tile >= 0) { const send = this._above(id, s.expand_r); if (send * troops >= 1.0) expanded = g.intent_attack(id, this.sc_neutral_tile, send); }
    let warred = false; if (due && !defended && !expanded) warred = this._consider_war(id, fill, age);
    if (due && !warred && !defended && this.sc_neutral === 0 && this.sc_fallout_tile >= 0 && fill >= s.trigger_r) { const send2 = this._above(id, s.reserve_r) * 0.5; if (send2 * troops >= 1.0) g.intent_attack(id, this.sc_fallout_tile, send2); }
    if (g.can_build(id)) this._consider_build(id, age);
    if (due) { this._maybe_spawn_warship(id); this._counter_infestation(id); }
    if (!warred && this.sc_neutral === 0) this._consider_boat(id, age);
    this._consider_mopup(id, age); this._consider_invasion(id, age); this._consider_nuke(id, age); this._consider_diplomacy(id, age);
  }
  _consider_capitulation(id, age) {
    const g = this.g; if (age < RULES.CAPITULATE_AGE || this._land_share(id) >= RULES.CAPITULATE_SHARE) return false;
    const t = g.sim_atk.tick; if (t - this.last_capitulation < RULES.CAPITULATE_GAP) return false; if (t - (g.nations[id].attacked_tick ?? -1000) > 40) return false;
    const mine = this._troops(id) + 1.0;
    for (const a of g.attacks) { if (a.t !== id || g.kind_of(a.a) === KT) continue; if (this._troops(a.a) + a.troops >= RULES.CAPITULATE_RATIO * mine) { this.capitulate(id, a.a); return true; } }
    return false;
  }
  capitulate(loser, winner) {
    const g = this.g; if (loser <= 0 || winner <= 0 || !g.nations[loser].alive || !g.nations[winner].alive) return; if (g.kind_of(loser) === KH) return;
    const nv = g.nations[loser], bb = nv.bb, W = g.W, x0 = Math.max(bb.x, 0), y0 = Math.max(bb.y, 0), x1 = Math.min(bb.x + bb.w, W), y1 = Math.min(bb.y + bb.h, g.H);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; if (g.owner_map[i] === loser) g._set_owner(i, winner); }
    this.last_capitulation = g.sim_atk.tick; nv.killer = winner; this.stats.capitulations++;
    g.notify_each((r) => `${g._nname_to(loser, r)} surrendered to ${g._nname_to(winner, r)}`, "info");
  }
  _defend(id) {
    const g = this.g, n = g.nations[id]; if (g.sim_atk.tick - (n.attacked_tick ?? -1000) > 40) return false; let worst = null;
    for (const a of g.attacks) { if (a.t !== id) continue; const score = this._defense_attack_score(id, a); if (worst === null || score > this._defense_attack_score(id, worst)) worst = a; }
    if (worst === null) return false; const x = worst.a; let tile = -1;
    if (count(this.sc_count, x) > 0) tile = this.sc_tile.get(x); else if (worst.last >= 0 && g.owner_map[worst.last] === x && g._adj_to(worst.last, id)) tile = worst.last;
    if (tile < 0) return false; const mine = this._troops(id);
    if (mine < worst.troops * 1.1 || worst.troops < mine * 0.02) return false;
    if (x === g.PLAYER && !this.may_attack_human(id, x) && g.elapsed < g.peace) return false;
    const ours = g.sim_atk.attack_between(id, x); if (ours !== null && ours.troops >= worst.troops * 0.8) return false;
    return g.intent_attack(id, tile, clampf(worst.troops * 1.25 / Math.max(mine, 1.0), 0.05, 0.4));
  }
  _defense_attack_score(id, attack) {
    const g = this.g; let score = attack.troops;
    if (g.sim_cap && g.sim_cap.has_capital(id) && (attack.last | 0) >= 0) { const tile = g.sim_cap.caps.get(id).tile, last = attack.last, W = g.W; const dx = (last % W) - (tile % W), dy = ((last / W) | 0) - ((tile / W) | 0); if (dx * dx + dy * dy <= 100) score *= 3.0; }
    return score;
  }
  _land_share(id) { return this.g.land_share(id); }
  _consider_war(id, fill, age) {
    const g = this.g, R = this.R, s = this.st.get(id); if (fill < s.reserve_r) return false; if (fill < s.trigger_r && g.rng.randf() >= 0.1) return false;
    const d = this._diff(id), hd = g.human_difficulty(id), mine = this._troops(id), my_share = this._land_share(id); let best = -1, best_s = 0.0; const L = R.legacy_lin;
    for (const p of this.sc_list) {
      if (this.sc_count.get(p) < 2 * L || g.allied(id, p)) continue;
      const pk = g.kind_of(p), at_war = g.sim_atk.attack_between(id, p) !== null;
      if (pk === KH && !at_war && (!this._may_attack_human(id, p, age) || g.rng.randf() < HUMAN_SKIP[hd])) continue;
      let sc = mine / (this._troops(p) + 1.0); sc *= Math.pow(0.6, count(this.attackers_on, p) - (at_war ? 1 : 0));
      if (pk === KT) sc *= 1.5; if (g.is_traitor(p)) sc *= 1.3; if (this._grudge_of(id, p)) sc *= 1.35; if (at_war) sc *= 1.2; if (p === this.runaway_human) sc *= 1.4;
      if (g.sim_cap && g.sim_cap.has_capital(p)) sc *= 1.5;
      if (SimAI._great_powers(my_share, this._land_share(p))) sc *= 1.5;
      sc *= s.aggression * (0.8 + 0.2 * Math.min(this.sc_count.get(p) / (20.0 * L), 1.0));
      if (sc > best_s) { best_s = sc; best = p; }
    }
    const w = clampf((age - LATE_WAR_FROM) / LATE_WAR_SPAN, 0.0, 1.0), need = WAR_RATIO[d] * (1.0 - 0.5 * w);
    if (best < 0 || best_s < need) return false;
    const new_war = g.sim_atk.attack_between(id, best) === null;
    if (new_war && g.sim_atk.count_attacks_by(id, true) >= (my_share >= 0.12 ? 3 : 2)) return false;
    const ratio = this._above(id, s.reserve_r); if (ratio * mine < 1.0) return false;
    if (!new_war) { const ex = g.sim_atk.attack_between(id, best); if (ex !== null && ex.troops > this._troops(best) * 0.8) return false; }
    const ok = g.intent_attack(id, this.sc_tile.get(best), ratio); if (ok && new_war) this.attackers_on.set(best, count(this.attackers_on, best) + 1); return ok;
  }
  _boat_at(id, tile, ratio, max_nodes = 250000) {
    const g = this.g, tg = g.owner_map[tile], ok = g.launch_boat(id, tile, ratio, max_nodes);
    if (ok) { this.stats.boats++; if (tg > 0 && g.kind_of(tg) === KH && g.sim_atk.attack_between(id, tg) === null) this.attackers_on.set(tg, count(this.attackers_on, tg) + 1); }
    return ok;
  }
  _coast_body(t) {
    const g = this.g, body = g.sim_naval.body, N = body.length; if (N !== g.owner_map.length) return 0; const W = g.W, x = t % W;
    if (x > 0 && body[t - 1] > 0) return body[t - 1]; if (x < W - 1 && body[t + 1] > 0) return body[t + 1]; if (t >= W && body[t - W] > 0) return body[t - W]; if (t < N - W && body[t + W] > 0) return body[t + W]; return 0;
  }
  _consider_boat(id, age) {
    const g = this.g, R = this.R, s = this.st.get(id);
    if (age < 600 || g.sim_naval.boats_of(id) >= (this._diff(id) === 2 ? 2 : 1)) return;
    if (g.sim_atk.tick - s.last_boat < itrunc(300.0 / s.naval)) return;
    const home = this.own_coast(id); if (home < 0) return; s.last_boat = g.sim_atk.tick; const water_body = this._coast_body(home), cl = g.sim_naval.coast_list; if (cl.length === 0) return;
    const om = g.owner_map, fo = g.fallout, mine = this._troops(id), L = this._L(), tile_troops = 60.0 * this._LA(), W = g.W, rng = g.rng; let best = -1, best_s = 0.0;
    for (let k = 0; k < 48; k++) {
      const c = cl[rng.randi() % cl.length]; if (this._coast_body(c) !== water_body || fo[c] === 1) continue; const o = om[c]; if (o < 0 || o === id || g.allied(id, o)) continue;
      let sc = 0.0;
      if (o === 0) sc = 3.0;
      else {
        const ratio = mine * 0.3 / (this._troops(o) / Math.max(g.nations[o].land, 1) * tile_troops + 1.0); if (ratio < 1.0) continue;
        if (g.kind_of(o) === KH && g.sim_atk.attack_between(id, o) === null && !this._may_attack_human(id, o, age)) continue;
        sc = 1.0 + Math.min(ratio, 3.0) * 0.3; if (g.kind_of(o) === KT) sc *= 1.4;
      }
      const dist = V.len([f32((home % W) - (c % W)), f32(((home / W) | 0) - ((c / W) | 0))]); sc /= 1.0 + dist / (110.0 * L); if (sc > best_s) { best_s = sc; best = c; }
    }
    if (best >= 0 && best_s > 0.35) this._boat_at(id, best, RULES.BOAT_ATTACK_FRACTION, 12000);
  }
  _consider_invasion(id, age) {
    const g = this.g, s = this.st.get(id); if (age < this.INVASION_AGE || g.sim_atk.tick - s.last_inv < INVASION_GAP) return; s.last_inv = g.sim_atk.tick + g.rng.randiRange(0, 80);
    if (this._land_share(id) < 0.12 || g.sim_naval.boats_of(id) >= g.sim_naval.max_boats(id)) return; const mine = this._troops(id); if (mine < this._cap(id) * 0.3) return; let best = 0, best_s = 0.0;
    for (let p = 1; p < g.nations.length; p++) {
      if (p === id || !g.nations[p].alive || (this.rank.get(p) ?? 999) > 8 || g.allied(id, p) || this._land_share(p) < 0.04) continue; if (count(this.sc_count, p) > 0 || this.own_coast(p) < 0) continue;
      const theirs = this._troops(p) + 1.0; if (mine < 0.7 * theirs) continue; if (g.kind_of(p) === KH && g.sim_atk.attack_between(id, p) === null && !this._may_attack_human(id, p, age)) continue;
      const sc = (mine / theirs) * this._land_share(p) * (this._grudge_of(id, p) ? 1.5 : 1.0); if (sc > best_s) { best_s = sc; best = p; }
    }
    if (best <= 0) return; const cl = g.sim_naval.coast_list; if (cl.length === 0) return;
    for (let k = 0; k < 300; k++) { const c = cl[g.rng.randi() % cl.length]; if (g.owner_map[c] === best && g.fallout[c] === 0) { this._boat_at(id, c, RULES.BOAT_ATTACK_FRACTION); return; } }
  }
  _consider_mopup(id, age) {
    const g = this.g, R = this.R, s = this.st.get(id); if (age < this.MOPUP_AGE || g.sim_atk.tick - s.last_mop < MOPUP_GAP) return; s.last_mop = g.sim_atk.tick + g.rng.randiRange(0, 100);
    if (this._land_share(id) < 0.03 || g.sim_naval.boats_of(id) >= g.sim_naval.max_boats(id)) return; const mine = this._troops(id), LA = this._LA(), small = Math.max(itrunc(600 * LA), itrunc(0.006 * g.land_total));
    const home = this.own_coast(id); if (home < 0) return; let best = 0, best_s = 0.0; const W = g.W;
    for (let p = 1; p < g.nations.length; p++) {
      const np = g.nations[p]; if (p === id || !np.alive || np.land <= 0 || np.land > small || g.allied(id, p)) continue; if (np.troops > 0.2 * mine || this.own_coast(p) < 0) continue;
      if (g.kind_of(p) === KH && g.sim_atk.attack_between(id, p) === null && !this._may_attack_human(id, p, age)) continue;
      let anchor = this._spawn_tile(p); if (anchor < 0) anchor = home;
      let sc = 1.0 / (1.0 + V.len([f32((home % W) - (anchor % W)), f32(((home / W) | 0) - ((anchor / W) | 0))]) / (200.0 * this._L())); if (count(this.sc_count, p) > 0) sc *= 0.3; if (sc > best_s) { best_s = sc; best = p; }
    }
    if (best <= 0) return; const target = this.own_coast(best); if (target < 0) return;
    const need = (this._troops(best) + g.nations[best].land * 60.0 * LA * R.ts) * 1.6; this._boat_at(id, target, clampf(need / Math.max(mine, 1.0), 0.05, RULES.BOAT_ATTACK_FRACTION));
  }
  _consider_nuke(id, age) {
    const g = this.g, s = this.st.get(id), d = this._diff(); if (age < NUKE_AGE[d] || g.elapsed < g.peace || g.owned_count(id, K_SILO) === 0) return;
    if (this._finish_exposed_capital(id, age)) return; const t = g.sim_atk.tick; if (t - s.last_nuke < NUKE_GAP) return;
    const gold = g.nations[id].gold; if (gold < g.nuke_cost(K_ATOM, id)) return; const mine = this._troops(id), LA = this._LA(); let best = 0, best_s = 0.0;
    for (const p of this.sc_list) {
      if (g.allied(id, p) || g.kind_of(p) === KT || g.nations[p].land < 400 * LA || (this.nuke_cool.get(p) ?? 0) > t) continue;
      if (g.kind_of(p) === KH && (age < HUMAN_NUKE_EXTRA || !this._may_attack_human(id, p, age - HUMAN_NUKE_EXTRA))) continue;
      let sc = g.nations[p].land; if (this._grudge_of(id, p)) sc *= 1.6; const at_war = this._grudge_of(id, p) || g.sim_atk.attack_between(id, p) !== null; if (!at_war) continue;
      if (this._troops(p) > mine) sc *= 1.3; if (sc > best_s) { best_s = sc; best = p; }
    }
    for (const p2 of [this.leader, this.runaway_human]) {
      if (p2 <= 0 || p2 === id || g.allied(id, p2) || (this.nuke_cool.get(p2) ?? 0) > t || this._land_share(p2) < 0.25) continue; if (count(this.sc_count, p2) === 0 && !this._grudge_of(id, p2)) continue;
      if (g.kind_of(p2) === KH && !this._may_attack_human(id, p2, age - HUMAN_NUKE_EXTRA)) continue;
      const s2 = g.nations[p2].land * (p2 === this.runaway_human ? 2.0 : 1.2); if (s2 > best_s) { best_s = s2; best = p2; }
    }
    if (best <= 0) return; let kind = K_ATOM;
    if (g.mirv_enabled && gold >= g.nuke_cost(K_MIRV, id) && (best === this.leader || best === this.runaway_human) && this._land_share(best) >= 0.35) kind = K_MIRV;
    else if (gold >= g.nuke_cost(K_HYDROGEN, id) && g.nations[best].land > 2500 * LA) kind = K_HYDROGEN;
    let target = -1; if (g.sim_cap && g.sim_cap.has_capital(best)) { const tile = g.sim_cap.caps.get(best).tile; if (this._nuke_site_safe(id, tile, kind)) target = tile; }
    if (target < 0) target = this._nuke_target(id, best, kind); if (target < 0) return; s.last_nuke = t;
    if (g.launch_nuke(id, kind, target)) { this.stats.nukes++; this.nuke_cool.set(best, t + NUKE_TARGET_COOL); g.nations[id].last_nuke = g.elapsed; if (count(this.sc_count, best) > 0 && this._troops(id) > this._troops(best) * 0.6) g.intent_attack(id, this.sc_tile.get(best), 0.3); }
  }
  _finish_exposed_capital(id, age) {
    const g = this.g; if (!g.sim_cap) return false;
    for (const [foe, capital] of g.sim_cap.caps) {
      if (foe === id || capital.shield || g.allied(id, foe)) continue; if (g.kind_of(foe) === KH && !this._may_attack_human(id, foe, age - HUMAN_NUKE_EXTRA)) continue;
      if (!this._grudge_of(id, foe) && count(this.sc_count, foe) === 0 && g.sim_atk.attack_between(id, foe) === null) continue; let aimed = false;
      for (const m of g.missiles) { const d = m.to; if (m.o === id && itrunc(d[1]) * g.W + itrunc(d[0]) === capital.tile) { aimed = true; break; } }
      if (!aimed && this._nuke_site_safe(id, capital.tile, K_ATOM) && g.launch_nuke(id, K_ATOM, capital.tile)) { this.st.get(id).last_nuke = g.sim_atk.tick; this.stats.nukes++; g.nations[id].last_nuke = g.elapsed; return true; }
    }
    return false;
  }
  _nuke_target(id, p, kind) {
    const g = this.g, cands = [];
    for (const k of [K_CITY, K_SILO, K_FACTORY, K_PORT]) if (g.owned_count(p, k) > 0) { for (const s of g.structs) if (s.o === p && s.k === k) cands.push(s.tile); if (cands.length >= 6) break; }
    if (count(this.sc_count, p) > 0) cands.push(this.sc_tile.get(p)); const spt = this._spawn_tile(p); if (spt >= 0 && g.owner_map[spt] === p) cands.push(spt); if (cands.length === 0) return -1;
    for (let k = 0, n = Math.min(cands.length, 6); k < n; k++) { const c = cands[g.rng.randi() % cands.length]; if (this._nuke_site_safe(id, c, kind)) return c; }
    return -1;
  }
  _nuke_site_safe(id, tile, kind) { if (kind === K_MIRV) return true; const radius = this.g.NUKE_R[kind] ?? 7.0; return this._blast_safe(id, tile, radius + 2.0 * this._L()); }
  _blast_safe(id, c, radius) {
    const g = this.g, W = g.W, H = g.H, cx = c % W, cy = (c / W) | 0, r = itrunc(radius), rng = g.rng; let own = 0, total = 0;
    for (let k = 0; k < 40; k++) { const x = clampi(cx + rng.randiRange(-r, r), 0, W - 1), y = clampi(cy + rng.randiRange(-r, r), 0, H - 1), o = g.owner_map[y * W + x]; if (o <= 0) continue; total++; if (o === id) own++; else if (g.allied(id, o)) return false; }
    return own * 4 <= total;
  }
  _allies_of(id) { const out = []; for (const key of this.g.allies.keys()) { const a = (key / 4096) | 0, b = key % 4096; if (a === id) out.push(b); else if (b === id) out.push(a); } return out; }
  _consider_diplomacy(id, age) {
    const g = this.g, R = this.R, s = this.st.get(id), t = g.sim_atk.tick; if (age < 300 || t - s.last_ally_ask < 600) return; s.last_ally_ask = t + g.rng.randiRange(0, 600);
    const mine = this._troops(id), my_share = this._land_share(id), mine_allies = this._allies_of(id);
    for (const p of mine_allies) {
      const ps = this._land_share(p); let chance = 0.0;
      if (SimAI._great_powers(my_share, ps)) chance = 0.35; else if (my_share >= 0.25 && mine > 2.0 * this._troops(p)) chance = 0.15; else if (mine > 3.0 * this._troops(p) && count(this.sc_count, p) > 0) chance = 0.04 * s.aggression * (0.5 + 0.5 * this._diff(id));
      if (g.kind_of(p) === KH && age < R.human_grace_ticks(g.human_difficulty(id)) * 2) chance *= 0.25;
      if (chance > 0.0 && g.rng.randf() < chance) { g.break_alliance(id, p); this.stats.breaks++; return; }
    }
    if (mine_allies.length >= RULES.AI_MAX_ALLIES || g.rng.randf() > 0.4) return; let best = 0, best_s = 0.0;
    for (const p of this.sc_list) {
      if (g.kind_of(p) === KT || g.allied(id, p) || this._hostile(id, p) || g.has_request(id, p)) continue;
      if (g.is_traitor(p) || g._ally_count(p) >= RULES.AI_MAX_ALLIES + (g.kind_of(p) === KH ? 2 : 0)) continue; if (SimAI._great_powers(my_share, this._land_share(p))) continue;
      let sc = this._troops(p) / Math.max(mine, 1.0) + g.rng.randf() * 0.5; if (g.kind_of(p) === KH) sc += 0.4; if (sc > best_s) { best_s = sc; best = p; }
    }
    if (best > 0 && best_s > 0.6) { if (best === g.PLAYER && g._ally_card_up()) return; if (g.propose_alliance(id, best)) this.stats.asks++; }
  }
  _structs_of(id, k) { const out = []; for (const s of this.g.structs) if (s.o === id && s.k === k) out.push(s); return out; }
  _crowded_map() {
    const g = this.g; if (this._crowded === null) { let nat = 0; for (let id = 2; id < g.nations.length; id++) if (g.kind_of(id) === KN) nat++; const land = g.land_total * this.R.k_area; this._crowded = land > 0 && nat * CROWDED_FULL_TILES_PER_NATION > land; }
    return this._crowded;
  }
  _structure_due(id, kind, cities, age) {
    const g = this.g, d = this._diff(id);
    switch (kind) {
      case K_PORT: return this.own_coast(id) >= 0 && g.owned(id, K_PORT) < itrunc(cities * PORT_PER_CITY);
      case K_FACTORY: { const mult = this.own_coast(id) >= 0 ? FACTORY_COASTAL_MULT : 1.0; return g.owned(id, K_FACTORY) < itrunc(cities * FACTORY_PER_CITY * mult); }
      case K_SAM: return g.owned(id, K_SAM) < itrunc(cities * SAM_PER_CITY[d]) && age > NATION_WAR_AGE;
      case K_SILO: { const silos = g.owned_count(id, K_SILO); return silos < MAX_SILOS && silos < itrunc(cities * (silos === 0 ? FIRST_SILO_PER_CITY : SILO_PER_CITY)) && age > NUKE_AGE[d] - 900 && (this.rank.get(id) ?? 999) <= SILO_TOP_RANK; }
    }
    return false;
  }
  _save_up(id) { const g = this.g; return g.build_data[K_MIRV][2] + RULES.MIRV_COST_STEP * g.mirvs_of(id) + g.build_data[K_HYDROGEN][2]; }
  _spawn_structure(id, kind, cities, threat) {
    const g = this.g, gold = g.nations[id].gold, cost = g.build_cost(id, kind); let perceived = cost;
    if (kind !== K_DEFENSE && cities >= CITIES_BEFORE_SAVING && gold < this._save_up(id)) perceived = cost * (1.0 + (PERCEIVED_COST_STEP[kind] ?? 1.0) * g.owned(id, kind));
    if (gold < perceived) return false;
    if (RULES.UPGRADABLE_UPSTREAM.includes(kind) && g.owned_count(id, kind) > 0) {
      let total = 0; for (const k of STRUCT_KINDS) total += g.owned_count(id, k);
      if (total * UPGRADE_DENSITY_FULL_TILES > g.nations[id].land * this.R.k_area) { const ready = []; for (const s of this._structs_of(id, kind)) if ((s.bt ?? 0.0) <= 0.0) ready.push(s); if (ready.length === 0) return false; return this._upgrade_at(id, ready[g.rng.randi() % ready.length]); }
    }
    const site = this._pick_site(id, kind, threat); return site >= 0 && this._build_at(id, kind, site);
  }
  _build_at(id, kind, site) { const g = this.g, n = g.nations[id], cost = g.build_cost(id, kind); if (n.gold < cost || !this.valid_site(id, kind, site)) return false; n.gold -= cost; g._struct_add(kind, site, id); this.stats.builds++; return true; }
  _upgrade_at(id, s) { const g = this.g, n = g.nations[id], cost = g.build_cost(id, s.k); if (n.gold < cost) return false; n.gold -= cost; g._upgrade_struct(s); this.stats.upgrades++; return true; }
  _consider_build(id, age) {
    const g = this.g, R = this.R, s = this.st.get(id), t = g.sim_atk.tick; if (t - s.last_build < 20) return; if (g.nations[id].gold < 100000.0) return;
    const cities = g.owned(id, K_CITY), threat = this._defense_threat(id);
    if (g.sim_cap && g.sim_cap.has_capital(id)) {
      const tile = g.sim_cap.caps.get(id).tile;
      if (threat > 0 && this._guard_capital(id, K_DEFENSE, tile, Math.min(10.0, R.defense_range))) { s.last_defense = t; s.last_build = t; return; }
      if (age > NATION_WAR_AGE && this._guard_capital(id, K_SAM, tile, Math.min(10.0, R.sam_range(1)))) { s.last_build = t; return; }
    }
    if (cities > 0 && threat > 0 && g.owned_count(id, K_DEFENSE) < this._defense_cap(id) && t - s.last_defense >= DEFENSE_GAP && g.rng.randf() < 0.35) { if (this._spawn_structure(id, K_DEFENSE, cities, threat)) { s.last_build = t; s.last_defense = t; } return; }
    if (!s.crowded_first) {
      const coastal = this.own_coast(id) >= 0;
      if ((coastal && PORT_FIRST) || this._crowded_map()) { const first = coastal ? K_PORT : K_FACTORY; if (g.nations[id].gold >= g.build_cost(id, first)) { s.crowded_first = true; if (this._spawn_structure(id, first, cities, threat)) { s.last_build = t; return; } } }
      else s.crowded_first = true;
    }
    for (const kind of BUILD_ORDER) if (this._structure_due(id, kind, cities, age) && this._spawn_structure(id, kind, cities, threat)) { s.last_build = t; return; }
    if (this._spawn_structure(id, K_CITY, cities, threat)) s.last_build = t;
  }
  _guard_capital(id, kind, tile, radius) { const g = this.g; if (g.nations[id].gold < g.build_cost(id, kind) || this.own_struct_dist2(id, kind, tile, radius) >= 0.0) return false; const site = this.find_site(id, kind, tile, Math.floor(radius / Math.sqrt(2.0)), 16); return site >= 0 && this._build_at(id, kind, site); }
  _defense_cap(id) { const g = this.g; if (g.kind_of(id) === KT) return 1; return clampi(itrunc(g.border[id].size / (DEFENSE_PER_BORDER * this._L())), 1, DEFENSE_CAP); }
  _defense_threat(id) {
    const g = this.g, mine = Math.max(this._troops(id), 1.0), age = g.sim_atk.tick, tribe = g.kind_of(id) === KT, L = this._L(); let best = 0, bs = 0.0;
    for (const p of this.sc_list) {
      if (this.sc_count.get(p) < 6 * L || g.allied(id, p)) continue; const theirs = this._troops(p), attacking = g.sim_atk.attack_between(p, id) !== null; let ok = attacking;
      if (!ok && !tribe) { if ((this._grudge_of(id, p) && theirs > 0.7 * mine) || (age > NATION_WAR_AGE && g.kind_of(p) !== KT && theirs > 1.5 * mine && this.sc_count.get(p) >= 12 * L)) ok = true; }
      if (!ok) continue; const sc = theirs * (attacking ? 2.0 : 1.0); if (sc > bs) { bs = sc; best = p; }
    }
    return best;
  }
  _pick_site(id, kind, threat) {
    const g = this.g, tiles = g.nations[id].land; if (kind === K_PORT) return this._port_site(id); if (kind === K_FACTORY) return this._factory_site(id); if (kind === K_DEFENSE) return this._defense_site(id, threat);
    const L = this._L();
    if (kind === K_SAM) { const cities = this._structs_of(id, K_CITY); if (cities.length) { const s0 = this.find_site(id, kind, cities[g.rng.randi() % cities.length].tile, Math.ceil(8 * L), 16); if (s0 >= 0) return s0; } }
    const spread = clampi(itrunc(Math.sqrt(tiles) * 0.45), Math.ceil(6 * L), Math.ceil(45 * L)); let site = this.find_site(id, kind, this.centre_tile(id), spread, 24);
    if (site < 0) { let a = this._spawn_tile(id); if (a < 0 || g.owner_map[a] !== id) a = this.own_border_tile(id); site = this.find_site(id, kind, a, spread, 12); }
    return site;
  }
  _body_size(b) {
    const body = this.g.sim_naval.body;
    if (this._body_src_size !== body.length) {
      this._body_src_size = body.length; this._body_sizes.clear(); for (const v of body) if (v > 0) this._body_sizes.set(v, count(this._body_sizes, v) + 1);
      let big = 0; this._ocean_body = -1; for (const [k, n] of this._body_sizes) if (n > big) { big = n; this._ocean_body = k; }
    }
    return count(this._body_sizes, b);
  }
  _water_ok(t) { const b = this._coast_body(t); if (b <= 0) return false; const sz = this._body_size(b); return b === this._ocean_body || sz >= PORT_WATER_FULL_TILES / this.R.k_area; }
  _port_site(id) {
    const g = this.g, s = this.st.get(id), t = g.sim_atk.tick; if (t < s.port_wait) return -1; const anchor = this.own_coast(id), L = this._L(), far = Math.ceil(60 * L), mine = this.own_coast_tiles(id, 4096, true); let best = -1, best_d = -1.0;
    for (let i = 0; i < 36; i++) {
      let c = -1; if (i < 16) c = this.find_site(id, K_PORT, anchor, Math.ceil(30 * L), 1); else if (mine.length) { const r = mine[g.rng.randi() % mine.length]; if (this.valid_site(id, K_PORT, r)) c = r; }
      if (c < 0 || !this._water_ok(c)) continue; let dd = this.own_struct_dist2(id, K_PORT, c, far); if (dd < 0.0) dd = far * far + 1.0; if (dd > best_d) { best_d = dd; best = c; }
    }
    if (best < 0) s.port_wait = t + PORT_RETRY_TICKS; return best;
  }
  _factory_site(id) {
    const g = this.g, hubs = this._structs_of(id, K_CITY).concat(this._structs_of(id, K_PORT)); if (hubs.length === 0) return -1;
    for (let k = 0, n = Math.min(hubs.length, 4); k < n; k++) { const h = hubs[g.rng.randi() % hubs.length], site = this.find_site(id, K_FACTORY, h.tile, Math.ceil(this.R.struct_min_dist) + Math.ceil(3 * this._L()), 14); if (site >= 0) return site; }
    return -1;
  }
  _defense_site(id, threat) {
    if (threat <= 0 || count(this.sc_count, threat) <= 0) return -1; const contact = this.sc_tile.get(threat), r = this.R.defense_range, near = Math.ceil(4 * this._L());
    for (let k = 0; k < 16; k++) { const c = this.find_site(id, K_DEFENSE, contact, near, 1); if (c >= 0 && this.own_struct_dist2(id, K_DEFENSE, c, r) < 0.0) return c; }
    return -1;
  }
  find_site(id, kind, anchor, radius, tries) {
    if (anchor < 0) return -1; const g = this.g, W = g.W, H = g.H, cx = anchor % W, cy = (anchor / W) | 0, coast_r = Math.ceil(4 * this._L()), rng = g.rng;
    for (let k = 0; k < tries; k++) {
      const x = clampi(cx + rng.randiRange(-radius, radius), 0, W - 1), y = clampi(cy + rng.randiRange(-radius, radius), 0, H - 1); let t = y * W + x;
      if (kind === K_PORT) { t = this._nearest_coast(id, t, coast_r); if (t < 0) continue; }
      if (this.valid_site(id, kind, t)) return t;
    }
    return -1;
  }
  valid_site(id, kind, t) {
    const g = this.g; if (t < 0 || t >= g.owner_map.length || g.owner_map[t] !== id) return false; if (kind === K_PORT && !g._coastal(t)) return false;
    const W = g.W, md = this.R.struct_min_dist, md2 = md * md, tx = t % W, ty = (t / W) | 0;
    for (const s of g.structs) { const dx = (s.tile % W) - tx, dy = ((s.tile / W) | 0) - ty; if (dx * dx + dy * dy < md2) return false; }
    return true;
  }
  own_struct_dist2(id, kind, t, r) {
    const g = this.g, W = g.W; let best = -1.0; const rr = r * r;
    for (const s of g.structs) { if (s.o !== id || s.k !== kind) continue; const dx = (s.tile % W) - (t % W), dy = ((s.tile / W) | 0) - ((t / W) | 0), d = dx * dx + dy * dy; if (d <= rr && (best < 0.0 || d < best)) best = d; }
    return best;
  }
  _nearest_coast(id, t, r) {
    const g = this.g, W = g.W, H = g.H, cx = t % W, cy = (t / W) | 0; let best = -1, bd = 1 << 30;
    for (let y = Math.max(0, cy - r); y < Math.min(H, cy + r + 1); y++) for (let x = Math.max(0, cx - r); x < Math.min(W, cx + r + 1); x++) { const c = y * W + x; if (g.owner_map[c] !== id || !g._coastal(c)) continue; const d = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  centre_tile(id) {
    const g = this.g, n = g.nations[id]; if (n.land <= 0) return -1; const W = g.W, H = g.H;
    const cx = clampi(itrunc(Math.floor(n.sx / n.land + 0.5)), 0, W - 1), cy = clampi(itrunc(Math.floor(n.sy / n.land + 0.5)), 0, H - 1), c = cy * W + cx; if (g.owner_map[c] === id) return c;
    const rmax = Math.max(39, Math.ceil(40.0 / this.R.k_lin));
    for (let r = 1; r <= rmax; r++) for (let dy = -r; dy <= r; dy++) { const y = cy + dy; if (y < 0 || y >= H) continue; const step = Math.abs(dy) === r ? 1 : 2 * r; for (let dx = -r; dx <= r; dx += step) { const x = cx + dx; if (x >= 0 && x < W && g.owner_map[y * W + x] === id) return y * W + x; } }
    return this.own_border_tile(id);
  }
  own_border_tile(id) { const g = this.g; if (id >= g.border.length) return -1; for (const t of g.border[id].keys()) return t; return -1; }
  own_coast(id) {
    const g = this.g, s = this.st.get(id); if (s) { const c = s.coast; if (c >= 0 && g.owner_map[c] === id) return c; } let found = -1;
    if (id < g.border.length) { const lt = this._coast_luau(id, 1); if (lt.length) found = lt[0] | 0; }
    if (s) s.coast = found; return found;
  }
  own_coast_tiles(id, cap = 1 << 30, water_ok = false) {
    const g = this.g, out = []; if (id >= g.border.length) return out;
    if (!water_ok) { const lt = this._coast_luau(id, cap); for (const t of lt) out.push(t | 0); return out; }
    for (const t of g.border[id].keys()) if (g._coastal(t) && (!water_ok || this._water_ok(t))) { out.push(t); if (out.length >= cap) break; }
    return out;
  }
  _coast_luau(id, cap) { const g = this.g, lu = g.luau_link; lu.flush(g); const out = lu.call("Core/SimAI", "coast", [id, Math.min(cap, 1 << 30)]); return F64(out.t); }
  _maybe_spawn_warship(id) {
    const g = this.g, R = this.R; if (g.rng.randi() % 50 !== 0 || g._count_ws(id) > 0 || g.nations[id].gold <= g.build_cost(id, 6)) return;
    const ports = []; for (const s of this._structs_of(id, K_PORT)) if ((s.bt ?? 0.0) <= 0.0) ports.push(s); if (ports.length === 0) return;
    const sea = g._ai_sea_tile_near(ports[g.rng.randi() % ports.length].tile, 250.0 / R.k_lin);
    if (sea >= 0) { const c6 = g.build_cost(id, 6); if (g.spawn_warship(id, sea)) g.nations[id].gold -= c6; }
  }
  _counter_infestation(id) {
    const g = this.g; if (this._diff(id) < 2 || g.warships.length <= WARSHIP_FLEET_CAP || g._count_ws(id) >= WARSHIP_FLEET_CAP) return; const c6 = g.build_cost(id, 6);
    if (g.nations[id].gold < c6 || g.owned(id, K_PORT) <= 0) return; let richer = 0;
    for (let p = 1; p < g.nations.length; p++) if (p !== id && g.nations[p].alive && g.kind_of(p) !== KH && g.nations[p].gold > g.nations[id].gold) { richer++; if (richer >= 3) return; }
    for (let p = 1; p < g.nations.length; p++) {
      if (p === id || !g.nations[p].alive || g.allied(id, p) || g._count_ws(p) <= WARSHIP_FLEET_CAP) continue; const theirs = g.warships.filter((w) => w.o === p); if (theirs.length === 0) continue;
      const tw = theirs[g.rng.randi() % theirs.length], pos = tw.pos, tt = itrunc(pos[1]) * g.W + itrunc(pos[0]);
      if (g.owner_map[tt] === g.WATER && g.spawn_warship(id, tt)) g.nations[id].gold -= c6; else g._ai_move_nearest_warship(id, tt); return;
    }
  }
  _think_tribe(id) {
    const g = this.g, s = this.st.get(id), tn_near = this._tribe_nearby(id); this._tribe_delete_next(id); const traitor = this._tribe_traitor(id);
    if (traitor > 0 && g.rng.randiRange(1, TRIBE_TRAITOR_ODDS) === 1 && this._tribe_send(id, traitor)) return;
    if (s.tribe_tn) { if (tn_near) { if (this._tribe_send_tn(id)) return; } else s.tribe_tn = false; }
    this._tribe_attack_random(id);
  }
  _tribe_nearby(id) {
    const g = this.g, R = this.R, every = Math.max(1, itrunc(Math.floor(10.0 / R.k_lin + 0.5))), dist = Math.max(2, itrunc(Math.floor(5.0 / R.k_lin + 0.5)));
    const lt = this._near_luau(id, every, dist); if (lt >= 0) return lt === 1; throw new Error("tribe_nearby: no Luau");
  }
  _near_luau(id, every, dist) {
    const g = this.g; if (id >= g.border.length) return -1; this.sc_list = []; this.sc_count.clear(); this.sc_tile.clear(); this.sc_neutral = 0; this.sc_neutral_tile = -1; this.sc_fallout_tile = -1;
    const out = this._ai_luau("near", [id, every, dist]); if (out === null) return -1; this._near = this.sc_list.slice(); if (this.sc_neutral > 0) this._near.push(0);
    for (const o of F64(out.ex)) this._near.push(o | 0); return out.tn | 0;
  }
  _tribe_traitor(id) { const g = this.g, pick = []; for (const p of this._near) if (p > 0 && g.is_traitor(p) && !g.allied(id, p)) pick.push(p); if (pick.length === 0) return 0; return pick[g.rng.randiRange(0, pick.length - 1)]; }
  _tribe_incoming(id) { const g = this.g; let best = 0, most = 0.0; for (const a of g.attacks) { if (a.t !== id || a.troops <= most || !g.nations[a.a].alive || g.allied(id, a.a)) continue; most = a.troops; best = a.a; } return best; }
  _tribe_attack_random(id) {
    const g = this.g, s = this.st.get(id); if (this._troops(id) / this._cap(id) < s.trigger_r) return;
    const attacker = this._tribe_incoming(id); if (attacker > 0 && this._tribe_send(id, attacker)) return;
    const traitor = this._tribe_traitor(id); if (traitor > 0 && g.rng.randiRange(1, TRIBE_TRAITOR_ODDS) === 1 && this._tribe_send(id, traitor)) return;
    const rng = g.rng, near = this._near; for (let i = near.length - 1; i > 0; i--) { const j = rng.randiRange(0, i); const tmp = near[i]; near[i] = near[j]; near[j] = tmp; }
    for (const p of near) { if (p === 0 || g.allied(id, p)) continue; if (g.kind_of(p) !== KT && rng.randiRange(1, TRIBE_SKIP_PLAYER_ODDS) === 1) continue; if (p === g.PLAYER && g.elapsed < g.peace) continue; if (this._tribe_send(id, p)) return; }
  }
  _holds_structures(p) { for (const k of TRIBE_STRUCT_KINDS) if (this.g.owned_count(p, k) > 0) return true; return false; }
  _tribe_send(id, p) {
    const g = this.g;
    if (count(this.sc_count, p) > 0) { const s = this.st.get(id), keep = (g.kind_of(p) === KT && this._holds_structures(p)) ? s.expand_r : s.reserve_r, troops = this._troops(id) - this._cap(id) * keep; if (troops < 1.0) return false; return g.intent_attack(id, this.sc_tile.get(p), troops / Math.max(this._troops(id), 1.0)); }
    if (p === g.PLAYER && g.elapsed < g.peace) return false; return this._tribe_boat(id, p);
  }
  _tribe_send_tn(id) {
    const g = this.g, tile = this.sc_neutral_tile >= 0 ? this.sc_neutral_tile : this.sc_fallout_tile;
    if (tile >= 0) { const troops = this._troops(id) - this._cap(id) * this.st.get(id).expand_r; if (troops < 1.0) return false; return g.intent_attack(id, tile, troops / Math.max(this._troops(id), 1.0)); }
    return this._tribe_boat_tn(id);
  }
  _tribe_boat_tn(id) {
    const g = this.g, R = this.R; if (g.sim_naval.boats_of(id) >= g.sim_naval.max_boats(id)) return false; const coasts = this.own_coast_tiles(id); if (coasts.length === 0) return false;
    const every = Math.max(1, itrunc(Math.floor(10.0 / R.k_lin + 0.5))), dist = Math.max(2, itrunc(Math.floor(5.0 / R.k_lin + 0.5))), W = g.W, H = g.H, om = g.owner_map, fo = g.fallout; let k = 0;
    for (const c of coasts) {
      k++; if ((k - 1) % every !== 0) continue; const x = c % W, y = (c / W) | 0;
      for (const dd of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const x1 = x + dd[0], y1 = y + dd[1]; if (x1 < 0 || x1 >= W || y1 < 0 || y1 >= H || om[y1 * W + x1] !== g.WATER) continue;
        const nx = x + dd[0] * dist, ny = y + dd[1] * dist; if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue; const n = ny * W + nx; if (om[n] !== 0 || fo[n] === 1) continue;
        let shore = -1; for (let s = 2; s <= dist; s++) { const t = (y + dd[1] * s) * W + x + dd[0] * s; if (om[t] !== g.WATER) { shore = t; break; } }
        if (shore < 0 || om[shore] !== 0 || fo[shore] === 1) continue; if (this._troops(id) / 5.0 < 1.0) return false;
        if (g.launch_boat(id, shore, RULES.BOAT_ATTACK_FRACTION, 12000)) { this.stats.tribe_boats++; return true; }
      }
    }
    return false;
  }
  _closest_two(xs, ys) {
    if (xs.length === 0 || ys.length === 0) return -1; const g = this.g, W = g.W, N = g.owner_map.length, num = (a, b) => a - b;
    const kx = xs.map((a) => (a % W) * N + a).sort(num), ky = ys.map((b) => (b % W) * N + b).sort(num); let i = 0, j = 0; const nx = kx.length, ny = ky.length; let best = 1 << 30, result = ky[0] % N;
    while (i < nx && j < ny) { const a = kx[i] % N, b = ky[j] % N, ax = a % W, bx = b % W, d = Math.abs(ax - bx) + Math.abs(((a / W) | 0) - ((b / W) | 0)); if (d < best) { best = d; result = b; } if (i !== nx - 1 && (j === ny - 1 || ax < bx)) i++; else j++; }
    return result;
  }
  _tribe_boat(id, p) {
    const g = this.g; if (g.sim_naval.boats_of(id) >= g.sim_naval.max_boats(id)) return false; const mine = this.own_coast_tiles(id); if (mine.length === 0) return false;
    const theirs = this.own_coast_tiles(p, 8192), dst = this._closest_two(mine, theirs); if (dst < 0) return false;
    const ok = g.launch_boat(id, dst, RULES.BOAT_ATTACK_FRACTION, 12000); if (ok) this.stats.tribe_boats++; return ok;
  }
  _tribe_delete_next(id) {
    const g = this.g, s = this.st.get(id), t = g.sim_atk.tick; if (t - s.last_delete < TRIBE_DELETE_COOLDOWN || !this._holds_structures(id)) return; let first = null;
    for (const x of g.structs) if (x.o === id && (x.delete_at ?? 0) === 0) { first = x; break; } if (first === null) return;
    s.last_delete = t; first.delete_at = t + TRIBE_DELETE_DELAY; first.delete_by = id; this.doomed.push(first);
  }
  _delete_doomed() {
    const g = this.g, keep = [], t = g.sim_atk.tick;
    for (const x of this.doomed) { if (g.struct_at.get(x.tile) !== x) continue; if (x.o !== (x.delete_by ?? -1)) { x.delete_at = 0; continue; } if (t > x.delete_at) { g._struct_remove(x); this.stats.deletes++; } else keep.push(x); }
    this.doomed = keep;
  }
}
