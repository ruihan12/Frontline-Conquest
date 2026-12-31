# Port of RoWorld src/shared/Core/Rules.luau (AGPL-3.0, lukechatton/roworld).
# All constants are in "full-size tiles" like the source; k_lin = full-size tiles per one of our tiles.
# Our MIRV is NOT taken from here (the user keeps the original un-nerfed MIRV in main.gd).
extends RefCounted
class_name SimRules

const TICK_RATE := 10
const KIND_HUMAN := 0
const KIND_NATION := 1
const KIND_TRIBE := 2

# our terrain code (mtn[]: 0 plains, 1 highland, 2 mountain) -> source index (2,3,4)
const ATTACK_MAG := [80.0, 100.0, 120.0]
const ATTACK_TILE_COST := [16.5, 20.0, 25.0]
const PRIORITY_MAG := [1.0, 1.5, 2.0]

const START_TROOPS_HUMAN := 25000.0
const START_TROOPS_TRIBE := 10000.0
const NATION_START_TROOPS := [12500.0, 18750.0, 25000.0]
const NATION_TROOP_MULT := [0.5, 0.75, 1.0]
const NATION_GROWTH_MULT := [0.9, 0.95, 1.0]
const CITY_TROOPS := 250000.0
const DEFAULT_TRIBES := 400
const SOLO_COUNTDOWN_TICKS := 50

const GOLD_PER_TICK := 100.0
const TRIBE_GOLD_PER_TICK := 50.0

const LARGE_ATTACKER_DEPTH := 0.7
const LARGE_DEFENDER_DEPTH := 0.3
const LARGE_ATTACKER_SPEED_DEPTH := 0.73
const BOT_DEFENDER_LOSS_MULT := 0.7
const TERRA_NULLIUS_COST_SCALE := 2000.0
const TERRA_NULLIUS_MIN_COST := 5.0
const TERRA_NULLIUS_MAX_COST := 100.0
const ATTACKER_LOSS_BASE := 0.463
const ATTACKER_LOSS_PER_DENSITY := 0.0039
const SPEED_COST_DIVISOR := 8.55
const BORDER_JITTER := 5
const PRIORITY_BASE := 10
const PRIORITY_RAND := 7
const RETREAT_KEEP := 0.75
const RETREAT_DELAY_TICKS := 20
const ANNEX_BELOW_FULL_TILES := 100.0
const ATTACK_UPDATE_TICKS := 10
const DEFENSE_POST_MAG := 4.5  # CUSTOM: owner 2026-12-08, "nerf outposts by 0.9x" (upstream 5.0; read as the Defense Post)
const DEFENSE_POST_COST := 3.0
const DEFENSE_POST_SHOOTS := false        # Rules.luau 727 (match option; sim_ws.defense_posts_shoot)
const DEFENSE_POST_SHELL_TICKS := 100
const DEFENSE_POST_TARGET_FULL := 75.0
const TRAITOR_DEFENSE_DEBUFF := 0.5
const TRAITOR_SPEED_DEBUFF := 0.8
const HOSTILE_TICKS := 600
const WIN_SHARE := 0.8  # upstream 0.8 (a custom 0.95 from 2026-11-28 to 2026-12-17; owner 2026-12-17 "make the win required % 80")
const MAX_BOATS_PER_OWNER := 3
const MAX_BOATS_PLAYER := 10
const BOAT_ATTACK_FRACTION := 0.2
const HUMAN_GRACE_TICKS := [3000, 1800, 1200]
const HUMAN_GRACE_JITTER := 900
const MAX_AI_WARS_ON_HUMAN := [1, 2, 3]
# Spawn shield (matches with other people, not solo): no one can attack a person for this many ticks
# from the start of play; attacking a person or nation drops one's own shield.
const SPAWN_SHIELD_TICKS := 300
# Smart bot players are no harsher towards players than this difficulty's AI (Easy).
const SMART_VS_PLAYERS := 0
const CAPITULATE_AGE := 12000
const CAPITULATE_SHARE := 0.02
const CAPITULATE_RATIO := 8.0
const CAPITULATE_GAP := 300

var k_lin := 1.0
var k_area := 1.0
var legacy_lin := 1.0
var spawn_radius := 4.0
var tribe_spawn_min_dist := 30.0
var nation_spawn_delta := 25.0
var max_tiles_per_tick := 572
var defense_range := 30.0
var struct_min_dist := 15.0
var priority_f4 := PackedInt32Array()
var log_mid := log(300000.0)

func _init(kl := 1.0) -> void:
	set_k(kl)

func set_k(kl: float) -> void:
	k_lin = kl
	k_area = kl * kl
	legacy_lin = (2000.0 / 1024.0) / kl
	spawn_radius = 4.0 / kl
	tribe_spawn_min_dist = 30.0 / kl
	nation_spawn_delta = 25.0 / kl
	max_tiles_per_tick = maxi(1, int(floor(572.0 / k_area)))
	defense_range = 30.0 / kl
	struct_min_dist = 15.0 / kl
	priority_f4.resize(15)
	for tt in 3:
		for n in 5:
			priority_f4[tt * 5 + n] = 4 - 2 * n + int(floor(2.0 * PRIORITY_MAG[tt] + 0.5))

static func sigmoid(v: float, decay: float, mid: float) -> float:
	return 1.0 / (1.0 + exp(-decay * (v - mid)))

func start_troops(kind: int, diff: int) -> float:
	if kind == KIND_TRIBE: return START_TROOPS_TRIBE * ts
	if kind == KIND_NATION: return NATION_START_TROOPS[clampi(diff, 0, 2)] * ts
	return START_TROOPS_HUMAN * ts

# ---- Real-pop 1:1 (docs/REAL_POP_1TO1.md): troops are people ----
# TROOP_SCALE: people per upstream internal troop, anchored on the USA (348M people / upstream's 1.17M cap).
# `ts` is the scale in force for the current match: TROOP_SCALE in the 1:1 mode (pop_cap_mode 2 on a map
# with baked population), 1.0 otherwise, so the normal game is unchanged. Rule: absolute troop amounts x ts,
# coefficients on troops per tile / ts, nonlinear formulas of troops as ts * f(troops / ts).
const TROOP_SCALE := 297.0
# A city level adds the mean population of a Chinese urban centre (GHSL Degree of Urbanisation: 4-connected
# 30" cells >= 1500 people/km2, holes filled, cluster >= 50,000 people; GHS-POP 2025; 2021 centres in China,
# 625.3M people; tools/china_city_pop.py).
const CITY_POP_BONUS := 309416.0
# "make land cheaper" (1:1 only): taking a neutral tile costs the attacker
#   (terrain mag / 100) * (nl / 0.2) * (NEUTRAL_LOSS_FLOOR + NEUTRAL_LOSS_POP_FRAC * people on the tile)
# instead of the flat mag * ts * nl (~5.9k people a plains tile), so empty land is nearly free and dense land
# stays expensive. MIN_CAP_1TO1 is a cap floor (before the tribe /3 and difficulty multipliers) so 0-pop
# nations (not tribes) still regrow and expand slowly instead of freezing at a 0 cap.
const NEUTRAL_LOSS_FLOOR := 60.0
const NEUTRAL_LOSS_POP_FRAC := 0.25
const MIN_CAP_1TO1 := 300000.0
var ts := 1.0

func set_troop_scale(on: bool) -> void:
	ts = TROOP_SCALE if on else 1.0

func is_1to1() -> bool:
	return ts != 1.0

# What a city level adds to the cap, for the HUD.
func city_troops_shown() -> float:
	return CITY_POP_BONUS if is_1to1() else CITY_TROOPS

# Upstream Rules.max_troops (Rules.luau:139-148): 2 * ((tiles * K_AREA)^0.6 * 1000 + 50000) + cities * 250k.
# Kept aliases so leftover references still compile; they are not used by vanilla max_troops.
const CAP_BASE := 5000.0
const CAP_K := 6200.0
const CAP_EXP := 0.41
var tile_norm := 1.0
const CITY_TROOPS_NERF := 25000.0
const OVERCAP_DECAY := 0.02  # unused (upstream snaps over-cap armies to the cap)
# Pacing multipliers: 1.0 = upstream (vanilla).
var growth_mult := 1.0
var attack_speed_mult := 1.0   # >1 = faster conquest (divides tile time cost)
var gold_mult := 1.0
var ai_rate_mult := 1.0         # 1.0 = upstream AI attack cadence

func max_troops(kind: int, tiles: int, cities: int, diff: int) -> float:
	# Rules.luau:140  m = 2 * ((tiles * K_AREA)^0.6 * 1000 + 50000) + cities * 250000
	var m := 2.0 * (pow(maxf(float(tiles) * k_area, 0.0), 0.6) * 1000.0 + 50000.0) + float(cities) * CITY_TROOPS
	if kind == KIND_TRIBE: return m / 3.0
	if kind == KIND_NATION: return m * NATION_TROOP_MULT[clampi(diff, 0, 2)]
	return m

## Share of all contestable land (SimState.land_share, SimState.luau:610-611).
static func land_share(tiles: int, contestable: int) -> float:
	return float(tiles) / maxf(float(contestable), 1.0)

## Progress toward victory: owned tiles / (contestable land minus fallout), fallout left out of both sides.
## UICtx.win_share (UICtx.luau:1324-1337); Sim._check_victory uses the same denominator (Sim.luau:1699).
static func win_share(tiles: int, contestable: int, fallout: int) -> float:
	return float(tiles) / maxf(float(contestable - fallout), 1.0)

## True when `tiles` meets Rules.WIN_SHARE of (contestable - fallout). Sim.luau:1699.
static func dominates(tiles: int, contestable: int, fallout: int) -> bool:
	return float(tiles) >= WIN_SHARE * float(contestable - fallout)

# TEST ONLY (USE_REAL_POP): troop cap from real population. pop_cap_mode
#   0 "linear" (default):  cap = CAP_BASE + pop * pop_k + cities   (Ruihan: army = people x k)
#   1 "density": the normal concave tile curve, fed population-equivalent tiles
#                tiles_eff = POP_LAND_W * tiles + (1 - POP_LAND_W) * pop / avg_pop_per_tile
# pop_k = 1/300 matches upstream's own cap for the USA: upstream Rules.luau:140 maxTroops =
# 2 * ((tiles * K_AREA)^0.6 * 1000 + 50000) gives 1.17M internal troops for the USA's ~35.3k full-size
# World tiles (shown as 117K: NumberFormat.render_troops divides by 10; this port shows raw counts).
# 348M / 300 + 5000 = 1.17M. China 4.77M, India 4.99M, Russia 0.50M, the World 27.3M.
# (1/1750: USA 204k, China 822k, India 859k, Russia 89k, World 4.69M.)
#   2 "1:1" (default): cap = the people owned + CITY_POP_BONUS per city level, troops are people (ts = 297)
var pop_cap_mode := 2
var pop_k := 1.0 / 300.0
const POP_LAND_W := 0.25

func max_troops_pop(kind: int, tiles: int, pop: float, avg_pop: float, cities: int, diff: int, with_floor := true) -> float:
	var m: float
	if pop_cap_mode == 2:
		m = maxf(pop, 0.0) + cities * CITY_POP_BONUS
		# floor for nations and humans only (spawns bound start troops without it: empty spawns start empty);
		# 0-pop tribes keep a 0 cap so they stay absorbable and die out
		if with_floor and kind != KIND_TRIBE: m = maxf(m, MIN_CAP_1TO1)
	elif pop_cap_mode == 0:
		m = CAP_BASE + maxf(pop, 0.0) * pop_k + cities * CITY_TROOPS_NERF
	else:
		var eff := POP_LAND_W * float(tiles) + (1.0 - POP_LAND_W) * maxf(pop, 0.0) / maxf(avg_pop, 1.0)
		m = CAP_BASE + CAP_K * pow(maxf(eff * tile_norm, 0.0), CAP_EXP) + cities * CITY_TROOPS_NERF
	if kind == KIND_TRIBE: return m / 3.0
	if kind == KIND_NATION: return m * NATION_TROOP_MULT[clampi(diff, 0, 2)]
	return m

# troopIncreaseRate per tick: (10 + troops^0.73 / 4) * (1 - troops/max); above the cap the army
# snaps to the cap (upstream). OVERCAP_DECAY is unused (kept for reference).
func troop_growth(kind: int, troops: float, cap: float, diff: int) -> float:
	if troops > cap:
		return cap - troops  # upstream troopIncreaseRate: min(troops + add, max) snaps an over-cap army to the cap
	# (1:1: ts * f(troops / ts); ts = 1 is the plain upstream formula)
	var add := ts * (10.0 + pow(maxf(troops / ts, 0.0), 0.73) / 4.0) * (1.0 - troops / maxf(cap, 1.0)) * growth_mult
	if kind == KIND_TRIBE: add *= 0.5
	elif kind == KIND_NATION: add *= NATION_GROWTH_MULT[clampi(diff, 0, 2)]
	return minf(troops + add, cap) - troops

func troop_growth_applied(kind: int, troops: float, cap: float, diff: int) -> float:
	var g := troop_growth(kind, troops, cap, diff)
	return floor(g) if g >= 0.0 else -floor(-g)

func gold_per_tick(kind: int) -> float:
	return (TRIBE_GOLD_PER_TICK if kind == KIND_TRIBE else GOLD_PER_TICK) * gold_mult

func conquer_gold(victim_kind: int, victim_gold: float) -> float:
	return victim_gold * (0.5 if victim_kind == KIND_HUMAN else 1.0)

func large_territory_bonus(src_full_tiles: float, depth: float) -> float:
	return 1.0 - depth * sigmoid(log(maxf(src_full_tiles, 1.0)), 2.5, log_mid)

static func fallout_modifier(ratio: float) -> float:
	return 5.0 - clampf(ratio, 0.0, 1.0) * 2.0

static func neutral_loss_per_mag(kind: int) -> float:
	return 1.0 / (10.0 if kind == KIND_TRIBE else 5.0)

# Structure prices (Rules.build_cost). Nukes are priced elsewhere (MIRV kept original).
static func build_cost(kind_name: String, n: int) -> float:
	n = maxi(n, 0)
	match kind_name:
		"city", "port", "factory": return minf(1000000.0, 125000.0 * pow(2.0, mini(n, 4)))
		"defense": return minf(250000.0, 50000.0 * (n + 1))
		"sam": return minf(2250000.0, 1125000.0 * (n + 1))
		"silo": return 1000000.0
		"warship": return minf(1000000.0, 250000.0 * (n + 1))
		"artillery": return minf(750000.0, 150000.0 * (n + 1))
		"airfield": return minf(1500000.0, 500000.0 * (n + 1))
		"railgun": return minf(7500000.0, 2500000.0 * (n + 1))
		"bunker": return minf(1500000.0, 500000.0 * (n + 1))
	return -1.0

# Vanilla: SAM range and reload are upstream's (Rules.luau 213 / 235). These stay at 1.0 for old callers.
const SAM_RADIUS_MULT := 1.0
const SAM_RELOAD_MULT := 1.0

func sam_range(level: int) -> float:
	return (150.0 - 480.0 / (maxi(level, 1) + 5)) * SAM_RADIUS_MULT / k_lin

# tradeShipGold(dist): dist = full-size tiles sailed
func trade_gold(path_tiles: float) -> float:
	var d := path_tiles * k_lin
	return 75000.0 / (1.0 + exp(-0.03 * (d - 300.0))) + 50.0 * d

static func train_gold(rel: String, stops: int) -> float:
	var base := 25000.0
	if rel == "self": base = 10000.0
	elif rel == "ally": base = 35000.0
	return maxf(5000.0, base - 5000.0 * maxi(0, stops - 9))

func human_grace_ticks(diff: int) -> int:
	return HUMAN_GRACE_TICKS[clampi(diff, 0, 2)]

# ---- Stage 2: naval + placement ----
# CUSTOM: (owner request 2026-12-02, "also add to customs: Defense post upgrading, railgun upgrading, airfield
# upgrading, Artillery upgrading, Level cap should be 9999", then 999 on 2026-12-08) defense post (3), artillery (10), airfield (14) and
# railgun (15) level up too; upstream Rules.UPGRADABLE is city, port, factory, SAM, silo (UPGRADABLE_UPSTREAM, the
# AI's list). What a level gives: every kind, one more full HP bar (damage_struct); SAM / silo / airfield / railgun,
# one more loaded shot (ready_missiles); artillery, a gap between shells / level (artillery_gap); defense post, a wider
# protection radius on the SAM range curve (defense_range_mult).
const UPGRADABLE_K := [0, 1, 2, 3, 4, 5, 10, 14, 15, 17]  # city, port, factory, post, SAM, silo, artillery, airfield, railgun, bunker (17: owner 2026-12-08)
const UPGRADABLE_UPSTREAM := [0, 1, 2, 4, 5]
# CUSTOM: highest structure level (owner request 2026-12-02: 9999; owner 2026-12-08: 999, "capped at lvl 999 and not go further"; upstream has none).
const LEVEL_CAP := 999
# Per-level rolls (ports' trade ships, factories' trains) roll one by one up to this many levels; past it the rest
# collapse into one draw with the same chance, so a structure past it (none now, the cap is 999) costs no more than a level-1000 one.
const LEVEL_ROLLS := 1000
# Levels that load one more shot each (SimNukes.ready_missiles): SAM, silo, airfield, railgun.
const SLOT_KINDS := [4, 5, 14, 15]

## CUSTOM: defense post protection radius multiplier for `level` (the SAM range curve, 150 - 480 / (level + 5),
## over its level-1 value 70): 1.0, 1.16, 1.29 ... up to 2.14.
static func defense_range_mult(level: int) -> float:
	if level <= 1: return 1.0
	return (150.0 - 480.0 / float(level + 5)) / 70.0

## CUSTOM: artillery gap between shells (ticks) at `level`: the level-1 gap / level, rounded up.
static func artillery_gap(gap: int, level: int) -> int:
	if level <= 1: return gap
	return maxi(1, ceili(float(gap) / float(level)))

## The tail of a per-level roll past LEVEL_ROLLS: the chance that `extra` more rolls of 1-in-`rate` hit at least once.
static func roll_tail_p(rate: int, extra: int) -> float:
	if extra <= 0: return 0.0
	if rate <= 1: return 1.0
	return 1.0 - pow(1.0 - 1.0 / float(rate), float(extra))
const TRADE_SHORT_RANGE_FULL := 300.0
const BOAT_SEARCHES_PER_S := 2

func place_search_r() -> float: return 15.0 / k_lin
func port_spawn_manhattan() -> float: return 20.0 / k_lin
# transports / trade ships: 1 full-size tile per tick -> our tiles per sim second
func ship_tiles_per_s() -> float: return 10.0 / k_lin
func alt_landing_r() -> int: return maxi(3, ceili(6.0 / k_lin))

func trade_saturation(ships: int) -> float:
	var boost := 1.0 + 0.45 * exp(-ships / 120.0)
	var damping := 1.0 - sigmoid(ships, log(2.0) / 50.0, 330.0)
	var plateau := 0.25 * (1.0 - sigmoid(ships, log(2.0) / 100.0, 800.0))
	return boost * maxf(damping, plateau)

func trade_spawn_rate(rejections: int, ships: int) -> int:
	return maxi(1, int(floor(100.0 / (rejections + 1) / trade_saturation(ships))))

# ---- Phase 1 (port1): upstream Rules.luau arsenal / nukes / warships / trains / diplomacy ----
# Every number below is copied from src/shared/Core/Rules.luau (ae7a350). Full-size distances are
# divided by k_lin where used; tile counts multiplied by k_area; times are sim ticks (10/s).
# Nuke kinds (Defs.N_*): 0 atom, 1 hydrogen, 2 MIRV, 3 warhead, 4 mega, 5 MRV, 6 shell, 7 airstrike, 8 slug.
const N_ATOM := 0
const N_HYDROGEN := 1
const N_MIRV := 2
const N_WARHEAD := 3
const N_MEGA := 4
const N_MRV := 5
const N_SHELL := 6
const N_AIRSTRIKE := 7
const N_SLUG := 8
const N_EMP := 9  # CUSTOM (owner 2026-12-07): kills nobody; shuts structures in its radius for EMP_SECS (Bunkers shield)
# our build ids -> Defs.N_*
const NUKE_KIND_OF := {7: N_ATOM, 8: N_HYDROGEN, 9: N_MIRV, 11: N_MEGA, 12: N_MRV, 18: N_EMP}
const NUKE_COST := [750000.0, 5000000.0, 25000000.0, 0.0, 2500000.0, 3750000.0, 0.0, 0.0, 0.0, 1500000.0]
const MIRV_COST_STEP := 15000000.0  # applied: main.nuke_cost adds it per MIRV launched this match
const NUKE_INNER_FULL := [12.0, 80.0, 0.0, 12.0, 24.0, 12.0, 0.0, 0.0, 0.0, 0.0]
# shell / air strike / slug radii x2.5 (owner custom 2026-11-28, STRIKE_BUFF); upstream 1.5, 15, 5
const NUKE_OUTER_FULL := [30.0, 100.0, 0.0, 18.0, 60.0, 30.0, 3.75, 37.5, 12.5, 90.0]
const NUKE_INTERCEPT_P := [1.0, 1.0, 0.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 1.0]
const NUKE_SPEED_FULL := [10.0, 10.0, 15.0, 22.0, 10.0, 10.0, 6.0, 8.0, 80.0, 10.0]
const NUKE_FLAT := [false, false, false, false, false, false, true, true, true, false]
const MIRV_WARHEADS := 1000000000  # CUSTOM (owner 2026-12-31, "raise the MIRV missile cap to 999", then "change it to inf"; upstream 350): no cap in practice, the count follows the target's land at the 55-tile spacing
# Upstream SimNukes: a MIRV bus splits on arrival at the aim, at launch tick + the flight (owner 2026-12-30, "revert MIRV
# to upstream physics": the 2/3 split custom of 2026-11-29 is gone; the function stays so every caller names the rule once).
static func mirv_split_k(ft: int) -> int:
	return ft
const NUKE_ALLIANCE_BREAK_FULL := 100.0
const NUKE_GRUDGE_TICKS := 3000
const SAM_COOLDOWN_TICKS := 90
const SILO_COOLDOWN_TICKS := 90
const SAM_UPGRADE_TICKS := 45
const SAM_MAX_RANGE_FULL := 150.0
const SAM_MISSILE_SPEED_FULL := 12.0
const NUKE_TARGETABLE_FULL := 150.0
const SAM_CAND_REFRESH_TICKS := 30
# Defs.S_* order: city, port, factory, defense, sam, silo, artillery, airfield, railgun
const BUILD_TICKS := [20, 50, 20, 50, 300, 100, 80, 100, 150]
const STRUCT_HP := [1000, 1000, 1000, 600, 1000, 1000, 600, 800, 1000, 1500]
const RELOAD_TICKS := [0, 0, 0, 0, 90, 90, 0, 300, 250, 0]
# our build ids -> Defs.S_*
const S_OF := {0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 10: 6, 14: 7, 15: 8, 17: 9}
const RAPID_RELOAD_MULT := 0.5
# CUSTOM (owner 2026-12-07): EMP. A structure it reaches (ports, factories, SAMs, silos, airfields, railguns, batteries) is shut
# for EMP_SECS unless a Bunker's BUNKER_RADIUS_FULL covers it. Only a SAM of level 2+ may shoot one down, and that slot then
# reloads EMP_SAM_RELOAD_X times as long; Rapid Reload only trims that to RAPID_RELOAD_EMP_MULT of it (180 -> 135 ticks).
const EMP_SECS := 30.0
const EMP_KINDS := [1, 2, 4, 5, 10, 14, 15]
const BUNKER_RADIUS_FULL := 30.0
const EMP_SAM_MIN_LEVEL := 2
const EMP_SAM_RELOAD_X := 2.0
const SAM_EMP_LOCK_TICKS := 100  # CUSTOM (owner 2026-12-09): a SAM that shot down any other bomb can't shoot an EMP down for 10 s
const RAPID_RELOAD_EMP_MULT := 0.75
const TRAITOR_EMP_COST_MULT := 0.80
# Owner custom (2026-11-28, "Buff all 3 by 2.5x", excluding reloads): artillery, air strike and railgun troop
# kills (per tile and % caps, the shell's min / max), structure damage, ranges and radii are upstream's x2.5.
# Reloads, battery gaps, cost, HP, build time and projectile speed stay upstream's.
const STRIKE_BUFF := 2.5
const ARTILLERY_RANGE_FULL := 112.5  # owner custom 2026-11-28: x2.5 (STRIKE_BUFF), upstream 45
const ARTILLERY_GAP_MIN := 40
const ARTILLERY_GAP_MAX := 70
const ARTILLERY_IDLE_TICKS := 20
const ARTILLERY_SAMPLES := 24
const SHELL_KILL_FRAC := 0.0144  # CUSTOM: owner 2026-12-18, artillery damage /5 (was 0.072 = x2.5 STRIKE_BUFF), upstream 0.0288
const SHELL_KILL_MIN := 720.0  # CUSTOM: owner 2026-12-18, /5 (was 3600), upstream 1440
const SHELL_KILL_MAX := 9600.0  # CUSTOM: owner 2026-12-18, /5 (was 48000), upstream 19200
const AIRFIELD_RANGE_FULL := 390.0  # owner custom 2026-11-28: x2.5 (STRIKE_BUFF), upstream 156
const AIRSTRIKE_KILL_PER_TILE := 150.0  # owner custom 2026-11-28: x2.5 (STRIKE_BUFF), upstream 60
const AIRSTRIKE_KILL_FRAC := 0.15  # owner custom 2026-11-28: x2.5 (STRIKE_BUFF), upstream 0.06
const SLUG_KILL_PER_TILE := 375.0  # owner custom 2026-11-28: x2.5 (STRIKE_BUFF), upstream 150
const SLUG_KILL_FRAC := 0.1  # owner custom 2026-11-28: x2.5 (STRIKE_BUFF), upstream 0.04
const STRIKE_DAMAGE := [0, 0, 0, 0, 0, 0, 75, 1500, 2500]  # owner custom 2026-11-28: x2.5 (STRIKE_BUFF), upstream 150, 600, 1000; artillery (col 6) /5 on 2026-12-18 (was 375)
# the MRV is upstream's Scattershot (owner 2026-12-24, "restore the MRV to the upstream physics, keep the name change"): an Atom Bomb that flies
# to the aim and detonates there, plus MRV_MIN..MRV_MAX warheads that come down MRV_NEAR..MRV_FAR full-size tiles around it
const MRV_MIN := 4
const MRV_MAX := 6
const MRV_NEAR_FULL := 28.0
const MRV_FAR_FULL := 46.0
const REINFORCE_COST := 100000.0
const REINFORCE_FRACTION := 0.20
const REINFORCE_COOLDOWN_TICKS := 300
# warships
const WARSHIP_HP := 1000
const WARSHIP_MAX_VET := 3
const WARSHIP_VET_TRANSPORTS := 10
const WARSHIP_VET_TRADES := 25
const WARSHIP_FIRE_TICKS := 20
const WARSHIP_RANGE_FULL := 130.0
const WARSHIP_PATROL_FULL := 100.0
const WARSHIP_DOCK_FULL := 5.0
const WARSHIP_PASSIVE_HEAL := 1
const WARSHIP_PASSIVE_HEAL_FULL := 150.0
const WARSHIP_PORT_HEAL_PER_LEVEL := 5
const WARSHIP_RETREAT_PCT := 75
const WARSHIP_MANUAL_NO_RETREAT_TICKS := 50
const SHELL_SPEED_FULL := 3.0
const SAFE_FROM_PIRATES_TICKS := 20
const SCAN_TICKS := 5
# trains
const TRUCKS_PER_FACTORY := 6
const TRAIN_UNITS := 6
const TRAIN_COOLDOWN_TICKS := 10
const TRAIN_SPEED_FULL := 2.0
# diplomacy
const ALLY_REQUEST_TICKS := 200
const ALLY_REQUEST_COOLDOWN_TICKS := 300
const ALLIANCE_TICKS := 3000
const ALLIANCE_EXTEND_WINDOW_TICKS := 300
const TRAITOR_TICKS := 450  # CUSTOM (owner 2026-12-07): 45 s (upstream 30 s)
# CUSTOM (owner 2026-12-07, "65% cut"): a traitor's land attacks lose this fraction of their power, so every tile costs
# 1 / TRAITOR_ATTACK_MULT times the troops (troops go 35% as far); posts work DEFENSE_POST_TRAITOR_X times as well
# against a traitor's attack; a traitor's nukes cost TRAITOR_NUKE_COST_MULT (game/nukes.gd).
const TRAITOR_ATTACK_MULT := 0.35
const DEFENSE_POST_TRAITOR_X := 2.0
const TRAITOR_NUKE_COST_MULT := 0.85
const AI_MAX_ALLIES := 3

func nuke_radii_full_scaled(kind: int) -> Vector2:
	return Vector2(NUKE_INNER_FULL[kind], NUKE_OUTER_FULL[kind]) / k_lin

# share of a blast radius that is the inner (always-fallout) disc: inner / outer of the source
static func inner_frac(kind: int) -> float:
	var o: float = NUKE_OUTER_FULL[kind]
	return NUKE_INNER_FULL[kind] / o if o > 0.0 else 0.0

func sam_range_at(level: int, ticks_since_upgrade: int) -> float:
	var r := sam_range(level)
	if level <= 1 or ticks_since_upgrade >= SAM_UPGRADE_TICKS: return r
	var r0 := sam_range(level - 1)
	return r0 + (r - r0) * maxf(ticks_since_upgrade, 0) / float(SAM_UPGRADE_TICKS)

func sam_ticks_to(manhattan_tiles: float) -> int:
	return int(ceil(manhattan_tiles * k_lin / SAM_MISSILE_SPEED_FULL))

func munition_flight_ticks(dist_tiles: float, kind: int) -> int:
	return maxi(1, int(ceil(dist_tiles * k_lin / NUKE_SPEED_FULL[clampi(kind, 0, NUKE_SPEED_FULL.size() - 1)])))

# CUSTOM (owner 2026-12-08, "levelled up airstrikes and artillery increase range like SAMs"): a battery's and an airfield's
# reach grows with its level on the SAM curve (defense_range_mult: 1.0, 1.16, 1.29 ... up to 2.14); level 1 is unchanged.
func artillery_range(level := 1) -> float: return ARTILLERY_RANGE_FULL * defense_range_mult(level) / k_lin
func airfield_range(level := 1) -> float: return AIRFIELD_RANGE_FULL * defense_range_mult(level) / k_lin
func strike_radius(kind: int) -> float: return NUKE_OUTER_FULL[kind] / k_lin
func mrv_near() -> float: return MRV_NEAR_FULL / k_lin
func mrv_far() -> float: return MRV_FAR_FULL / k_lin

# Rules.strike_kill: troops a shell / air strike / slug kills of an army with src_full_tiles under it
static func strike_kill(kind: int, troops: float, src_full_tiles: float, s := 1.0) -> float:
	var t := maxf(troops, 0.0)
	# (s: the 1:1 troop scale; the absolute floors / ceilings / per-tile kills are troop amounts)
	if kind == N_SHELL: return minf(t, clampf(floor(t * SHELL_KILL_FRAC), SHELL_KILL_MIN * s, SHELL_KILL_MAX * s))
	if kind == N_AIRSTRIKE: return floor(minf(t, minf(src_full_tiles * AIRSTRIKE_KILL_PER_TILE * s, t * AIRSTRIKE_KILL_FRAC)))
	if kind == N_SLUG: return floor(minf(t, minf(src_full_tiles * SLUG_KILL_PER_TILE * s, t * SLUG_KILL_FRAC)))
	return 0.0

static func reinforce_troops(troops: float, cap: float) -> float:
	return maxf(0.0, minf(floor(cap * REINFORCE_FRACTION), floor(cap) - floor(troops)))

# nukeDeathFactor for a warhead, per full-size tile: 500 * (1 - e^(-2 * excess / max))
static func warhead_death(troops: float, max_troops: float, s := 1.0) -> float:
	var m := maxf(max_troops, 1.0)
	var excess := maxf(0.0, troops - 0.03 * m)
	return 500.0 * s * (1.0 - exp(-2.0 * excess / m))

static func warship_max_hp(vet: int) -> int:
	return WARSHIP_HP * (100 + clampi(vet, 0, 3) * 20) / 100

static func shell_damage(roll: int, vet: int) -> int:
	var mult := (clampi(roll, 1, 5) - 1) * 25 + 200
	if vet > 0: mult = mult * (100 + vet * 20) / 100
	return int(round(250.0 / 250.0 * mult))

func shell_flight_ticks(dist_tiles: float) -> int:
	return maxi(1, int(ceil(dist_tiles * k_lin / SHELL_SPEED_FULL)))

func warship_range() -> float: return WARSHIP_RANGE_FULL / k_lin
func warship_patrol() -> float: return WARSHIP_PATROL_FULL / k_lin
func warship_tiles_per_tick(hunting: bool) -> float: return (2.0 if hunting else 1.0) / k_lin

static func train_saturation(units: float) -> float:
	var boost := 1.0 + 0.5 * exp(-units / 30.0)
	var damping := 1.0 - sigmoid(units, log(2.0) / 100.0, 560.0)
	var plateau := 0.25 * (1.0 - sigmoid(units, log(2.0) / 150.0, 900.0))
	return boost * maxf(damping, plateau)

static func train_spawn_rate(owner_factories: int, train_units: int) -> int:
	var rate := (owner_factories + 10) * 15.0
	return maxi(1, int(floor(rate / train_saturation(train_units))))

func train_tiles_per_tick() -> float: return TRAIN_SPEED_FULL / k_lin

# Roads (Rules.luau trainStationMin/MaxRange 15..110 full-size tiles, RAIL_LINK_HOPS 4, railroadMaxSize).
const RAIL_LINK_HOPS := 4
func road_min_tiles() -> float: return 15.0 / k_lin
func road_max_tiles() -> float: return 110.0 / k_lin
func rail_max_path() -> float: return 110.0 * 1.4142 / k_lin

# Rules.DEFAULT_ATTACK_RATIO (Rules.luau 641): the sim fallback when an order carries no ratio. The HUD
# stops are UICtx.RATIO_STOPS 10/25/35/50/75% with UICtx.DEFAULT_RATIO 25% (main.gd SHARES, share_i 1).
const DEFAULT_ATTACK_RATIO := 0.2

# Defs.NUKE_NAMES / Rules.nuke_cost (Rules.luau 836) / Rules.launch_range (985)
const NUKE_NAMES := ["atom", "hydrogen", "mirv", "warhead", "mega", "mrv", "shell", "airstrike", "slug", "emp"]
static func nuke_kind_from_name(kind_name: String) -> int:
	return NUKE_NAMES.find(kind_name)

static func nuke_cost_named(kind_name: String, mirvs_launched := 0) -> float:
	var k := nuke_kind_from_name(kind_name)
	if k < 0 or k == N_WARHEAD or k == N_SHELL: return -1.0
	if k == N_MIRV: return NUKE_COST[k] + MIRV_COST_STEP * maxi(mirvs_launched, 0)
	return NUKE_COST[k]

func launch_range(kind: int) -> float:
	if kind == N_AIRSTRIKE: return AIRFIELD_RANGE_FULL / k_lin
	if kind == N_SHELL: return ARTILLERY_RANGE_FULL / k_lin
	return 0.0


# ---- Nuke flight (Rules.luau 817-819, 847-916): MIRV spread, arc, flight time. All in OUR tiles.
const NUKE_ARC_MIN_HEIGHT_FULL := 50.0
const NUKE_ARC_SAMPLES := 96

# Rules.MIRV_SPREAD = trunc(1500 / K_LIN)
func mirv_spread() -> int:
	return int(1500.0 / k_lin)

# Rules.nuke_radii: (inner, outer) in our tiles; MIRV: (0, spread)
func nuke_radii(kind: int) -> Vector2:
	if kind == N_MIRV: return Vector2(0.0, float(mirv_spread()))
	if kind < 0 or kind >= NUKE_OUTER_FULL.size(): return Vector2.ZERO
	return Vector2(NUKE_INNER_FULL[kind], NUKE_OUTER_FULL[kind]) / k_lin

# Rules.nuke_flight_ticks
func nuke_flight_ticks(dist_tiles: float, kind := N_ATOM) -> int:
	return maxi(1, int(ceil(dist_tiles * k_lin / NUKE_SPEED_FULL[clampi(kind, 0, NUKE_SPEED_FULL.size() - 1)])))

# Rules.nuke_arc: cubic Bezier from `sp` to `dp` (tile centres, map space), control points a quarter and
# three quarters along raised by max(dist / 3, 50 full-size tiles) toward the top of the map (clamped to
# [0, H - 1]), sampled into an arc-length table. {pts: PackedVector2Array, lens: PackedFloat32Array, length}
func nuke_arc(H: int, sp: Vector2, dp: Vector2) -> Dictionary:
	var dd := dp - sp
	var hmax := maxf(dd.length() / 3.0, NUKE_ARC_MIN_HEIGHT_FULL / k_lin)
	var p1 := Vector2(sp.x + dd.x / 4.0, clampf(sp.y + dd.y / 4.0 - hmax, 0.0, float(H - 1)))
	var p2 := Vector2(sp.x + dd.x * 3.0 / 4.0, clampf(sp.y + dd.y * 3.0 / 4.0 - hmax, 0.0, float(H - 1)))
	var n := NUKE_ARC_SAMPLES
	var pts := PackedVector2Array(); pts.resize(n + 1)
	var lens := PackedFloat32Array(); lens.resize(n + 1)
	var total := 0.0
	var prev := sp
	for i in n + 1:
		var t := float(i) / float(n)
		var u := 1.0 - t
		var pt: Vector2 = sp * (u * u * u) + p1 * (3.0 * u * u * t) + p2 * (3.0 * u * t * t) + dp * (t * t * t)
		if i > 0: total += pt.distance_to(prev)
		pts[i] = pt; lens[i] = total
		prev = pt
	return {"pts": pts, "lens": lens, "length": total}

# Rules.munition_arc: the nuke arc for bombs, a straight line for the flat munitions
func munition_arc(H: int, sp: Vector2, dp: Vector2, kind: int) -> Dictionary:
	if kind < 0 or not NUKE_FLAT[kind]: return nuke_arc(H, sp, dp)
	var len := sp.distance_to(dp)
	return {"pts": PackedVector2Array([sp, dp]), "lens": PackedFloat32Array([0.0, len]), "length": len}

# Rules.nuke_arc_at: the point at arc-length fraction s in [0, 1] (tile units, map space)
static func nuke_arc_at(arc: Dictionary, s: float) -> Vector2:
	var pts: PackedVector2Array = arc.pts
	var lens: PackedFloat32Array = arc.lens
	var total: float = arc.length
	if total <= 0.0: return pts[0]
	var want := clampf(s, 0.0, 1.0) * total
	var lo := 0
	var hi := lens.size() - 1
	while hi - lo > 1:
		var mid := (lo + hi) / 2
		if lens[mid] < want: lo = mid
		else: hi = mid
	var seg: float = lens[hi] - lens[lo]
	var f: float = (want - lens[lo]) / seg if seg > 0.0 else 0.0
	return pts[lo].lerp(pts[hi], f)

# Rules.nuke_arc_ticks: nukeSpeed full-size tiles along the curve per tick
func nuke_arc_ticks(arc: Dictionary, kind := N_ATOM) -> int:
	return maxi(1, int(ceil(float(arc.length) * k_lin / NUKE_SPEED_FULL[clampi(kind, 0, NUKE_SPEED_FULL.size() - 1)])))
