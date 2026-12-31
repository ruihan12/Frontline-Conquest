// The game-side host logic the sim needs (game/state.gd, diplomacy.gd, economy.gd, nukes.gd, navy.gd, bot_ai.gd, rails.gd glue, the tick of audio.gd):
// installed on Match.prototype. Sounds, notes, floats and every other client effect are no-ops here (the viewer draws from events).
import * as BotNames from "./bot_names.js";
import * as RULES from "./rules.js";
import * as COLORS from "./colors.js";
import * as V from "./vec.js";
import { Link } from "./link.js";
import { RULE_FIELDS } from "./sim_attacks.js";
import { REASONS } from "./sim_structures.js";
const f32 = Math.fround, KT = RULES.KIND_TRIBE, KH = RULES.KIND_HUMAN, KN = RULES.KIND_NATION, WATER = -1, NOVICE_SKILL = 0, SMART_SKILL = 1, itrunc = Math.trunc;
const F64 = (u) => new Float64Array(u.buffer, u.byteOffset, u.byteLength >> 3);
const clampf = (v, a, b) => (v < a ? a : v > b ? b : v), clampi = clampf;
const DONATE_CD = 50.0, GOLD_DONATE_MIN = 1000.0, EXTEND_RETRY = [[65, 100], [55, 70], [45, 60]], AI_ACCEPT_BIAS = [0.1, 0.0, -0.15];
const ICBM_FEE_PCT = 0.10, ICBM_EVADE_P = 0.20, NUKE_SPEED_X = 0.9, ICBM_SPEED_X = 1.2, ICBM_CD_X = 0.8;
export const NUKES = [7, 8, 9, 11, 12, 18];
export const BUILD_DATA = [["1", "City", 125e3], ["2", "Port", 125e3], ["3", "Factory", 125e3], ["4", "Defense Post", 50e3], ["5", "SAM Launcher", 1.5e6], ["6", "Missile Silo", 1e6], ["7", "Warship", 250e3],
  ["8", "Atom Bomb", 750e3], ["9", "Hydrogen Bomb", 5e6], ["0", "MIRV", 25e6], ["", "Artillery", 150e3], ["", "Mega Nuke", 2.5e6], ["", "MRV", 3.75e6], ["", "Reinforcements", 100e3],
  ["", "Airfield", 500e3], ["", "Railgun", 2.5e6], ["I", "ICBM", 0.0], ["", "Bunker", 500e3], ["", "EMP", 1.5e6]];
const erase = (list, x) => { const i = list.indexOf(x); if (i >= 0) list.splice(i, 1); };
const noop = () => {};

export const hostProps = {
  initHost() {
    Object.assign(this, {
      TS: 2.0, PLAYER: 1, WATER, NEUTRAL: 0, AI_MAX_ALLIES: RULES.AI_MAX_ALLIES, build_data: BUILD_DATA, boat_speed: 1.0, warship_speed: 1.0, boat_uid: 0, team_mode: false,
      luau_dirty: [], luau_fdirty: [], luau_rec: false, luau_frec: false, sim_epoch: this.sim_epoch || 0, net_remote: false, net_humans: new Set([1]), net_fdirty: [], net_dirty: [], mirv_enabled: true, icbm_mode: false,
      allies: new Map(), ally_ext: new Map(), ally_extensions: [], traitor: new Map(), embargoes: new Map(), trade_war: new Map(), ally_requests: new Map(), ally_req_last: new Map(), ally_replies: [],
      bonus_acc: new Map(), bonus_rate: new Map(), def_posts: new Map(), def_r2: new Map(), def_lv: new Map(), missiles: [], warships: [], traders: [], trains: [], shells: [],
      path_cache: new Map(), path_fail: new Map(), _sv: 0, _oc_ver: -1, _oc_lvl: new Map(), _oc_cnt: new Map(), _own_sv: new Map(), _rail_sv: 0, rail_cache: new Map(), _rail_nb_cache: new Map(),
      _rail_calc_left: 40, _rail_bfs_left: 40, _rail_frame: 0, _rail_pending: false, fallout_count: 0, fallout_t: new Float32Array(0), fallout_hot: new Map(), capital_knockouts: new Map(), ruins: new Map(), /* CUSTOM (owner 2026-12-22): tile -> [kind, level] a fallen nation left; whoever takes the tile gets the structure */ nuke_queue: [],
      _ai_place_budget: 0, RAIL_KINDS: [0, 1, 2], NUKE_R: {}, _nuke_r_k: -1.0, stats: { peak: 0.0, maxtroops: 0.0, elims: 0, conq: 0, peak_tiles: 0 }, _kind_cache: new Int32Array(0), nations_ver: 0,
      sim_cap: null, tile_pop: [], tile_pop_avg: 1.0, supply_on: false, _fp: {}, ally_card_vis: false,
    });
  },
  emit_nothing: noop,
  // the host (src/host/server.js) listens: notes and sounds for the one person here (nation 1)
  sfx(key, vol = 0.0, pitch = -1.0, to = 1) { if (this.net_humans.has(to)) this.emit("sfx", key, vol, pitch, to); },
  sfx_to(to, key, vol = 0.0, pitch = -1.0) { if (this.net_humans.has(to)) this.emit("sfx", key, vol, pitch, to); },
  notify(text, kind = "info") { this.emit("note", text, kind); },
  notify_to(to, text, kind = "info") { if (this.net_humans.has(to)) this.emit("note", text, kind, to); },
  notify_each(fn, kind = "info", except = []) { for (const h of this.net_humans) if (!except.includes(h)) this.notify_to(h, fn(h), kind); }, // (game/state.gd: everybody but those named)
  add_float: noop, _viewer_event(e, to) { this.emit("viewer", e, to); }, _repaint: noop, _fx_shake_at: noop,
  // (game/economy.gd _on_conquest; upstream SimAttacks._annex: a person told when land is left after the fall)
  _on_conquest(victim, by) { if (this.nations[victim].land > 0 && (victim === this.PLAYER || this.is_net_human(victim))) this.notify_to(victim, `${this._nname_to(by, victim)} has conquered your nation`, "bad"); },
  shield_text(id, to = 1) { const s = Math.max(1, Math.ceil(((this.shield_until.get(id) | 0) - this.sim_atk.tick) / 10.0)); return `${this._nname_to(id, to)} has a spawn shield for ${s} s`; },
  listeners() { const o = [this.PLAYER]; for (const id of this.net_humans) if (id !== this.PLAYER) o.push(id); return o; }, // (net/mp_host: every person in a hosted match, the host's own nation first)
  _nname_to(id, to) { if (id === to) return "You"; if (id <= 0) return "the wilds"; return String(this.nations[id].name); },
  _nname(id) { return this._nname_to(id, this.PLAYER); },
  con_on() { return false }, is_net_human(id) { return id > 1 && this.net_humans.has(id); }, rapid_reload() { return false },
  // ---- kinds
  kind_of(id) {
    if (id < this._kind_cache.length) return this._kind_cache[id];
    if (id === this.PLAYER) return KH; const n = this.nations[id]; if (id > 0 && id < this.nations.length) { if (n.bot) return KH; if (n.human) return KH; if (n.prot) return KN; } return KT;
  },
  kindCache(nn) { const kc = new Int32Array(nn); for (let id = 0; id < nn; id++) kc[id] = this.kind_of(id); return kc; },
  _rebuild_kind_cache() { this._kind_cache = new Int32Array(0); this._kind_cache = this.kindCache(this.nations.length); this.nations_ver++; },
  is_bot(id) { return id > 0 && id < this.nations.length && !!this.nations[id].bot; },
  is_novice_bot(id) { return this.is_bot(id) && (this.nations[id].skill ?? -1) === NOVICE_SKILL; },
  ai_difficulty(id) { if (id > 0 && id < this.nations.length) { const s = this.nations[id].skill ?? -1; if (s >= 0) return s; } return clampi(this.diff_i, 0, 2); },
  human_difficulty(id) { const d = this.ai_difficulty(id); if (this.is_bot(id) && !this.is_novice_bot(id)) return Math.min(d, RULES.SMART_VS_PLAYERS); return d; },
  troop_kind(id) { return this.is_novice_bot(id) ? KN : this.kind_of(id); },
  troop_diff(id) { return this.is_novice_bot(id) ? NOVICE_SKILL : this.diff_i; },
  is_prot(id) { return id > 0 && id < this.nations.length && (!!this.nations[id].prot || !!this.nations[id].bot); },
  can_build(id) { return id === this.PLAYER || this.is_prot(id) || this.is_net_human(id); },
  shielded(id) { return id > 0 && this.sim_atk !== null && (this.shield_until.get(id) ?? 0) > this.sim_atk.tick; },
  // `smart`: plays at SMART_SKILL with human troop numbers; otherwise a novice (game/nations.gd add_bot_player; the bot's flag and skin are cosmetics the sim never reads)
  start_troops_of(id) { return this.is_novice_bot(id) ? this.sim_rules.start_troops(KN, NOVICE_SKILL) : this.sim_rules.start_troops(RULES.KIND_HUMAN, this.diff_i); },
  add_bot_player(nm, smart) {
    const rng = this.rng, col = COLORS.fromHsv(rng.randf(), rng.randfRange(0.55, 0.85), rng.randfRange(0.8, 0.95));
    const id = this._new_nation(nm, col, true), n = this.nations[id];
    n.bot = true; n.cflag = ""; n.cskin = ""; n.skill = smart ? SMART_SKILL : NOVICE_SKILL; n.troops = this.start_troops_of(id);
    const t = this._random_start();
    if (t >= 0) { this._claim_disc(id, t, this.sim_rules.spawn_radius); this._spawn_note(t); n.spawn_tile = t; } else n.alive = false;
    return id;
  },
  add_bot_players(n, names = []) {
    const smart = new Set(); let left = Math.min(this.smart_bots, n);
    for (let k = 1; k <= n; k++) if (left > 0 && this.rng.randi() % (n - k + 1) < left) { smart.add(k); left--; }
    if (!names.length) { const taken = new Set(); for (const nn of this.nations) if (nn && nn.name !== undefined) taken.add(nn.name); names = BotNames.many(n, () => this.rng.randf(), taken); }
    const out = []; for (let k = 1; k <= n; k++) out.push(this.add_bot_player(k - 1 < names.length ? names[k - 1] : "Player" + (1000 + k), smart.has(k)));
    return out;
  },
  is_solo() { for (let id = 2; id < this.nations.length; id++) if (this.is_bot(id)) return false; return true; },
  begin_shields() {
    this.sim_cap = new (this._CapitalsC)(this); this.sim_cap.begin(); this.shield_until.clear(); if (this.is_solo() || !this.sim_atk) return;
    for (let id = 1; id < this.nations.length; id++) if (this.nations[id].alive && this.kind_of(id) === KH) this.shield_until.set(id, this.sim_atk.tick + RULES.SPAWN_SHIELD_TICKS);
  },
  land_share(id) { if (id <= 0 || id >= this.nations.length) return 0.0; return RULES.land_share(this.nations[id].land | 0, this.land_total); },
  mirvs_of(o) { return o >= 0 && o < this.nations.length ? (this.nations[o].mirvs | 0) : 0; },
  count_mirv(o) { if (o >= 0 && o < this.nations.length) this.nations[o].mirvs = this.mirvs_of(o) + 1; },
  // ---- structures
  _oc_rebuild() { this._oc_ver = this._sv; this._oc_lvl.clear(); this._oc_cnt.clear(); for (const st of this.structs) { const key = st.o * 64 + st.k; this._oc_lvl.set(key, (this._oc_lvl.get(key) ?? 0) + (st.level ?? 1)); this._oc_cnt.set(key, (this._oc_cnt.get(key) ?? 0) + 1); } },
  owned(id, k) { if (this._oc_ver !== this._sv || this._oc_ver < 0) this._oc_rebuild(); return this._oc_lvl.get(id * 64 + k) ?? 0; },
  owned_count(id, k) { if (this._oc_ver !== this._sv || this._oc_ver < 0) this._oc_rebuild(); return this._oc_cnt.get(id * 64 + k) ?? 0; },
  troop_cap(id) { return this.sim_rules.max_troops(this.troop_kind(id), this.nations[id].land, this.owned(id, 0), this.troop_diff(id)); },
  _count_ws(o) { let c = 0; for (const ws of this.warships) if (ws.o === o) c++; return c; },
  note_bonus(id, amount) { if (id <= 0 || id >= this.nations.length || !this.nations[id].alive) return; this.bonus_acc.set(id, (this.bonus_acc.get(id) ?? 0.0) + amount); },
  _bonus_second() {
    for (let id = 1; id < this.nations.length; id++) { if (!this.nations[id].alive) continue; const r = (this.bonus_rate.get(id) ?? 0.0) * 0.9 + (this.bonus_acc.get(id) ?? 0.0) * 0.1; if (r < 1e-6) this.bonus_rate.delete(id); else this.bonus_rate.set(id, r); }
    this.bonus_acc.clear();
  },
  build_cost(id, k) {
    const base = BUILD_DATA[k][2]; if (NUKES.includes(k)) return this.nuke_cost(k, id); if (k === 13) return base;
    const rw = { 0: "city", 3: "defense", 4: "sam", 5: "silo", 10: "artillery", 14: "airfield", 15: "railgun", 17: "bunker" };
    if (k === 1 || k === 2) return RULES.build_cost("port", this.owned(id, 1) + this.owned(id, 2));
    if (k === 6) return RULES.build_cost("warship", this._count_ws(id));
    if (k === 0 && this.sim_cap && this.sim_cap.has_capital(id)) return RULES.build_cost("city", Math.max(0, this.owned(id, 0) - 1));
    if (rw[k] !== undefined) return RULES.build_cost(rw[k], this.owned(id, k));
    return base * (1.0 + this.owned(id, k) * 0.5);
  },
  _rebuild_def_posts() {
    this.def_posts.clear(); this.def_r2.clear(); this.def_lv.clear(); const r = this.sim_rules.defense_range;
    for (const st of this.structs) if (st.k === 3 && (st.bt ?? 0.0) <= 0.0) {
      if (!this.def_posts.has(st.o)) { this.def_posts.set(st.o, []); this.def_r2.set(st.o, []); this.def_lv.set(st.o, []); }
      this.def_posts.get(st.o).push(st.tile); const lv = st.level ?? 1; this.def_lv.get(st.o).push(lv); const rr = r * RULES.defense_range_mult(lv); this.def_r2.get(st.o).push(rr * rr);
    }
  },
  _struct_add(k, tile, o) {
    const dur = ({ 0: 2.0, 1: 5.0, 2: 2.0, 3: 5.0, 4: 30.0, 5: 10.0, 10: 8.0, 14: 10.0, 15: 15.0, 17: 12.0 })[k] ?? 2.0, init_cd = 0.0;
    const st = { k, tile, o, level: 1, hits: 0, cd: init_cd, cmax: Math.max(1.0, init_cd), shots: [], bt: dur, bmax: Math.max(0.1, dur), trucks: 0, last_spawn: -1000 };
    st.hp = this.sim_ars ? this.sim_ars.struct_hp_full(st) : 1000;
    this.structs.push(st); this.struct_at.set(tile, st); this._sv++; this._own_sv.set(o, (this._own_sv.get(o) ?? 0) + 1); if (this.RAIL_KINDS.includes(k)) this._rail_sv++;
  },
  _upgrade_struct(st) {
    if ((st.level ?? 1) >= RULES.LEVEL_CAP) return; st.level = (st.level ?? 1) + 1; this._sv++; if (st.k === 4) st.up_tick = this.sim_atk.tick;
    if (RULES.SLOT_KINDS.includes(st.k)) { const shots = st.shots ?? []; shots.push(this.sim_atk.tick); st.shots = shots; }
  },
  _struct_remove(st) {
    erase(this.structs, st); this.struct_at.delete(st.tile); this._sv++; this._own_sv.set(st.o, (this._own_sv.get(st.o) ?? 0) + 1); if (this.RAIL_KINDS.includes(st.k)) this._rail_sv++;
  },
  /** CUSTOM (owner 2026-12-22): a fallen nation's structure, claimed by whoever took its tile (sim_capitals.js _wipe) */
  _claim_ruin(i, o) {
    const ru = this.ruins.get(i); this.ruins.delete(i); if (this.struct_at.has(i)) return;
    this._struct_add(ru[0], i, o); const cs = this.struct_at.get(i); cs.bt = 0.0; cs.level = ru[1]; cs.hp = this.sim_ars ? this.sim_ars.struct_hp_full(cs) : 1000;
    const nm = BUILD_DATA[cs.k][1] + (cs.level > 1 ? ` Lv${cs.level}` : ""); this.notify_to(o, `Claimed a ${nm}!`, "good"); if (o === 1) this.add_float && this.add_float(i, "Captured");
  },
  _struct_owner(i, old, o) {
    const st = this.struct_at.get(i);
    if (o === 1 && old > 1) this.sfx("ka_ching");
    if (o > 0 && o !== old) { const nm = BUILD_DATA[st.k][1] + ((st.level ?? 1) > 1 ? ` Lv${st.level}` : ""); this.notify_to(o, `Captured ${nm} from ${this._nname_to(old, o)}!`, "good"); if (old > 0) this.notify_to(old, `${this._nname_to(o, old)} captured your ${nm}!`, "bad"); }
    if (o > 0 && o !== old) { this._own_sv.set(st.o, (this._own_sv.get(st.o) ?? 0) + 1); st.o = o; this._sv++; this._own_sv.set(o, (this._own_sv.get(o) ?? 0) + 1); st.hits = 0; }
    else if (o <= 0) this._struct_remove(st);
  },
  // ---- tile queries
  _adj_to(i, a) { const { W, H, owner_map: om } = this, x = i % W; return (x > 0 && om[i - 1] === a) || (x < W - 1 && om[i + 1] === a) || (i >= W && om[i - W] === a) || (i < W * (H - 1) && om[i + W] === a); },
  _coastal(i) { const { W, H, owner_map: om } = this; for (const d of [1, -1, W, -W]) { if ((d === 1 && i % W === W - 1) || (d === -1 && i % W === 0)) continue; const j = i + d; if (j >= 0 && j < W * H && om[j] === WATER) return true; } return false; },
  // ---- diplomacy
  _akey(a, b) { return Math.min(a, b) * 4096 + Math.max(a, b); },
  same_team(a, b) { if (!this.team_mode || a === b || a <= 0 || b <= 0 || a >= this.nations.length || b >= this.nations.length) return false; const t = this.nations[a].team | 0; return t !== 0 && t === (this.nations[b].team | 0); },
  allied(a, b) { if (a <= 0 || b <= 0) return false; if (this.team_mode && a !== b && this.same_team(a, b) && !this.nations[a].left && !this.nations[b].left) return true; return this.allies.size > 0 && this.allies.has(this._akey(a, b)); },
  has_alliance(a, b) { if (a <= 0 || b <= 0 || a === b || this.allies.size === 0) return false; return this.allies.has(this._akey(a, b)); },
  is_traitor(id) { return (this.traitor.get(id) ?? -1) > this.sim_atk.tick; },
  form_alliance(a, b) {
    if (this.allied(a, b)) return; this.sfx_to(a, "ally_accept"); this.sfx_to(b, "ally_accept"); const k = this._akey(a, b); this.allies.set(k, this.sim_atk.tick + RULES.ALLIANCE_TICKS); this.ally_ext.set(k, 0); this._close_request(a, b); this._close_request(b, a);
    for (const at of this.attacks.slice()) if ((at.a === a && at.t === b) || (at.a === b && at.t === a)) this.sim_atk.end_attack(at, true);
    this.notify_to(a, `Alliance formed with ${this._nname_to(b, a)}`, "good"); this.notify_to(b, `Alliance formed with ${this._nname_to(a, b)}`, "good"); // (game/diplomacy.gd form_alliance; SimState.form_alliance msg)
  },
  end_alliance(a, b, traitor_id, expired = false) {
    const k = this._akey(a, b); if (!this.allies.has(k)) return; this.allies.delete(k); this.ally_ext.delete(k);
    if (expired) { this.notify_to(a, `Your alliance with ${this._nname_to(b, a)} has expired`, "info"); this.notify_to(b, `Your alliance with ${this._nname_to(a, b)} has expired`, "info"); }
    if (traitor_id > 0) { this.sfx_to(a, "ally_broken"); this.sfx_to(b, "ally_broken"); const victim = traitor_id === a ? b : a; this.traitor.set(traitor_id, this.sim_atk.tick + RULES.TRAITOR_TICKS); const gk = "grudge_" + traitor_id; this.nations[victim][gk] = Math.max(this.nations[victim][gk] | 0, this.sim_atk.tick + RULES.HOSTILE_TICKS * 3);
      const secs = Math.floor(RULES.TRAITOR_TICKS / RULES.TICK_RATE), cut = Math.round((1.0 - RULES.TRAITOR_ATTACK_MULT) * 100.0);
      this.notify_to(traitor_id, `You broke the alliance with ${this._nname_to(victim, traitor_id)} — you are a traitor for ${secs} s: your attacks are ${cut}% weaker`, "bad"); this.notify_to(victim, `${this._nname_to(traitor_id, victim)} betrayed you! Attacks on them cost half for ${secs} s`, "bad"); }
  },
  break_alliance(breaker, other) { this.end_alliance(breaker, other, breaker); },
  in_extension_window(a, b) { const k = this._akey(a, b); return this.allies.has(k) && this.allies.get(k) <= this.sim_atk.tick + RULES.ALLIANCE_EXTEND_WINDOW_TICKS; },
  asked_to_extend(id, other) { return ((this.ally_ext.get(this._akey(id, other)) ?? 0) & (id < other ? 1 : 2)) !== 0; },
  extend_alliance(id, other) {
    if (id <= 0 || other <= 0 || id === other || !this.allied(id, other)) return ""; if (!this.nations[id].alive || !this.nations[other].alive) return "";
    if (!this.in_extension_window(id, other) || this.asked_to_extend(id, other)) return ""; const k = this._akey(id, other), bits = (this.ally_ext.get(k) ?? 0) | (id < other ? 1 : 2);
    if (bits === 3) { this.ally_ext.set(k, 0); this.allies.set(k, this.sim_atk.tick + RULES.ALLIANCE_TICKS); this.notify_to(id, `Your alliance with ${this._nname_to(other, id)} was renewed`, "good"); this.notify_to(other, `Your alliance with ${this._nname_to(id, other)} was renewed`, "good"); return "renewed"; }
    this.ally_ext.set(k, bits); this.notify_to(other, `${this._nname_to(id, other)} wants to renew your alliance`, "info"); return "asked";
  },
  ally_extend(id, target) {
    if (target <= 0 || target >= this.nations.length) return false; const r = this.extend_alliance(id, target);
    if (r === "asked" && this.ai_answers(target)) this.ally_extensions.push([this.sim_atk.tick + (this.kind_of(target) === KT ? 1 : this.rng.randiRange(20, 45)), id, target]); return r !== "";
  },
  ai_answers(id) { return id !== this.PLAYER && id > 0 && id < this.nations.length && !this.nations[id].human; },
  _grudge_of(me, other) { return (this.nations[me]["grudge_" + other] ?? -1) > this.sim_atk.tick; },
  _ai_accept_extension(me, other) { if (this.kind_of(me) === KT) return true; if (this._grudge_of(me, other) || this._great_powers(this.land_share(me), this.land_share(other))) return false; return this.rng.randf() < this._accept_p(me, other); },
  _great_powers(a, b) { return (a >= 0.12 && b >= 0.08) || (b >= 0.12 && a >= 0.08); },
  _process_extensions() {
    const t = this.sim_atk.tick, keep = [];
    for (const r of this.ally_extensions) {
      if (r[0] > t) { keep.push(r); continue; } const from = r[1], to = r[2];
      if (!this.ai_answers(to) || !this.nations[to].alive || !this.allied(from, to) || !this.asked_to_extend(from, to) || this.asked_to_extend(to, from)) continue;
      if (this.kind_of(to) === KT && !this.sim_ai.tribe_answers(to)) { keep.push(r); continue; }
      if (this._ai_accept_extension(to, from)) this.extend_alliance(to, from); else { const span = EXTEND_RETRY[clampi(this.diff_i, 0, 2)]; r[0] = t + this.rng.randiRange(span[0], span[1]); keep.push(r); }
    }
    this.ally_extensions = keep;
  },
  has_request(a, b) { return this.ally_requests.has(a * 1024 + b); },
  _close_request(a, b) { const k = a * 1024 + b; if (this.ally_requests.has(k)) { this.ally_req_last.set(k, this.ally_requests.get(k)); this.ally_requests.delete(k); } },
  request_cooldown_left(a, b) { const k = a * 1024 + b; if (!this.ally_req_last.has(k)) return 0; return Math.max(0, this.ally_req_last.get(k) + RULES.ALLY_REQUEST_COOLDOWN_TICKS - this.sim_atk.tick); },
  propose_alliance(a, b) {
    if (b <= 0 || b >= this.nations.length || a === b || !this.nations[b].alive) return false; if (this.allied(a, b) || this.has_request(a, b)) return false;
    if (this.has_request(b, a)) { this._close_request(b, a); this.form_alliance(b, a); return true; }
    const wait = this.request_cooldown_left(a, b); if (wait > 0) { this.notify_to(a, `You can ask ${this._nname_to(b, a)} again in ${Math.ceil(wait / 10)} s`, "info"); return false; } this.ally_requests.set(a * 1024 + b, this.sim_atk.tick); this.sfx_to(b, "ally_suggest");
    if (b !== this.PLAYER) { const due = this.sim_atk.tick + (this.kind_of(b) === KT ? 1 : this.rng.randiRange(20, 45)); this.ally_replies.push([due, a, b]); this.notify_to(a, `Alliance request sent to ${this._nname_to(b, a)}`, "info"); }
    return true;
  },
  _ally_card_up() { return false; },
  ally_reply(id, target, accept) { if (!this.has_request(target, id)) return false; this._close_request(target, id); if (accept && this.nations[target].alive) this.form_alliance(target, id); else { this.sfx_to(target, "ally_decline"); this.notify_to(target, `${this._nname_to(id, target)} declined your alliance`, "info"); } return true; },
  _ally_count(id) { let c = 0; for (const key of this.allies.keys()) if (((key / 4096) | 0) === id || key % 4096 === id) c++; return c; },
  _shared_enemy(a, b) { for (let id = 1; id < this.nations.length; id++) if (id !== a && id !== b && this._grudge_of(a, id) && this._grudge_of(b, id)) return true; return false; },
  _accept_p(me, other) {
    let p = 0.3; const ratio = (this.nations[other].land + 1.0) / (this.nations[me].land + 1.0); if (ratio > 1.5) p += 0.35; else if (ratio > 0.7) p += 0.2;
    if (other === this.PLAYER) p += 0.15; if (this._shared_enemy(me, other)) p += 0.2; if (this.is_traitor(other)) p = 0.08; p += AI_ACCEPT_BIAS[clampi(this.diff_i, 0, 2)]; return p;
  },
  _ai_accept(me, other) {
    if (this._ally_count(me) >= RULES.AI_MAX_ALLIES || this._grudge_of(me, other)) return false; const sa = this.land_share(me), sb = this.land_share(other);
    if ((sa >= 0.12 && sb >= 0.08) || (sb >= 0.12 && sa >= 0.08)) return false;
    for (const at of this.attacks) if ((at.a === me && at.t === other) || (at.a === other && at.t === me)) return false;
    return this.rng.randf() < this._accept_p(me, other);
  },
  _requests_tick() {
    const t = this.sim_atk.tick;
    if (this.ally_replies.length) {
      const keep = [];
      for (const r of this.ally_replies) {
        if (r[0] > t) { keep.push(r); continue; } const from = r[1], to = r[2];
        if (!this.has_request(from, to) || !this.nations[to].alive || !this.ai_answers(to)) continue;
        if (this.kind_of(to) === KT) { if (this.sim_ai.tribe_answers(to)) this.ally_reply(to, from, true); else keep.push(r); continue; }
        this.ally_reply(to, from, this._ai_accept(to, from));
      }
      this.ally_replies = keep;
    }
    if (this.ally_extensions.length) this._process_extensions();
    if (this.allies.size) for (const key of [...this.allies.keys()]) { const a = (key / 4096) | 0, b = key % 4096; if (!this.nations[a].alive || !this.nations[b].alive) this.end_alliance(a, b, 0); else if (this.allies.get(key) <= t) this.end_alliance(a, b, 0, true); }
    if (this.ally_requests.size) { const limit = t - RULES.ALLY_REQUEST_TICKS; for (const k of [...this.ally_requests.keys()]) if (this.ally_requests.get(k) < limit) { const from = (k / 1024) | 0, to = k % 1024; this._close_request(from, to); this.notify_to(from, `${this._nname_to(to, from)} did not answer your alliance request`, "info"); } }
  },
  is_embargoed() { return false; },
  note_trade_war(a, b) { if (a <= 0 || b <= 0 || a === b || a >= this.nations.length || b >= this.nations.length) return; if (this.kind_of(a) === KT || this.kind_of(b) === KT) return; this.trade_war.set(this._akey(a, b), true); },
  trade_blocked(a, b) { if (this.trade_war.size === 0 || a <= 0 || b <= 0) return false; const k = this._akey(a, b); if (!this.trade_war.has(k)) return false; if (!this.nations[a].alive || !this.nations[b].alive) { this.trade_war.delete(k); return false; } return true; },
  trade_war_keys() { const out = []; for (const k of [...this.trade_war.keys()]) { const lo = (k / 4096) | 0, hi = k % 4096; if (this.trade_blocked(lo, hi)) out.push(lo * 65536 + hi, hi * 65536 + lo); } return out; },
  // ---- economy
  _economy(dt) {
    if (this.nuke_queue.length) this._nuke_queue_tick();
    const lu = this.luau_link; this.fallout_count = this.fallout_list.size; const city_lv = new Map();
    for (const st of this.structs) if (st.k === 0) city_lv.set(st.o, (city_lv.get(st.o) ?? 0) + Math.min(st.level ?? 1, RULES.LEVEL_CAP));
    const rows = [], payouts = [];
    for (let id = 1; id < this.nations.length; id++) {
      const n = this.nations[id]; if (!n.alive) continue;
      if (Number.isNaN(n.troops) || !Number.isFinite(n.troops)) n.troops = 0.0; if (Number.isNaN(n.gold) || !Number.isFinite(n.gold)) n.gold = 0.0;
      if (n.land <= 0 && (id !== this.PLAYER || this.state === "play")) {
        n.alive = false; const kb = n.last_by | 0; this.sfx_to(kb, "eliminate");
        if (kb > 0 && kb < this.nations.length) { payouts.push([id, kb, this.sim_rules.conquer_gold(this.kind_of(id), n.gold)]); n.gold = 0.0; }
        if (id !== this.PLAYER && n.last_by === this.PLAYER) { this.stats.elims++; if (this.kind_of(id) !== KT) this.stats.conq = (this.stats.conq | 0) + 1; }
        if (kb > 0 && kb !== id) this.notify_to(kb, `You eliminated ${this._nname_to(id, kb)}`, "good"); // (upstream Sim._eliminate)
        if (id === this.PLAYER || this.is_net_human(id)) this.notify_to(id, kb > 0 && kb !== id ? `${this._nname_to(kb, id)} conquered your nation` : "Your nation has fallen", "bad");
        if (id !== this.PLAYER && (this.is_prot(id) || this.rng.randf() < 0.15)) this.notify_each(() => `${n.name} has been eliminated`, "info", [id]);
        else if (id === this.PLAYER) this.notify_each(() => `${n.name} has been eliminated`, "info", [id]);
        continue;
      }
      if (Number.isNaN(n.troops) || !Number.isFinite(n.troops)) n.troops = Number.isNaN(n.troops) ? 0.0 : 1.0e300; if (Number.isNaN(n.gold) || !Number.isFinite(n.gold)) n.gold = Number.isNaN(n.gold) ? 0.0 : 1.0e300;
      const kd = this.kind_of(id), nov = this.is_novice_bot(id), tk = nov ? KN : kd, tdf = nov ? NOVICE_SKILL : this.diff_i;
      rows.push(id, n.troops, n.gold, n.land, n.pop ?? 0.0, city_lv.get(id) ?? 0, tk, tdf, kd, n.reinf_cd);
    }
    if (rows.length) {
      const rf = new Float64Array(RULE_FIELDS.length); RULE_FIELDS.forEach((k, i) => { rf[i] = Number(this.sim_rules[k]); });
      const out = lu.call("Core/SimEconomy", "tick", [rf, new Float64Array([dt, 0.0, this.tile_pop_avg]), new Float64Array(rows)]), res = F64(out.rows);
      for (let j = 0, o = 0; j < rows.length; j += 10, o += 5) { const n = this.nations[rows[j]]; n.regen = res[o + 2]; n.troops = res[o]; n.gold = res[o + 1]; n.reinf_cd = res[o + 3]; }
    }
    for (const [vic, kb, gold] of payouts) { this.nations[kb].gold += gold; if (!this.nations[vic].conq_sent) this.nations[vic].conq_sent = true; }
    if (this.ticks_done % 10 === 0) this._bonus_second();
  },
  // ---- attacks and boats
  intent_attack(id, tile, ratio) {
    if (tile < 0 || tile >= this.W * this.H) return false; if (Number.isNaN(ratio) || !Number.isFinite(ratio)) return false; const o = this.owner_map[tile]; if (o < 0 || o === id) return false;
    if (id <= 0 || id >= this.nations.length || !this.nations[id].alive) return false;
    const home = this.nations[id].troops, blocked = (o > 0 && (this.allied(id, o) || !this.nations[o].alive)) || this.shielded(o);
    const ok = this.launch_attack(id, o, clampf(ratio, 0.01, 1.0));
    if (!ok && !blocked && this.net_humans.has(id) && this.nations[id].troops >= home - 0.5 && home * clampf(ratio, 0.01, 1.0) >= 1.0) this.notify_to(id, o > 0 ? `You don't border ${this._nname_to(o, id)} — send a boat` : "That land isn't next to yours — send a boat", "info");
    return ok;
  },
  launch_attack(a, t, share) {
    if (this.allied(a, t)) { this.notify_to(a, `You can't attack your ally ${this._nname_to(t, a)}`, "info"); return false; } if (t === a || t < 0) return false; if (t > 0 && !this.nations[t].alive) return false; if (this.shielded(t)) { this.notify_to(a, this.shield_text(t, a), "info"); return false; }
    if (t > 0 && this.shielded(a) && this.kind_of(t) !== KT) { this.shield_until.delete(a); this.notify_to(a, `You attacked ${this._nname_to(t, a)}, so your spawn shield is down`, "info"); }
    const n = this.nations[a], troops = n.troops * clampf(share, 0.0, 1.0); if (troops < 1.0) return false; n.troops -= troops; const ok = this.sim_atk.start(a, t, troops) !== null; /* (no sound for a land attack, yours or one on you: the land-gain pops are its sound, game/economy.gd launch_attack; owner 2026-12-22) */ return ok;
  },
  launch_boat(a, click, share, max_nodes = 1000000) {
    if (max_nodes === 1000000) max_nodes = Math.max(max_nodes, this.W * this.H); // CUSTOM (owner 2026-12-31): the default cap is the whole map (game/economy.gd launch_boat)
    const { W, H, owner_map: om } = this; if (click < 0 || click >= W * H) return false; const o = om[click]; if (o < 0 || o === a) return false; if (this.allied(a, o)) { this.notify_to(a, `${this._nname_to(o, a)} is your ally`, "info"); return false; } if (this.shielded(o)) { this.notify_to(a, this.shield_text(o, a), "info"); return false; }
    let dest = -1, best = 1e9; const cx = click % W, cy = (click / W) | 0;
    for (let y = Math.max(0, cy - 24); y < Math.min(H, cy + 25); y++) for (let x = Math.max(0, cx - 24); x < Math.min(W, cx + 25); x++) { const i = y * W + x; if (om[i] === o && this._coastal(i)) { const dd = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (dd < best) { best = dd; dest = i; } } }
    if (dest < 0 && o > 0 && o < this.nations.length) { const bb = this.nations[o].bb, x0 = Math.max(bb.x, 0), y0 = Math.max(bb.y, 0), x1 = Math.min(bb.x + bb.w, W), y1 = Math.min(bb.y + bb.h, H); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; if (om[i] === o && this._coastal(i)) { const dd = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (dd < best) { best = dd; dest = i; } } } }
    if (dest < 0) { this.notify_to(a, "Boats can only land on a coast", "info"); return false; } if (this.sim_naval.boats_of(a) >= this.sim_naval.max_boats(a)) { this.notify_to(a, "Too many transports at sea", "info"); return false; }
    const troops = Math.floor(this.nations[a].troops * clampf(share, 0.01, 1.0)); if (troops < 1.0) return false; if (!this.sim_naval.take_token(a)) { this.notify_to(a, "Too many boat orders at once — wait a moment", "info"); return false; }
    const key = a + ":" + dest, pc = this.path_cache.get(key);
    if (pc && this.elapsed - pc[1] < 30.0) { const cp = pc[0], st0 = [itrunc(cp[0][0] / this.TS), itrunc(cp[0][1] / this.TS)]; if (this._adj_to(st0[1] * W + st0[0], a)) { this._spawn_boat(a, cp, dest, troops); return true; } }
    if (this.path_fail.has(key) && this.elapsed - this.path_fail.get(key) < 10.0) return false;
    const nr = this.sim_nav.boat_route(om, a, dest, max_nodes);
    if (nr.length === 0) { if (this.path_fail.size > 2000) this.path_fail.clear(); this.path_fail.set(key, this.elapsed); this.notify_to(a, "No sea route to that coast", "info"); return false; }
    const npts = this.sim_nav.to_points(nr, dest, this.TS); this.path_cache.set(key, [npts, this.elapsed]); if (this.path_cache.size > 400) this.path_cache.clear();
    this._spawn_boat(a, npts, dest, troops); return true;
  },
  _cum_of(pts) { const cum = [0.0]; for (let m = 1; m < pts.length; m++) cum.push(f32(cum[m - 1] + V.dist(pts[m], pts[m - 1]))); return cum; },
  _spawn_boat(a, pts, dest, troops) {
    const cum = this._cum_of(pts); this.nations[a].troops -= troops; this.boat_uid++; this.sfx_to(a, "transport");
    this.boats.push({ a, troops, pts, cum, d: 0.0, dest, sid: this.rng.randi() % 10, uid: this.boat_uid });
    const tg = dest >= 0 ? this.owner_map[dest] : 0; if (tg > 0 && tg !== a) this.notify_to(tg, `${this._nname_to(a, tg)} sent a transport toward your coast`, "bad");
  },
  _boat_pos(bt) {
    const cum = bt.cum, pts = bt.pts, d = bt.d; let m = 1; while (m < cum.length - 1 && cum[m] < d) m++;
    const seg = Math.max(0.001, cum[m] - cum[m - 1]), p = V.lerp(pts[m - 1], pts[m], clampf((d - cum[m - 1]) / seg, 0, 1)); return [p, null, m];
  },
  _path_pos(tr) { return this._boat_pos(tr); },
  _tick_boats(dt) {
    for (const bt of this.boats.slice()) {
      const a0 = bt.a; if (!this.nations[a0].alive) { erase(this.boats, bt); continue; }
      bt.d = bt.d + dt * this.sim_rules.ship_tiles_per_s() * this.boat_speed * this.TS; const cum = bt.cum;
      if (bt.d >= cum[cum.length - 1]) {
        erase(this.boats, bt); let dest = bt.dest, o = this.owner_map[dest]; const a = bt.a; if (!this.nations[a].alive) continue;
        if (o === a) { this.nations[a].troops += Math.floor(bt.troops * RULES.RETREAT_KEEP); this.notify_to(a, "Your transport returned its troops home", "info"); continue; }
        if (!this.sim_naval.landable(a, dest)) { const alt = this.sim_naval.alt_landing(a, dest, this.sim_naval.coast_body(dest)); if (alt < 0) { this.nations[a].troops += Math.floor(bt.troops * 0.5); this.notify_to(a, "Your transport could not land", "bad"); continue; } dest = alt; o = this.owner_map[dest]; }
        if (this.allied(a, o)) { this.nations[a].troops += bt.troops; continue; }
        if (this.shielded(o)) { this.nations[a].troops += Math.floor(bt.troops * RULES.RETREAT_KEEP); this.notify_to(a, `Your transport turned back: ${this._nname_to(o, a)} just spawned`, "info"); continue; }
        this._set_owner(dest, a); if (o > 0) { this.notify_to(a, `Your transport landed in ${this._nname_to(o, a)}`, "good"); this.notify_to(o, `${this._nname_to(a, o)} landed troops on your coast!`, "bad"); } else this.notify_to(a, "Your transport landed", "good");
        this.sim_atk.start(a, o, bt.troops, dest);
      }
    }
  },
  retreat(at) { this.sim_atk.retreat(at); },
  // ---- trade and warships
  _find_water_near(tile, max_r = 12) {
    const { W, H, owner_map: om } = this; if (tile < 0 || tile >= W * H) return -1; if (om[tile] === WATER) return tile; const cx = tile % W, cy = (tile / W) | 0;
    for (let r = 1; r <= max_r; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue; const x = cx + dx, y = cy + dy; if (x >= 0 && y >= 0 && x < W && y < H && om[y * W + x] === WATER) return y * W + x; }
    return -1;
  },
  spawn_warship(o, target_tile = -1) {
    const { W, H } = this, ports = []; for (const st of this.structs) if (st.o === o && st.k === 1 && (st.bt ?? 0.0) <= 0.0) ports.push(st); if (ports.length === 0) return false;
    let t_pos = [-1, -1]; if (target_tile >= 0 && target_tile < W * H && this.owner_map[target_tile] === WATER) t_pos = [f32((target_tile % W) + 0.5), f32(((target_tile / W) | 0) + 0.5)];
    if (t_pos[0] >= 0) { const dd = (p) => V.dist([f32(p.tile % W), f32((p.tile / W) | 0)], t_pos); ports.sort((a, b) => dd(a) - dd(b)); } else throw new Error("warship spawn without a target needs Godot's global shuffle");
    let w_tile = -1, home_tile = -1;
    for (const pt of ports) { const wn = this._find_water_near(pt.tile, 12); if (wn < 0) continue; const wp = [f32((wn % W) + 0.5), f32(((wn / W) | 0) + 0.5)]; if (t_pos[0] >= 0 && this.sim_ws._body_at(wp) !== this.sim_ws._body_at(t_pos)) continue; w_tile = wn; home_tile = pt.tile; break; }
    if (w_tile < 0) return false;
    const spawn_pos = [f32((w_tile % W) + 0.5), f32(((w_tile / W) | 0) + 0.5)], tgt_pos = t_pos[0] >= 0 ? t_pos : spawn_pos;
    const ws = { o, pos: spawn_pos, home: home_tile, hp: 1000.0, vet: 0, kills: 0, tgt: tgt_pos, cd: 0.0 }; this.sim_ws.init_ship(ws); ws.patrol = tgt_pos; if (o === this.PLAYER) ws.manual = this.sim_atk.tick; this.warships.push(ws); return true;
  },
  _ai_sea_tile_near(t, r) {
    const { W, H } = this, ri = itrunc(r);
    for (let i = 0; i < 50; i++) { const x = (t % W) + this.rng.randiRange(-ri, ri), y = ((t / W) | 0) + this.rng.randiRange(-ri, ri); if (y < 1 || y >= H - 1 || x < 0 || x >= W) continue; const c = y * W + x; if (this.owner_map[c] === WATER && this.sim_naval.body[c] > 0) return c; }
    return -1;
  },
  ai_ship_loss(victim, tile, enemy) {
    if (victim <= 0 || victim === this.PLAYER || victim >= this.nations.length || enemy === victim || tile < 0) return; if (!this._tracks_ships(victim)) return;
    if (this._count_ws(victim) >= 10) { this._ai_move_nearest_warship(victim, tile); return; }
    if (this.rng.randf() < [0.0, 0.15, 0.5][this.ai_difficulty(victim)]) { const c6 = this.build_cost(victim, 6); if (this.owner_map[tile] !== WATER || this.nations[victim].gold < c6 || !this.spawn_warship(victim, tile)) this._ai_move_nearest_warship(victim, tile); else this.nations[victim].gold -= c6; }
  },
  _tracks_ships(id) { return id > 0 && id !== this.PLAYER && id < this.nations.length && this.nations[id].alive && (this.kind_of(id) === KN || this.is_bot(id)) && this.ai_difficulty(id) > 0 && this.owned_count(id, 1) > 0; },
  _ai_move_nearest_warship(id, t) {
    if (this.owner_map[t] !== WATER) return; const W = this.W, near = RULES.WARSHIP_RANGE_FULL / this.sim_rules.k_lin, tp = [f32((t % W) + 0.5), f32(((t / W) | 0) + 0.5)]; let best = null, bd = 0.0;
    for (const ws of this.warships) { if (ws.o !== id || ws.patrol === undefined) continue; const pos = ws.pos, pp = ws.patrol; if (f32(f32(Math.abs(f32(pos[0] - pp[0]))) + f32(Math.abs(f32(pos[1] - pp[1])))) >= near) continue; const d = f32(f32(Math.abs(f32(pos[0] - tp[0]))) + f32(Math.abs(f32(pos[1] - tp[1])))); if (best === null || d < bd) { best = ws; bd = d; } }
    if (best !== null) { best.patrol = tp; best.tgt = tp; }
  },
  _tick_trade(dt) {
    const step = dt * this.sim_rules.ship_tiles_per_s() * this.boat_speed * this.TS;
    for (const tr of this.traders.slice()) {
      if (this.trade_war.size && tr.orig === undefined && this.trade_blocked(tr.o, tr.dst.o ?? 0)) { erase(this.traders, tr); continue; }
      const d = tr.d + step; tr.d = d; const cum = tr.cum;
      if (d >= cum[cum.length - 1]) {
        erase(this.traders, tr); const dst = tr.dst;
        if (tr.orig !== undefined) { if (this.nations[tr.o].alive && this.struct_at.get(dst.tile) === dst && dst.o === tr.o) { this.nations[tr.o].gold += tr.gold; this.note_bonus(tr.o, tr.gold); } continue; }
        if (this.nations[tr.o].alive) { this.nations[tr.o].gold += tr.gold; this.note_bonus(tr.o, tr.gold); }
        const dst_o = dst.o ?? 0;
        if (dst_o > 0 && dst_o !== tr.o && dst_o < this.nations.length && this.nations[dst_o].alive && !this.sim_naval.hostile(tr.o, dst_o)) { this.nations[dst_o].gold += tr.gold; this.note_bonus(dst_o, tr.gold); }
      }
    }
  },
  _trains_tick() { this.sim_rails.tick(); },
  // ---- nukes
  _refresh_nuke_r() {
    const kl = this.sim_rules.k_lin; if (Math.abs(kl - this._nuke_r_k) <= 1e-5 * Math.max(1, Math.abs(kl))) return; this._nuke_r_k = kl; const o = RULES.NUKE_OUTER_FULL;
    this.NUKE_R = { 7: o[RULES.N_ATOM] / kl, 8: o[RULES.N_HYDROGEN] / kl, 9: o[RULES.N_WARHEAD] / kl, 11: o[RULES.N_MEGA] / kl, 12: o[RULES.N_MRV] / kl, 18: o[RULES.N_EMP] / kl };
  },
  nuke_outer(k, nk) { this._refresh_nuke_r(); if (nk === RULES.N_WARHEAD) return this.NUKE_R[9]; return this.NUKE_R[k]; },
  icbm_on(o) { return this.icbm_mode && (o < 0 || o === this.PLAYER); },
  nuke_cost(k, o = -1) {
    const nk = RULES.NUKE_KIND_OF[k] ?? RULES.N_ATOM, base = RULES.NUKE_COST[nk] + (nk === RULES.N_MIRV ? RULES.MIRV_COST_STEP * this.mirvs_of(o < 0 ? this.PLAYER : o) : 0.0);
    let price = base * (this.icbm_on(o) ? 1.0 + ICBM_FEE_PCT : 1.0);
    if (this.is_traitor(o < 0 ? this.PLAYER : o)) price *= nk === RULES.N_EMP ? RULES.TRAITOR_EMP_COST_MULT : RULES.TRAITOR_NUKE_COST_MULT; return price;
  },
  nearest_silo(o, target) {
    let best = null, bd = Infinity; const W = this.W, tx = Math.floor(target[0]), ty = Math.floor(target[1]);
    for (const st of this.structs) if (st.o === o && st.k === 5 && (st.bt ?? 0.0) <= 0.0 && this.sim_ars.ready_missiles(st) > 0) { const d = Math.abs((st.tile % W) - tx) + Math.abs(((st.tile / W) | 0) - ty); if (d < bd) { bd = d; best = st; } } return best;
  },
  _use_slot(st, cd_sec) { if (cd_sec <= 0.0) return true; if (this.sim_ars.ready_missiles(st) <= 0) return false; this.sim_ars.fire_shot(st); return true; },
  flight_ticks(ft, icbm) { return Math.max(1, Math.ceil(ft / (NUKE_SPEED_X * (icbm ? ICBM_SPEED_X : 1.0)))); },
  due_k(ms) { return (ms.nk | 0) === RULES.N_MIRV ? RULES.mirv_split_k(ms.ft | 0) : ms.ft | 0; },
  _missile_arc(ms) { let arc = ms.arc; if (arc === undefined) { arc = this.sim_rules.munition_arc(this.H, ms.from, ms.to, ms.nk ?? RULES.N_ATOM); ms.arc = arc; } return arc; },
  _missile_world_pos(ms, s) { return V.mul(RULES.nuke_arc_at(this._missile_arc(ms), s), this.TS); },
  launch_nuke(o, k, tile) {
    const { W, H } = this; if (!NUKES.includes(k) || tile < 0 || tile >= W * H) return false; if (k === 9 && !this.mirv_enabled) return false; this._refresh_nuke_r();
    const nk = RULES.NUKE_KIND_OF[k] ?? RULES.N_ATOM, victim = this.owner_map[tile], nm = BUILD_DATA[k][1]; if (victim === o) { this.notify_to(o, "You can't nuke your own land", "info"); return false; } if (victim > 0 && this.allied(o, victim)) { this.notify_to(o, this.same_team(o, victim) ? "You can't nuke a teammate" : "You can't nuke an ally", "info"); return false; }
    const cost = this.nuke_cost(k, o); if (this.nations[o].gold < cost) { this.notify_to(o, `Not enough gold for ${nm}`, "info"); return false; } const tp = [f32((tile % W) + 0.5), f32(((tile / W) | 0) + 0.5)], silo = this.nearest_silo(o, tp); if (silo === null) { this.notify_to(o, "No missile silo is ready", "info"); return false; }
    this.nations[o].gold -= cost; const icbm = this.icbm_on(o); this._use_slot(silo, 1.0);
    if (icbm) { const shots = silo.shots ?? []; if (shots.length) shots[shots.length - 1] = (shots[shots.length - 1] | 0) - Math.floor(this.sim_ars.reload_ticks(silo) * (1.0 - ICBM_CD_X)); }
    const ms = this.sim_ars.luau_launch(o, k, nk, silo.tile, tile, this.nuke_outer(k, nk), icbm, victim); if (!ms || ms.o === undefined) throw new Error("luau_launch failed");
    if (nk === RULES.N_MIRV) this.count_mirv(o);
    if (victim > 0) { this.nations[victim]["grudge_" + o] = this.sim_atk.tick + RULES.NUKE_GRUDGE_TICKS; this.nations[victim].attacked_tick = this.sim_atk.tick; }
    this.notify_to(o, `${nm} launched at ${this._nname_to(victim, o)}`, "info"); if (victim > 0) this.notify_to(victim, `${this._nname_to(o, victim)} launched a ${nm} at you!`, "bad");
    if (nk !== RULES.N_MIRV && nk !== RULES.N_EMP) this.sim_ars.break_nuked_alliances(o, tp, ms.r, nk);
    this._viewer_event({ type: "nuke_launch", actor: o, target: victim, kind: k }, [o, victim]); return true;
  },
  _tick_missiles() { if (this.missiles.length === 0) return; if (this.sim_cap) this.sim_cap.before_missiles(); this.sim_ars.luau_missiles(); if (this.sim_cap) this.sim_cap.after_missiles(); },
  sim_ars_struct_hp_full(st) { return this.sim_ars.struct_hp_full(st); },
  // ---- orders (game/economy.gd build_req / try_build, diplomacy.gd donate, draw_helpers.gd order_warship)
  _is_strike_click(k, tile, o) { return (k === 14 || k === 15) && tile >= 0 && tile < this.owner_map.length && this.owner_map[tile] !== WATER && this.owner_map[tile] !== o; },
  _ready_slots(st) { return this.sim_ars.ready_missiles(st); },
  build_req(k, tile, o = 1) {
    if (k === 9 && !this.mirv_enabled) return "Not available in this prototype yet";
    if (NUKES.includes(k)) {
      if (this.owned(o, 5) === 0) return "Requires a Missile Silo"; let ready = false, mn = 999.0;
      for (const st of this.structs) if (st.o === o && st.k === 5 && (st.bt ?? 0.0) <= 0.0) { if (this._ready_slots(st) > 0) { ready = true; break; } mn = Math.min(mn, st.cd ?? 9.0); }
      return ready ? "" : `Silo reloading (${Math.max(1, Math.ceil(mn < 900 ? mn : 9.0))}s)`;
    }
    if (k === 6) {
      let have = false, wait = false; for (const st of this.structs) if (st.o === o && st.k === 1) { if ((st.bt ?? 0.0) <= 0.0) { have = true; break; } wait = true; }
      if (!have) return wait ? "Port under construction" : "Requires a Port"; if (tile >= 0 && this.owner_map[tile] !== WATER) return "Warships go on water"; return "";
    }
    if (k === 13) { const cd = this.nations[o].reinf_cd ?? 0.0; return cd > 0 ? `Cooldown ${Math.ceil(cd)}s` : ""; }
    if (tile >= 0) {
      const site = this.sim_struct.place_site(o, k, tile); if (site.reason !== "") return REASONS[site.reason] ?? site.reason;
      if (site.upgrade !== null && (site.upgrade.level ?? 1) >= RULES.LEVEL_CAP) return `Already at the top level (${RULES.LEVEL_CAP})`;
    }
    return "";
  },
  _a_an(title) { return (/^[aeiou]/i.test(title) ? "an " : "a ") + title; }, // (upstream SimStructures a_an)
  try_build(k, tile, o = 1) {
    if (!this.can_build(o)) return false;
    if (o !== 1 && !NUKES.includes(k)) { if (this._ai_place_budget <= 0) return false; this._ai_place_budget--; }
    const n = this.nations[o]; if (this._is_strike_click(k, tile, o)) return this.sim_ars.launch_strike(o, k === 14 ? RULES.N_AIRSTRIKE : RULES.N_SLUG, tile);
    const cost = this.build_cost(o, k), req = this.build_req(k, tile, o);
    if (req !== "" || n.gold < cost) { if (o === 1 && k === 6) this.notify(req !== "" ? req : "Not enough gold for a Warship", "bad"); else if (k === 13 && req === "") this.notify_to(o, "Not enough gold for Reinforcements", "info"); else if (req === "" && !NUKES.includes(k)) this.notify_to(o, `Not enough gold for ${this._a_an(BUILD_DATA[k][1])}`, "info"); return false; }
    if (NUKES.includes(k)) { if (tile < 0 || tile >= this.W * this.H) return false; return this.launch_nuke(o, k, tile); }
    n.gold -= cost;
    if (k === 13) {
      const add = this.sim_rules.reinforce_troops ? this.sim_rules.reinforce_troops(n.troops, this.troop_cap(o)) : RULES.reinforce_troops(n.troops, this.troop_cap(o));
      if (add <= 0.0) { n.gold += cost; this.notify_to(o, "Your army is already at its cap", "info"); return false; }
      n.troops += add; n.reinf_cd = RULES.REINFORCE_COOLDOWN_TICKS / 10.0; if (o === 1) this.sfx("spawn"); return true;
    }
    if (k === 6) {
      if (!this.spawn_warship(o, tile)) { n.gold += cost; this.notify_to(o, "No coastal water found near your Port", "bad"); return false; }
      if (o === 1) { this.sfx("build_warship"); this.notify("Warship deployed!", "good"); } return true;
    }
    const site = this.sim_struct.place_site(o, k, tile); if (site.reason !== "") { n.gold += cost; this.notify_to(o, site.reason === "no_coast" ? "Ports must be built on your coast" : site.reason === "not_own" ? "You can only build on your own land" : `No room for ${this._a_an(BUILD_DATA[k][1])} there`, "info"); return false; }
    if (site.upgrade !== null) { this._upgrade_struct(site.upgrade); if (o === 1) this.sfx("build"); return true; }
    this._struct_add(k, site.tile, o); if (o === 1) this.sfx("build"); return true;
  },
  queue_nuke(k, tile, o, due) { this.nuke_queue.push([due, k, tile, o]); },
  _nuke_queue_tick() { const t = this.sim_atk.tick; for (let i = 0; i < this.nuke_queue.length;) { const q = this.nuke_queue[i]; if (q[0] <= t) { this.nuke_queue.splice(i, 1); this.try_build(q[1], q[2], q[3]); } else i++; } },
  delete_struct(o, tile) {
    if (o <= 0 || o >= this.nations.length || !this.nations[o].alive || tile < 0 || tile >= this.W * this.H) return false;
    const st = this.struct_at.get(tile); if (!st || st.o !== o) return false;
    if (this.sim_cap && this.sim_cap.on && this.sim_cap.is_capital_struct(st)) { this.notify_to(o, "Your capital can't be deleted", "info"); return false; }
    const now = this.sim_atk.tick; if (now < (this.nations[o].del_tick ?? -50) + 50) { this.notify_to(o, "Wait a moment before deleting another structure", "info"); return false; }
    this.nations[o].del_tick = now; this._struct_remove(st); this.notify_to(o, `You deleted your ${BUILD_DATA[st.k][1]}`, "info"); return true;
  },
  order_warship(ws, t) {
    if (t < 0 || t >= this.W * this.H || this.owner_map[t] !== WATER) return "Warships can only sail on water";
    const p = [f32((t % this.W) + 0.5), f32(((t / this.W) | 0) + 0.5)]; if (this.sim_ws._body_at(p) !== this.sim_ws._body_at(ws.pos)) return "That water is not reachable by this warship";
    ws.tgt = p; ws.patrol = p; ws.manual = this.sim_atk.tick; if (ws.state !== 0) { ws.state = 0; ws.port = null; } this.sim_ws.tref.delete(ws.uid | 0); return "";
  },
  donate_cd(o, gold = false) { return o <= 0 || o >= this.nations.length ? 0.0 : this.nations[o][gold ? "don_gcd" : "don_cd"] ?? 0.0; },
  donate(a, b, frac = 0.3333) {
    if (this.donate_cd(a) > 0.0) { this.notify_to(a, `Troop donation on cooldown (${Math.ceil(this.donate_cd(a))}s)`, "info"); return; }
    const amt = Math.floor(this.nations[a].troops * frac); if (amt < 1.0) return;
    this.nations[a].troops -= amt; this.nations[b].troops = Math.min(this.troop_cap(b) * 1.25, this.nations[b].troops + amt); this.nations[a].don_cd = DONATE_CD;
    this.notify_to(a, `Donated ${amt} troops to ${this._nname_to(b, a)}`, "good"); this.notify_to(b, `${this._nname_to(a, b)} sent you ${amt} troops`, "good");
  },
  donate_gold(a, b, frac = 0.25) {
    if (this.donate_cd(a, true) > 0.0) { this.notify_to(a, `Gold donation on cooldown (${Math.ceil(this.donate_cd(a, true))}s)`, "info"); return; }
    const amt = Math.floor(this.nations[a].gold * frac); if (amt < GOLD_DONATE_MIN) { this.notify_to(a, "Not enough gold to donate", "info"); return; }
    this.nations[a].gold -= amt; this.nations[b].gold += amt; this.nations[a].don_gcd = DONATE_CD;
    this.notify_to(a, `Donated ${amt} gold to ${this._nname_to(b, a)}`, "good"); this.notify_to(b, `${this._nname_to(a, b)} sent you ${amt} gold`, "good");
  },
  // ---- the tick (game/audio.gd)
  _sim_tick_begin() { this.elapsed = this.elapsed + 0.1; this._rail_bfs_left = 40; this._rail_calc_left = 40; this._rail_frame++; this._rebuild_def_posts(); this.sim_atk.begin_tick(); },
  _sim_tick_end() {
    this.sim_naval.tick(); this.ticks_done++; if (this.sim_cap) this.sim_cap.tick(); this._economy(0.1); this.sim_ars.tick(); this._tick_missiles(); this._requests_tick(); this.sim_ws.tick(); this._trains_tick(); this._tick_trade(0.1); this._tick_boats(0.1);
    for (const dn of this.nations) { if ((dn.don_cd ?? 0.0) > 0.0) dn.don_cd = Math.max(0.0, dn.don_cd - 0.1); if ((dn.don_gcd ?? 0.0) > 0.0) dn.don_gcd = Math.max(0.0, dn.don_gcd - 0.1); }
    this.luau_link.sync(this);
  },
  _sim_tick_whole() { this._sim_tick_begin(); this.sim_atk.run_slice(-1); this._ai_place_budget = 24; this.sim_ai.begin_tick(); this.sim_ai.run_slice(0); this._sim_tick_end(); },
};
