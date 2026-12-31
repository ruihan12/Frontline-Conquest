// JS port of sim/rules.gd (SimRules): the match's rule numbers and the pure functions on them. Same names as the
// GDScript (snake_case) so the other ports read side by side with it. GDScript ints are plain JS integers here;
// floats are doubles, except Vector2 (Godot's real_t = float32), which goes through Math.fround exactly as the engine
// rounds it. Checked against Godot 4.5.1 by test/rules_check.mjs (test/rules_ref.gd makes the reference).
const f32 = Math.fround;
const clampf = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const clampi = clampf;
const maxf = (a, b) => (a > b ? a : b), minf = (a, b) => (a < b ? a : b);
const trunc = (x) => (x >= 0 ? Math.floor(x) : Math.ceil(x));
const idiv = (a, b) => trunc(a / b); // GDScript int / int
const round = (x) => (x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5)); // GDScript round(): half away from zero

export const TICK_RATE = 10, KIND_HUMAN = 0, KIND_NATION = 1, KIND_TRIBE = 2;
export const ATTACK_MAG = [80.0, 100.0, 120.0], ATTACK_TILE_COST = [16.5, 20.0, 25.0], PRIORITY_MAG = [1.0, 1.5, 2.0];
export const START_TROOPS_HUMAN = 25000.0, START_TROOPS_TRIBE = 10000.0, NATION_START_TROOPS = [12500.0, 18750.0, 25000.0];
export const NATION_TROOP_MULT = [0.5, 0.75, 1.0], NATION_GROWTH_MULT = [0.9, 0.95, 1.0];
export const CITY_TROOPS = 250000.0, DEFAULT_TRIBES = 400, SOLO_COUNTDOWN_TICKS = 50, GOLD_PER_TICK = 100.0, TRIBE_GOLD_PER_TICK = 50.0;
export const LARGE_ATTACKER_DEPTH = 0.7, LARGE_DEFENDER_DEPTH = 0.3, LARGE_ATTACKER_SPEED_DEPTH = 0.73, BOT_DEFENDER_LOSS_MULT = 0.7;
export const TERRA_NULLIUS_COST_SCALE = 2000.0, TERRA_NULLIUS_MIN_COST = 5.0, TERRA_NULLIUS_MAX_COST = 100.0;
export const ATTACKER_LOSS_BASE = 0.463, ATTACKER_LOSS_PER_DENSITY = 0.0039, SPEED_COST_DIVISOR = 8.55;
export const BORDER_JITTER = 5, PRIORITY_BASE = 10, PRIORITY_RAND = 7, RETREAT_KEEP = 0.75, RETREAT_DELAY_TICKS = 20;
export const ANNEX_BELOW_FULL_TILES = 100.0, ATTACK_UPDATE_TICKS = 10;
export const DEFENSE_POST_MAG = 4.5, DEFENSE_POST_COST = 3.0, DEFENSE_POST_SHELL_TICKS = 100, DEFENSE_POST_TARGET_FULL = 75.0;
export const TRAITOR_DEFENSE_DEBUFF = 0.5, TRAITOR_SPEED_DEBUFF = 0.8, HOSTILE_TICKS = 600, WIN_SHARE = 0.8;
export const MAX_BOATS_PER_OWNER = 3, MAX_BOATS_PLAYER = 10, BOAT_ATTACK_FRACTION = 0.2;
export const HUMAN_GRACE_TICKS = [3000, 1800, 1200], HUMAN_GRACE_JITTER = 900, MAX_AI_WARS_ON_HUMAN = [1, 2, 3];
export const SPAWN_SHIELD_TICKS = 300, SMART_VS_PLAYERS = 0, CAPITULATE_AGE = 12000, CAPITULATE_SHARE = 0.02, CAPITULATE_RATIO = 8.0, CAPITULATE_GAP = 300;
export const TROOP_SCALE = 297.0, CITY_POP_BONUS = 309416.0, NEUTRAL_LOSS_FLOOR = 60.0, NEUTRAL_LOSS_POP_FRAC = 0.25, MIN_CAP_1TO1 = 300000.0;
export const CAP_BASE = 5000.0, CAP_K = 6200.0, CAP_EXP = 0.41, CITY_TROOPS_NERF = 25000.0, POP_LAND_W = 0.25;
export const SAM_RADIUS_MULT = 1.0, SAM_RELOAD_MULT = 1.0;
export const UPGRADABLE_K = [0, 1, 2, 3, 4, 5, 10, 14, 15, 17], UPGRADABLE_UPSTREAM = [0, 1, 2, 4, 5], LEVEL_CAP = 999, LEVEL_ROLLS = 1000, SLOT_KINDS = [4, 5, 14, 15];
export const TRADE_SHORT_RANGE_FULL = 300.0, BOAT_SEARCHES_PER_S = 2;
export const N_ATOM = 0, N_HYDROGEN = 1, N_MIRV = 2, N_WARHEAD = 3, N_MEGA = 4, N_MRV = 5, N_SHELL = 6, N_AIRSTRIKE = 7, N_SLUG = 8, N_EMP = 9;
export const NUKE_KIND_OF = { 7: N_ATOM, 8: N_HYDROGEN, 9: N_MIRV, 11: N_MEGA, 12: N_MRV, 18: N_EMP };
export const NUKE_COST = [750000.0, 5000000.0, 25000000.0, 0.0, 2500000.0, 3750000.0, 0.0, 0.0, 0.0, 1500000.0], MIRV_COST_STEP = 15000000.0;
export const NUKE_INNER_FULL = [12.0, 80.0, 0.0, 12.0, 24.0, 12.0, 0.0, 0.0, 0.0, 0.0];
export const NUKE_OUTER_FULL = [30.0, 100.0, 0.0, 18.0, 60.0, 30.0, 3.75, 37.5, 12.5, 90.0];
export const NUKE_INTERCEPT_P = [1.0, 1.0, 0.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 1.0];
export const NUKE_SPEED_FULL = [10.0, 10.0, 15.0, 22.0, 10.0, 10.0, 6.0, 8.0, 80.0, 10.0];
export const NUKE_FLAT = [false, false, false, false, false, false, true, true, true, false];
export const MIRV_WARHEADS = 1000000000 /* CUSTOM (owner 2026-12-31, inf; upstream 350) */, NUKE_ALLIANCE_BREAK_FULL = 100.0, NUKE_GRUDGE_TICKS = 3000;
export const SAM_COOLDOWN_TICKS = 90, SILO_COOLDOWN_TICKS = 90, SAM_UPGRADE_TICKS = 45, SAM_MAX_RANGE_FULL = 150.0, SAM_MISSILE_SPEED_FULL = 12.0;
export const NUKE_TARGETABLE_FULL = 150.0, SAM_CAND_REFRESH_TICKS = 30;
export const BUILD_TICKS = [20, 50, 20, 50, 300, 100, 80, 100, 150], STRUCT_HP = [1000, 1000, 1000, 600, 1000, 1000, 600, 800, 1000, 1500];
export const RELOAD_TICKS = [0, 0, 0, 0, 90, 90, 0, 300, 250, 0], S_OF = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 10: 6, 14: 7, 15: 8, 17: 9 };
export const RAPID_RELOAD_MULT = 0.5, EMP_SECS = 30.0, EMP_KINDS = [1, 2, 4, 5, 10, 14, 15], BUNKER_RADIUS_FULL = 30.0, EMP_SAM_MIN_LEVEL = 2, EMP_SAM_RELOAD_X = 2.0;
export const SAM_EMP_LOCK_TICKS = 100, RAPID_RELOAD_EMP_MULT = 0.75, TRAITOR_EMP_COST_MULT = 0.80, STRIKE_BUFF = 2.5;
export const ARTILLERY_RANGE_FULL = 112.5, ARTILLERY_GAP_MIN = 40, ARTILLERY_GAP_MAX = 70, ARTILLERY_IDLE_TICKS = 20, ARTILLERY_SAMPLES = 24;
export const SHELL_KILL_FRAC = 0.0144, SHELL_KILL_MIN = 720.0, SHELL_KILL_MAX = 9600.0, AIRFIELD_RANGE_FULL = 390.0;
export const AIRSTRIKE_KILL_PER_TILE = 150.0, AIRSTRIKE_KILL_FRAC = 0.15, SLUG_KILL_PER_TILE = 375.0, SLUG_KILL_FRAC = 0.1;
export const STRIKE_DAMAGE = [0, 0, 0, 0, 0, 0, 75, 1500, 2500];
export const MRV_MIN = 4, MRV_MAX = 6, MRV_NEAR_FULL = 28.0, MRV_FAR_FULL = 46.0; // (the MRV is upstream's Scattershot, owner 2026-12-24)
export const REINFORCE_COST = 100000.0, REINFORCE_FRACTION = 0.20, REINFORCE_COOLDOWN_TICKS = 300;
export const WARSHIP_HP = 1000, WARSHIP_MAX_VET = 3, WARSHIP_VET_TRANSPORTS = 10, WARSHIP_VET_TRADES = 25, WARSHIP_FIRE_TICKS = 20;
export const WARSHIP_RANGE_FULL = 130.0, WARSHIP_PATROL_FULL = 100.0, WARSHIP_DOCK_FULL = 5.0, WARSHIP_PASSIVE_HEAL = 1, WARSHIP_PASSIVE_HEAL_FULL = 150.0;
export const WARSHIP_PORT_HEAL_PER_LEVEL = 5, WARSHIP_RETREAT_PCT = 75, WARSHIP_MANUAL_NO_RETREAT_TICKS = 50, SHELL_SPEED_FULL = 3.0, SAFE_FROM_PIRATES_TICKS = 20, SCAN_TICKS = 5;
export const TRUCKS_PER_FACTORY = 6, TRAIN_UNITS = 6, TRAIN_COOLDOWN_TICKS = 10, TRAIN_SPEED_FULL = 2.0;
export const ALLY_REQUEST_TICKS = 200, ALLY_REQUEST_COOLDOWN_TICKS = 300, ALLIANCE_TICKS = 3000, ALLIANCE_EXTEND_WINDOW_TICKS = 300;
export const TRAITOR_TICKS = 450, TRAITOR_ATTACK_MULT = 0.35, DEFENSE_POST_TRAITOR_X = 2.0, TRAITOR_NUKE_COST_MULT = 0.85, AI_MAX_ALLIES = 3;
export const RAIL_LINK_HOPS = 4, DEFAULT_ATTACK_RATIO = 0.2, NUKE_ARC_MIN_HEIGHT_FULL = 50.0, NUKE_ARC_SAMPLES = 96;
export const NUKE_NAMES = ["atom", "hydrogen", "mirv", "warhead", "mega", "mrv", "shell", "airstrike", "slug", "emp"];

export const sigmoid = (v, decay, mid) => 1.0 / (1.0 + Math.exp(-decay * (v - mid)));
export const fallout_modifier = (ratio) => 5.0 - clampf(ratio, 0.0, 1.0) * 2.0;
export const neutral_loss_per_mag = (kind) => 1.0 / (kind === KIND_TRIBE ? 10.0 : 5.0);
export const land_share = (tiles, contestable) => tiles / maxf(contestable, 1.0);
export const win_share = (tiles, contestable, fallout) => tiles / maxf(contestable - fallout, 1.0);
export const dominates = (tiles, contestable, fallout) => tiles >= WIN_SHARE * (contestable - fallout);
export function build_cost(name, n) {
  n = Math.max(n, 0);
  switch (name) {
    case "city": case "port": case "factory": return minf(1000000.0, 125000.0 * 2.0 ** Math.min(n, 4));
    case "defense": return minf(250000.0, 50000.0 * (n + 1));
    case "sam": return minf(2250000.0, 1125000.0 * (n + 1));
    case "silo": return 1000000.0;
    case "warship": return minf(1000000.0, 250000.0 * (n + 1));
    case "artillery": return minf(750000.0, 150000.0 * (n + 1));
    case "airfield": return minf(1500000.0, 500000.0 * (n + 1));
    case "railgun": return minf(7500000.0, 2500000.0 * (n + 1));
    case "bunker": return minf(1500000.0, 500000.0 * (n + 1));
  }
  return -1.0;
}
export const train_gold = (rel, stops) => { let base = 25000.0; if (rel === "self") base = 10000.0; else if (rel === "ally") base = 35000.0; return maxf(5000.0, base - 5000.0 * Math.max(0, stops - 9)); };
export const defense_range_mult = (level) => (level <= 1 ? 1.0 : (150.0 - 480.0 / (level + 5)) / 70.0);
export const artillery_gap = (gap, level) => (level <= 1 ? gap : Math.max(1, Math.ceil(gap / level)));
export const roll_tail_p = (rate, extra) => (extra <= 0 ? 0.0 : rate <= 1 ? 1.0 : 1.0 - (1.0 - 1.0 / rate) ** extra);
export const mirv_split_k = (ft) => ft; // upstream: a MIRV bus splits on arrival at the aim (owner 2026-12-30: the 2/3 split custom is gone)
export const inner_frac = (kind) => { const o = NUKE_OUTER_FULL[kind]; return o > 0.0 ? NUKE_INNER_FULL[kind] / o : 0.0; };
export function strike_kill(kind, troops, src_full_tiles, s = 1.0) {
  const t = maxf(troops, 0.0);
  if (kind === N_SHELL) return minf(t, clampf(Math.floor(t * SHELL_KILL_FRAC), SHELL_KILL_MIN * s, SHELL_KILL_MAX * s));
  if (kind === N_AIRSTRIKE) return Math.floor(minf(t, minf(src_full_tiles * AIRSTRIKE_KILL_PER_TILE * s, t * AIRSTRIKE_KILL_FRAC)));
  if (kind === N_SLUG) return Math.floor(minf(t, minf(src_full_tiles * SLUG_KILL_PER_TILE * s, t * SLUG_KILL_FRAC)));
  return 0.0;
}
export const reinforce_troops = (troops, cap) => maxf(0.0, minf(Math.floor(cap * REINFORCE_FRACTION), Math.floor(cap) - Math.floor(troops)));
export function warhead_death(troops, max_troops, s = 1.0) { const m = maxf(max_troops, 1.0), excess = maxf(0.0, troops - 0.03 * m); return 500.0 * s * (1.0 - Math.exp(-2.0 * excess / m)); }
export const warship_max_hp = (vet) => idiv(WARSHIP_HP * (100 + clampi(vet, 0, 3) * 20), 100);
export function shell_damage(roll, vet) { let mult = (clampi(roll, 1, 5) - 1) * 25 + 200; if (vet > 0) mult = idiv(mult * (100 + vet * 20), 100); return round(250.0 / 250.0 * mult); }
export function train_saturation(units) {
  const boost = 1.0 + 0.5 * Math.exp(-units / 30.0), damping = 1.0 - sigmoid(units, Math.log(2.0) / 100.0, 560.0), plateau = 0.25 * (1.0 - sigmoid(units, Math.log(2.0) / 150.0, 900.0));
  return boost * maxf(damping, plateau);
}
export const train_spawn_rate = (owner_factories, train_units) => Math.max(1, Math.floor(((owner_factories + 10) * 15.0) / train_saturation(train_units)));
export const nuke_kind_from_name = (name) => NUKE_NAMES.indexOf(name);
export function nuke_cost_named(name, mirvs_launched = 0) {
  const k = nuke_kind_from_name(name); if (k < 0 || k === N_WARHEAD || k === N_SHELL) return -1.0;
  if (k === N_MIRV) return NUKE_COST[k] + MIRV_COST_STEP * Math.max(mirvs_launched, 0);
  return NUKE_COST[k];
}

// ---- Vector2 in float32 (Godot's real_t): a point is [x, y] of float32 values ----
const v2 = (x, y) => [f32(x), f32(y)];
const v2sub = (a, b) => [f32(a[0] - b[0]), f32(a[1] - b[1])];
const v2add = (a, b) => [f32(a[0] + b[0]), f32(a[1] + b[1])];
const v2mul = (a, s) => { s = f32(s); return [f32(a[0] * s), f32(a[1] * s)]; };
const v2len = (a) => f32(Math.sqrt(f32(f32(a[0] * a[0]) + f32(a[1] * a[1]))));
const v2dist = (a, b) => { const dx = f32(a[0] - b[0]), dy = f32(a[1] - b[1]); return f32(Math.sqrt(f32(f32(dx * dx) + f32(dy * dy)))); };
const v2lerp = (a, b, w) => { w = f32(w); return [f32(a[0] + f32(w * f32(b[0] - a[0]))), f32(a[1] + f32(w * f32(b[1] - a[1])))]; };

/** SimRules: the per-map rule instance (kl = the map's k_lin) */
export class SimRules {
  constructor(kl = 1.0) {
    this.ts = 1.0; this.tile_norm = 1.0; this.growth_mult = 1.0; this.attack_speed_mult = 1.0; this.gold_mult = 1.0; this.ai_rate_mult = 1.0;
    this.pop_cap_mode = 2; this.pop_k = 1.0 / 300.0; this.log_mid = Math.log(300000.0);
    this.priority_f4 = new Int32Array(15); this.set_k(kl);
  }
  set_k(kl) {
    this.k_lin = kl; this.k_area = kl * kl; this.legacy_lin = (2000.0 / 1024.0) / kl; this.spawn_radius = 4.0 / kl;
    this.tribe_spawn_min_dist = 30.0 / kl; this.nation_spawn_delta = 25.0 / kl; this.max_tiles_per_tick = Math.max(1, Math.floor(572.0 / this.k_area));
    this.defense_range = 30.0 / kl; this.struct_min_dist = 15.0 / kl;
    for (let tt = 0; tt < 3; tt++) for (let n = 0; n < 5; n++) this.priority_f4[tt * 5 + n] = 4 - 2 * n + Math.floor(2.0 * PRIORITY_MAG[tt] + 0.5);
  }
  start_troops(kind, diff) { if (kind === KIND_TRIBE) return START_TROOPS_TRIBE * this.ts; if (kind === KIND_NATION) return NATION_START_TROOPS[clampi(diff, 0, 2)] * this.ts; return START_TROOPS_HUMAN * this.ts; }
  set_troop_scale(on) { this.ts = on ? TROOP_SCALE : 1.0; }
  is_1to1() { return this.ts !== 1.0; }
  city_troops_shown() { return this.is_1to1() ? CITY_POP_BONUS : CITY_TROOPS; }
  max_troops(kind, tiles, cities, diff) {
    const m = 2.0 * (maxf(tiles * this.k_area, 0.0) ** 0.6 * 1000.0 + 50000.0) + cities * CITY_TROOPS;
    if (kind === KIND_TRIBE) return m / 3.0; if (kind === KIND_NATION) return m * NATION_TROOP_MULT[clampi(diff, 0, 2)]; return m;
  }
  max_troops_pop(kind, tiles, pop, avg_pop, cities, diff, with_floor = true) {
    let m;
    if (this.pop_cap_mode === 2) { m = maxf(pop, 0.0) + cities * CITY_POP_BONUS; if (with_floor && kind !== KIND_TRIBE) m = maxf(m, MIN_CAP_1TO1); }
    else if (this.pop_cap_mode === 0) m = CAP_BASE + maxf(pop, 0.0) * this.pop_k + cities * CITY_TROOPS_NERF;
    else { const eff = POP_LAND_W * tiles + (1.0 - POP_LAND_W) * maxf(pop, 0.0) / maxf(avg_pop, 1.0); m = CAP_BASE + CAP_K * maxf(eff * this.tile_norm, 0.0) ** CAP_EXP + cities * CITY_TROOPS_NERF; }
    if (kind === KIND_TRIBE) return m / 3.0; if (kind === KIND_NATION) return m * NATION_TROOP_MULT[clampi(diff, 0, 2)]; return m;
  }
  troop_growth(kind, troops, cap, diff) {
    if (troops > cap) return cap - troops;
    let add = this.ts * (10.0 + maxf(troops / this.ts, 0.0) ** 0.73 / 4.0) * (1.0 - troops / maxf(cap, 1.0)) * this.growth_mult;
    if (kind === KIND_TRIBE) add *= 0.5; else if (kind === KIND_NATION) add *= NATION_GROWTH_MULT[clampi(diff, 0, 2)];
    return minf(troops + add, cap) - troops;
  }
  troop_growth_applied(kind, troops, cap, diff) { const g = this.troop_growth(kind, troops, cap, diff); return g >= 0.0 ? Math.floor(g) : -Math.floor(-g); }
  gold_per_tick(kind) { return (kind === KIND_TRIBE ? TRIBE_GOLD_PER_TICK : GOLD_PER_TICK) * this.gold_mult; }
  conquer_gold(victim_kind, victim_gold) { return victim_gold * (victim_kind === KIND_HUMAN ? 0.5 : 1.0); }
  large_territory_bonus(src_full_tiles, depth) { return 1.0 - depth * sigmoid(Math.log(maxf(src_full_tiles, 1.0)), 2.5, this.log_mid); }
  sam_range(level) { return ((150.0 - 480.0 / (Math.max(level, 1) + 5)) * SAM_RADIUS_MULT) / this.k_lin; }
  trade_gold(path_tiles) { const d = path_tiles * this.k_lin; return 75000.0 / (1.0 + Math.exp(-0.03 * (d - 300.0))) + 50.0 * d; }
  human_grace_ticks(diff) { return HUMAN_GRACE_TICKS[clampi(diff, 0, 2)]; }
  place_search_r() { return 15.0 / this.k_lin; }
  port_spawn_manhattan() { return 20.0 / this.k_lin; }
  ship_tiles_per_s() { return 10.0 / this.k_lin; }
  alt_landing_r() { return Math.max(3, Math.ceil(6.0 / this.k_lin)); }
  trade_saturation(ships) {
    const boost = 1.0 + 0.45 * Math.exp(-ships / 120.0), damping = 1.0 - sigmoid(ships, Math.log(2.0) / 50.0, 330.0), plateau = 0.25 * (1.0 - sigmoid(ships, Math.log(2.0) / 100.0, 800.0));
    return boost * maxf(damping, plateau);
  }
  trade_spawn_rate(rejections, ships) { return Math.max(1, Math.floor(100.0 / (rejections + 1) / this.trade_saturation(ships))); }
  nuke_radii_full_scaled(kind) { return v2(f32(NUKE_INNER_FULL[kind]) / f32(this.k_lin), f32(NUKE_OUTER_FULL[kind]) / f32(this.k_lin)); }
  sam_range_at(level, ticks_since_upgrade) {
    const r = this.sam_range(level); if (level <= 1 || ticks_since_upgrade >= SAM_UPGRADE_TICKS) return r;
    const r0 = this.sam_range(level - 1); return r0 + ((r - r0) * maxf(ticks_since_upgrade, 0)) / SAM_UPGRADE_TICKS;
  }
  sam_ticks_to(manhattan_tiles) { return Math.ceil((manhattan_tiles * this.k_lin) / SAM_MISSILE_SPEED_FULL); }
  munition_flight_ticks(dist_tiles, kind) { return Math.max(1, Math.ceil((dist_tiles * this.k_lin) / NUKE_SPEED_FULL[clampi(kind, 0, NUKE_SPEED_FULL.length - 1)])); }
  artillery_range(level = 1) { return (ARTILLERY_RANGE_FULL * defense_range_mult(level)) / this.k_lin; }
  airfield_range(level = 1) { return (AIRFIELD_RANGE_FULL * defense_range_mult(level)) / this.k_lin; }
  strike_radius(kind) { return NUKE_OUTER_FULL[kind] / this.k_lin; }
  mrv_near() { return MRV_NEAR_FULL / this.k_lin; }
  mrv_far() { return MRV_FAR_FULL / this.k_lin; }
  shell_flight_ticks(dist_tiles) { return Math.max(1, Math.ceil((dist_tiles * this.k_lin) / SHELL_SPEED_FULL)); }
  warship_range() { return WARSHIP_RANGE_FULL / this.k_lin; }
  warship_patrol() { return WARSHIP_PATROL_FULL / this.k_lin; }
  warship_tiles_per_tick(hunting) { return (hunting ? 2.0 : 1.0) / this.k_lin; }
  train_tiles_per_tick() { return TRAIN_SPEED_FULL / this.k_lin; }
  road_min_tiles() { return 15.0 / this.k_lin; }
  road_max_tiles() { return 110.0 / this.k_lin; }
  rail_max_path() { return (110.0 * 1.4142) / this.k_lin; }
  launch_range(kind) { return kind === N_AIRSTRIKE ? AIRFIELD_RANGE_FULL / this.k_lin : kind === N_SHELL ? ARTILLERY_RANGE_FULL / this.k_lin : 0.0; }
  mirv_spread() { return Math.trunc(1500.0 / this.k_lin); }
  /** a Vector2 [x, y] (float32 values) */
  nuke_radii(kind) {
    if (kind === N_MIRV) return v2(0.0, this.mirv_spread());
    if (kind < 0 || kind >= NUKE_OUTER_FULL.length) return [0, 0];
    return v2(f32(NUKE_INNER_FULL[kind]) / f32(this.k_lin), f32(NUKE_OUTER_FULL[kind]) / f32(this.k_lin));
  }
  nuke_flight_ticks(dist_tiles, kind = N_ATOM) { return this.munition_flight_ticks(dist_tiles, kind); }
  /** the arc of a nuke from sp to dp (Vector2s): {pts: Float32Array [x0,y0,x1,y1,...], lens: Float32Array, length} */
  nuke_arc(H, sp, dp) {
    const dd = v2sub(dp, sp), hmax = maxf(v2len(dd) / 3.0, NUKE_ARC_MIN_HEIGHT_FULL / this.k_lin);
    const p1 = v2(sp[0] + dd[0] / 4.0, clampf(sp[1] + dd[1] / 4.0 - hmax, 0.0, H - 1)), p2 = v2(sp[0] + (dd[0] * 3.0) / 4.0, clampf(sp[1] + (dd[1] * 3.0) / 4.0 - hmax, 0.0, H - 1));
    const n = NUKE_ARC_SAMPLES, pts = new Float32Array((n + 1) * 2), lens = new Float32Array(n + 1);
    let total = 0.0, prev = sp;
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1.0 - t;
      const pt = v2add(v2add(v2add(v2mul(sp, u * u * u), v2mul(p1, 3.0 * u * u * t)), v2mul(p2, 3.0 * u * t * t)), v2mul(dp, t * t * t));
      if (i > 0) total += v2dist(pt, prev);
      pts[i * 2] = pt[0]; pts[i * 2 + 1] = pt[1]; lens[i] = total; prev = pt;
    }
    return { pts, lens, length: total };
  }
  munition_arc(H, sp, dp, kind) {
    if (kind < 0 || !NUKE_FLAT[kind]) return this.nuke_arc(H, sp, dp);
    const len = v2dist(sp, dp); return { pts: new Float32Array([sp[0], sp[1], dp[0], dp[1]]), lens: new Float32Array([0.0, len]), length: len };
  }
  nuke_arc_ticks(arc, kind = N_ATOM) { return Math.max(1, Math.ceil((arc.length * this.k_lin) / NUKE_SPEED_FULL[clampi(kind, 0, NUKE_SPEED_FULL.length - 1)])); }
}
/** SimRules.nuke_arc_at(arc, s): the point (Vector2) a fraction s of the way along the arc */
export function nuke_arc_at(arc, s) {
  const { pts, lens } = arc, total = arc.length;
  if (total <= 0.0) return [pts[0], pts[1]];
  const want = clampf(s, 0.0, 1.0) * total; let lo = 0, hi = lens.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (lens[mid] < want) lo = mid; else hi = mid; }
  const seg = lens[hi] - lens[lo], f = seg > 0.0 ? (want - lens[lo]) / seg : 0.0;
  return v2lerp([pts[lo * 2], pts[lo * 2 + 1]], [pts[hi * 2], pts[hi * 2 + 1]], f);
}
