extends "res://game/economy.gd"
# Nukes, MIRVs, MRVs, fallout and SAM interception: a port of upstream RoWorld
# src/shared/Core/SimNukes.luau (launch, flight, MIRV split, detonation), SimArsenal.luau
# (_split_mirv) and Rules.luau (nuke arc, flight ticks, radii). AGPL-3.0, lukechatton/roworld.
#
# Flight is on the sim clock only: a missile carries its launch tick `lt` and flight time `ft` (ticks,
# Rules.nuke_arc_ticks), and it detonates on the sim tick lt + ft (a MIRV bus splits at lt + round(ft x 2/3):
# owner custom, see _split_mirv). Its position is the arc point at
# (tick - lt) / ft in map (tile) space; the renderer adds the fraction of the tick in progress and then
# applies the camera. Nothing here depends on zoom, viewport, frame rate or the render dt; the game
# speed slider only changes how many sim ticks run per second.
#
# Kept custom (user): the ICBM toggle (key I). While it is on, every bomb the player launches costs 10% more
# and has a 20% chance (ICBM_EVADE_P), +20% speed and -20% silo cooldown to evade SAMs entirely, rolled once at launch with the sim RNG
# (main.rng). An evading missile ("evade": true) is never a SAM candidate, never planned, never intercepted.
# A MIRV rolls once for its bus and every warhead it splits into inherits that roll; an MRV's
# warheads likewise share the core's roll. (Upstream silos already reach the whole map, so ICBM lifts no range.)
#
# Missile dictionaries (main.missiles): {o, k (build id), nk (Defs.N_*), from, to (tile centres),
# lt, ft, t, dur (t / dur: the old missile-clock view, DT_TICK per tick), r (outer radius, tiles),
# arc, tgt_o, mirv, mirv_bus, branched, plus the SAM fields sim/arsenal.gd adds}.

# Vanilla: no nuke range. These stay for old callers (UI labels, tests).
func land_width() -> float:
	if _land_w < 0.0:
		var x0 := W; var x1 := -1
		for x in range(0, W, 2):
			for y in range(0, H, 4):
				if owner_map[y * W + x] != WATER:
					x0 = mini(x0, x); x1 = maxi(x1, x); break
		_land_w = float(maxi(x1 - x0 + 2, 64)) if x1 >= 0 else float(W)
	return _land_w
func nuke_range(_k: int) -> float:
	return INF
func nuke_range_label(_k: int) -> String:
	return "Whole map"

# ---------------------------------------------------------------- radii (Rules.NUKE_INNER/OUTER_FULL / K_LIN)
var _nuke_r_k := -1.0

# NUKE_R (build id -> outer radius in our tiles) follows upstream's radii for the map's k_lin; the Tab
# console may still edit it during a match. MIRV (9): a warhead's radius.
func _refresh_nuke_r() -> void:
	if sim_rules == null: return
	var kl: float = sim_rules.k_lin
	if is_equal_approx(kl, _nuke_r_k): return
	_nuke_r_k = kl
	NUKE_R = {7: SimRules.NUKE_OUTER_FULL[SimRules.N_ATOM] / kl, 8: SimRules.NUKE_OUTER_FULL[SimRules.N_HYDROGEN] / kl,
		9: SimRules.NUKE_OUTER_FULL[SimRules.N_WARHEAD] / kl, 11: SimRules.NUKE_OUTER_FULL[SimRules.N_MEGA] / kl,
		12: SimRules.NUKE_OUTER_FULL[SimRules.N_MRV] / kl, 18: SimRules.NUKE_OUTER_FULL[SimRules.N_EMP] / kl}

func nuke_outer(k: int, nk: int) -> float:
	_refresh_nuke_r()
	if nk == SimRules.N_WARHEAD: return float(NUKE_R.get(9, sim_rules.nuke_radii(nk).y))
	return float(NUKE_R.get(k, sim_rules.nuke_radii(nk).y))

# ---------------------------------------------------------------- cost (Rules.nuke_cost) + ICBM fee
# o: the buyer. The ICBM fee is the local player's toggle, so it is charged to the player only
# (o < 0: the HUD asking for the player's price).
func nuke_cost(k: int, o := -1) -> float:
	var nk: int = SimRules.NUKE_KIND_OF.get(k, SimRules.N_ATOM)
	var base: float = SimRules.NUKE_COST[nk] + (SimRules.MIRV_COST_STEP * mirvs_of(PLAYER if o < 0 else o) if nk == SimRules.N_MIRV else 0.0)
	var fee := icbm_on(o)
	var price: float = base * ((1.0 + ICBM_FEE_PCT) if fee else 1.0)
	# CUSTOM (owner 2026-12-07): a traitor's nukes cost TRAITOR_NUKE_COST_MULT (15% less) while the mark lasts
	if is_traitor(PLAYER if o < 0 else o):
		price *= SimRules.TRAITOR_EMP_COST_MULT if nk == SimRules.N_EMP else SimRules.TRAITOR_NUKE_COST_MULT
	return price

# The ICBM toggle of buyer `o` (o < 0: the HUD asking for the local player's price). Online, the host keeps each
# person's own toggle on their nation (sent with every nuke order, net/intents.gd); nation 1 of a dedicated server is
# a person too, so this PC's own toggle counts only offline, on a viewer and for a player host's own nation.
func icbm_on(o: int) -> bool:
	if net_host != null and not net_remote and o > 0 and not (o == PLAYER and net_host.host_is_player):
		return o < nations.size() and bool(nations[o].get("icbm", false))
	return icbm_mode and (o < 0 or o == PLAYER)

func set_icbm(on: bool) -> void:
	icbm_mode = on
	if not save.has("settings"): save["settings"] = {}
	save.settings["icbm"] = on
	if build_btns.size() > 16: build_btns[16].queue_redraw()
	_update_hud()

# ---------------------------------------------------------------- launch site
# SimNukes.launch_nuke: the nearest (manhattan) finished silo with a loaded missile; bombs have no reach limit.
func nearest_silo(o: int, target: Vector2) -> Dictionary:
	var best := {}
	var bd := INF
	var tx := int(floor(target.x)); var ty := int(floor(target.y))
	for st in structs:
		if st.o == o and st.k == 5 and st.get("bt", 0.0) <= 0.0 and _ready_slots(st) > 0:
			var d := float(absi(st.tile % W - tx) + absi(st.tile / W - ty))
			if d < bd: bd = d; best = st
	return best

func silo_for(o: int, _k: int, tp: Vector2) -> Dictionary:
	return nearest_silo(o, tp)

func _any_silo_dist(o: int, tp: Vector2) -> float:
	var bd := INF
	for st in structs:
		if st.o == o and st.k == 5 and st.get("bt", 0.0) <= 0.0:
			bd = minf(bd, Vector2(st.tile % W + 0.5, st.tile / W + 0.5).distance_to(tp))
	return bd

# ---------------------------------------------------------------- flight (Rules.nuke_arc)
func _missile_arc(ms) -> Dictionary:
	var arc = ms.get("arc")
	if arc == null:
		arc = sim_rules.munition_arc(H, ms.from, ms.to, int(ms.get("nk", SimRules.N_ATOM)))
		ms["arc"] = arc
	return arc

# map position (world px) at arc fraction s
func _missile_world_pos(ms, s: float) -> Vector2:
	return SimRules.nuke_arc_at(_missile_arc(ms), s) * TS

func _missile_screen_pos(ms, s: float, _z := 1.0) -> Vector2:
	return _screen_of(_missile_world_pos(ms, s))

# Flight fraction for drawing: sim ticks flown plus the part of the tick in progress (tick_acc), never
# the render dt or the zoom.
func missile_frac(ms) -> float:
	if not ms.has("lt"): return clampf(float(ms.get("t", 0.0)) / maxf(0.001, float(ms.get("dur", 1.0))), 0.0, 1.0)
	var sub := sub_tick_counted()  # sim_atk.tick already counts a tick that has begun (sub_tick() added it again: the nuke ran a tick ahead and snapped back, owner report 2026-12-09)
	return clampf((float(sim_atk.tick - int(ms.lt)) + sub) / maxf(1.0, float(ms.ft)), 0.0, 1.0)

# SimNukes._spawn_nuke
func _spawn_missile(o: int, k: int, nk: int, from: Vector2, to: Vector2, ft: int, arc: Dictionary, extra := {}) -> Dictionary:
	var t0: int = sim_atk.tick
	var tile := int(to.y) * W + int(to.x)
	var ms := {"o": o, "k": k, "nk": nk, "from": from, "to": to, "lt": t0, "ft": maxi(1, ft),
		"t": 0.0, "dur": float(maxi(1, ft)) * SimArsenal.DT_TICK, "r": nuke_outer(k, nk), "arc": arc,
		"tgt_o": owner_map[tile] if tile >= 0 and tile < W * H else -1,
		"mirv": nk == SimRules.N_MIRV or nk == SimRules.N_MRV, "mirv_bus": nk == SimRules.N_MIRV or nk == SimRules.N_MRV, "branched": nk == SimRules.N_WARHEAD, "evade": false}
	ms.merge(extra, true)
	missiles.append(ms)
	return ms

static func _tc(tile: int, w: int) -> Vector2:
	return Vector2(tile % w + 0.5, tile / w + 0.5)

# Custom (owner): every nuke flies at NUKE_SPEED_X of upstream's speed; an ICBM launch is a further
# ICBM_SPEED_X faster and its silo reloads ICBM_CD_X as long. (upstream flight ticks / speed factor)
const NUKE_SPEED_X := 0.9
const ICBM_SPEED_X := 1.2
const ICBM_CD_X := 0.8
static func flight_ticks(ft: int, icbm: bool) -> int:
	return maxi(1, int(ceil(float(ft) / (NUKE_SPEED_X * (ICBM_SPEED_X if icbm else 1.0)))))

## Atom and hydrogen bombs cannot target a teammate's building within the outer blast radius.
func teammate_building_in_blast(owner: int, kind: int, tile: int) -> bool:
	if not team_mode or kind not in [7, 8] or tile < 0 or tile >= W * H or owner <= 0 or owner >= nations.size():
		return false
	var team := int(nations[owner].get("team", 0))
	if team == 0:
		return false
	_refresh_nuke_r()
	var radius := nuke_outer(kind, int(SimRules.NUKE_KIND_OF[kind]))
	var center := _tc(tile, W)
	for building: Dictionary in structs:
		var mate := int(building.o)
		if mate > 0 and mate != owner and mate < nations.size() and int(nations[mate].get("team", 0)) == team and _tc(int(building.tile), W).distance_squared_to(center) <= radius * radius:
			return true
	return false


# ---------------------------------------------------------------- launch (SimNukes.launch_nuke)
func launch_nuke(o: int, k: int, tile: int) -> bool:
	if not k in NUKES or tile < 0 or tile >= W * H: return false
	if k == 9 and not mirv_enabled: return false
	_refresh_nuke_r()
	var nk: int = SimRules.NUKE_KIND_OF.get(k, SimRules.N_ATOM)
	var victim: int = owner_map[tile]
	if victim == o:
		notify_to(o, "You can't nuke your own land", "info")
		return false
	if victim > 0 and allied(o, victim):
		notify_to(o, "You can't nuke a teammate" if same_team(o, victim) else "You can't nuke an ally", "info")
		return false
	if teammate_building_in_blast(o, k, tile):
		notify_to(o, "A teammate's building is too close", "info")
		return false
	var cost: float = nuke_cost(k, o)
	var nm: String = build_data[k][1]
	if nations[o].gold < cost:
		notify_to(o, "Not enough gold for %s" % nm, "info")
		return false
	var tp := _tc(tile, W)
	var silo := nearest_silo(o, tp)
	if silo.is_empty():
		notify_to(o, "No missile silo is ready", "info")
		return false
	nations[o].gold -= cost
	var icbm: bool = icbm_on(o)
	var free_cd := con_on(o, "god") or con_on(o, "no_cd")
	_use_slot(silo, 0.0 if free_cd else 1.0)
	if icbm and not free_cd:
		# ICBM: the silo is ready ICBM_CD_X as soon (the shot just fired is stamped earlier by the difference)
		var shots: Array = silo.get("shots", [])
		if not shots.is_empty():
			shots[shots.size() - 1] = int(shots[shots.size() - 1]) - int(floor(float(sim_ars.reload_ticks(silo)) * (1.0 - ICBM_CD_X)))
	var from := _tc(int(silo.tile), W)
	# Step 5c (docs/LUAU_PORT.md): the missile, the ICBM roll come from Luau
	var ms: Dictionary = sim_ars.luau_launch(o, k, nk, int(silo.tile), tile, nuke_outer(k, nk), icbm, victim)
	if ms.is_empty():
		var arc: Dictionary = sim_rules.munition_arc(H, from, tp, nk)
		ms = _spawn_missile(o, k, nk, from, tp, flight_ticks(sim_rules.nuke_arc_ticks(arc, nk), icbm), arc, {"icbm": icbm})
		ms.tgt_o = victim
		# ICBM: one roll per launch (sim RNG), player only, never with the toggle off
		ms["evade"] = icbm and rng.randf() < ICBM_EVADE_P
	if nk == SimRules.N_MIRV:
		count_mirv(o)
	if victim > 0:
		nations[victim]["grudge_" + str(o)] = sim_atk.tick + SimRules.NUKE_GRUDGE_TICKS
		nations[victim]["attacked_tick"] = sim_atk.tick
	notify_to(o, "%s launched at %s" % [nm, _nname_to(victim, o)], "info")
	if victim > 0: notify_to(victim, "%s launched a %s at you!" % [_nname_to(o, victim), nm], "bad")
	if nk != SimRules.N_ATOM: notify_each(func(r: int) -> String: return "%s launched a %s at %s" % [_nname_to(o, r), nm, _nname_to(victim, r)], "info", [o, victim])
	if nk != SimRules.N_MIRV and nk != SimRules.N_EMP:
		# (SimNukes._break_nuked_alliances: end_alliance sends the betrayal notes; upstream has no launch note)
		sim_ars.break_nuked_alliances(o, tp, float(ms.r), nk)
	var lk := "mirv_launch" if k == 9 else ("hydrogen_launch" if k in [8, 11] else "atom_launch")
	_viewer_event({"type": "nuke_launch", "actor": o, "target": victim, "kind": k}, [o, victim])
	sfx(lk, 0.0 if o == PLAYER else -8.0, 0.04, o)
	if victim == PLAYER and o != PLAYER: sfx("nuke_warning")
	return true

# ---------------------------------------------------------------- per tick (SimNukes.nukes_tick)
# Called once per sim tick, after sim_ars.tick() (SimNukes._sam_tick). `_dt` is ignored: flight is
# counted in ticks.
func _tick_missiles(_dt := 0.0) -> void:
	if missiles.is_empty(): return
	if sim_cap != null: sim_cap.before_missiles()
	_fly_missiles()
	if sim_cap != null: sim_cap.after_missiles()

func _fly_missiles() -> void:
	if sim_ars.luau_missiles(): return  # Step 5c: flight, SAM hits, MIRV split and detonation in Luau
	var t: int = sim_atk.tick
	for ms in missiles.duplicate():
		if not ms.has("lt"): continue  # (a screenshot prop)
		ms.t = float(t - int(ms.lt)) * SimArsenal.DT_TICK
		if ms.get("sam_st") != null and t >= int(ms.get("sam_hit", 1 << 60)) and sim_ars.sam_resolve(ms): continue
		if t < int(ms.lt) + due_k(ms): continue
		missiles.erase(ms)
		if int(ms.nk) == SimRules.N_MIRV:
			_split_mirv(ms)
		elif int(ms.nk) == SimRules.N_MRV:
			_split_mrv(ms)
		else:
			_detonate_missile(ms)

# Ticks into its flight at which a missile is done: a MIRV or MRV bus splits at two-thirds of it (CUSTOM, owner
# 2026-11-29; upstream: at the aim), everything else lands at the end.
static func due_k(ms) -> int:
	return SimRules.mirv_split_k(int(ms.ft)) if bool(ms.get("mirv_bus", false)) else int(ms.ft)

# CUSTOM (owner 2026-11-29): where a MIRV bus splits: its arc at the split tick (split_k / flight), floored to a
# tile and given as that tile's centre, as the SAM trajectory (sim/arsenal.gd _traj) samples it
## The tick a missile in flight first hits: its landing tick, or for a MIRV bus (which splits at two-thirds of its
## flight, owner custom) the split tick plus the flight of the warhead that always goes to the aim point, at warhead
## speed from the split point without its 0..15 tick stagger (_split_mirv). For the incoming-nuke banner: the other
## warheads' targets are only drawn at the split, so until then this is the estimate; afterwards the warheads are
## listed with their own landing ticks. (Nothing is written to the missile: the sim hashes and mirrors it.)
func first_impact_tick(ms) -> int:
	if not bool(ms.get("mirv_bus", false)):
		return int(ms.lt) + int(ms.ft)
	var f := maxi(1, int(ms.ft))
	var from := mirv_split_point(_missile_arc(ms), f, W, H)
	var to: Vector2 = ms.to
	var dp := _tc(int(to.y) * W + int(to.x), W)
	var arc: Dictionary = sim_rules.nuke_arc(H, from, dp)
	var k: int = SimRules.mirv_split_k(f) + flight_ticks(sim_rules.nuke_arc_ticks(arc, SimRules.N_WARHEAD), bool(ms.get("icbm", false)))
	return int(ms.lt) + k


static func mirv_split_point(arc: Dictionary, ft: int, w: int, h: int) -> Vector2:
	var f := maxi(1, ft)
	var p: Vector2 = SimRules.nuke_arc_at(arc, float(SimRules.mirv_split_k(f)) / float(f))
	return Vector2(clampf(floorf(p.x), 0.0, w - 1) + 0.5, clampf(floorf(p.y), 0.0, h - 1) + 0.5)

func _detonate_missile(ms) -> void:
	var nk: int = int(ms.nk)
	var to: Vector2 = ms.to
	var tile := int(to.y) * W + int(to.x)
	if tile < 0 or tile >= W * H: return
	var victim: int = int(ms.get("tgt_o", owner_map[tile]))
	if nk == SimRules.N_EMP:  # CUSTOM (owner 2026-12-07): no blast, structures shut (sim/arsenal.gd emp_blast)
		sim_ars._emp_land(ms, victim, tile)
		return
	detonate(ms.o, to, float(ms.r), 1.0, nk)
	_viewer_event({"type": "nuke_hit", "actor": ms.o, "target": victim, "kind": ms.k, "nk": nk, "tile": tile, "radius": ms.r})
	var mine: bool = ms.o == PLAYER or owner_map[tile] == PLAYER or victim == PLAYER
	# UIAdvisor.on_nuke_detonated: explosion SFX only when on screen or yours.
	sfx("hydrogen_hit" if ms.k in [8, 11] and nk != SimRules.N_WARHEAD else "atom_hit", 0.0 if mine else -8.0, 0.04, PLAYER if mine else ms.o, to * TS)
	if victim > 0 and nk != SimRules.N_WARHEAD and victim != ms.o:
		notify_to(victim, "A %s from %s hit your land" % [build_data[ms.k][1], _nname_to(ms.o, victim)], "bad")
	if nk == SimRules.N_HYDROGEN:
		notify_each(func(r: int) -> String: return "Hydrogen bomb detonated over %s" % _nname_to(victim, r), "info", [victim])

# ---------------------------------------------------------------- MIRV (SimNukes._split_mirv)
# Up to MIRV_WARHEADS warheads, aimed at the target's land within MIRV_SPREAD of the aim point and at least
# 55 full-size tiles (manhattan) apart, leave the bus; each flies the arc from where the bus is at warhead
# speed plus 0..15 random ticks. CUSTOM (owner 2026-11-29, "Split earlier", "Two-thirds"): the bus splits
# two-thirds of the way along its flight (mirv_split_point), not at the aim point; it vanishes there.
# Targets are still chosen around the aim point.
var _land_list := PackedInt32Array()
var _land_list_key := ""

func _mirv_land_list() -> PackedInt32Array:
	var key := "%d:%d:%d:%d" % [W, H, land_total, map_i]
	if key != _land_list_key or _land_list.is_empty():
		_land_list_key = key
		_land_list = PackedInt32Array()
		for i in W * H:
			if owner_map[i] >= 0: _land_list.append(i)
	return _land_list

static func _mirv_cell(t: int, w: int, gap: int) -> int:
	return ((t / w) / gap) * 65536 + ((t % w) / gap)

func _mirv_overlaps(grid: Dictionary, t: int, gap: int) -> bool:
	var gx := (t % W) / gap
	var gy := (t / W) / gap
	for dy in range(-1, 2):
		for dx in range(-1, 2):
			if gx + dx < 0 or gy + dy < 0: continue
			var cell = grid.get((gy + dy) * 65536 + (gx + dx))
			if cell == null: continue
			for c in cell:
				if absi(c % W - t % W) + absi(c / W - t / W) < gap: return true
	return false

func _split_mirv(ms) -> void:
	var o: int = ms.o
	var to: Vector2 = ms.to
	var to_tile := int(to.y) * W + int(to.x)
	var tg: int = int(ms.get("tgt_o", 0))
	if tg > 0 and allied(o, tg): break_alliance(o, tg)
	var spread: float = float(sim_rules.mirv_spread())
	var spread2 := spread * spread
	var gap := int(ceil(55.0 / sim_rules.k_lin))
	var grid := {}
	var targets := [to_tile]
	grid[_mirv_cell(to_tile, W, gap)] = [to_tile]
	var land := _mirv_land_list()
	var nlt := land.size()
	var tx := to_tile % W; var ty := to_tile / W
	for _i in 8000:
		if targets.size() >= SimRules.MIRV_WARHEADS or nlt == 0: break
		var c: int = land[g_randi() % nlt]
		if owner_map[c] != tg or tg <= 0: continue
		var dx := c % W - tx; var dy := c / W - ty
		if float(dx * dx + dy * dy) > spread2: continue
		if _mirv_overlaps(grid, c, gap): continue
		targets.append(c)
		var key := _mirv_cell(c, W, gap)
		if grid.has(key): grid[key].append(c)
		else: grid[key] = [c]
	var from := mirv_split_point(_missile_arc(ms), int(ms.ft), W, H)
	for t in targets:
		var dp := _tc(t, W)
		var arc: Dictionary = sim_rules.nuke_arc(H, from, dp)
		var ft: int = flight_ticks(sim_rules.nuke_arc_ticks(arc, SimRules.N_WARHEAD), bool(ms.get("icbm", false))) + rng.randi_range(0, 15)
		_spawn_missile(o, 9, SimRules.N_WARHEAD, from, dp, ft, arc, {"mirv": true, "tgt_o": tg, "evade": bool(ms.get("evade", false)), "icbm": bool(ms.get("icbm", false))})

# CUSTOM (owner 2026-12-23): an MRV bus splits where a MIRV's does (mirv_split_point) into sim_ars.mrv_targets' warheads, all
# on the one aim; they fly at warhead speed, land 2 ticks apart in target order, and blast MRV_WARHEAD_FULL each.
func _split_mrv(ms) -> void:
	var o: int = ms.o
	var tg: int = int(ms.get("tgt_o", 0))
	if tg > 0 and allied(o, tg): break_alliance(o, tg)
	var from := mirv_split_point(_missile_arc(ms), int(ms.ft), W, H)
	var fired := 0
	for wp in sim_ars.mrv_targets(o, ms.to):
		var arc: Dictionary = sim_rules.nuke_arc(H, from, wp)
		var ft: int = flight_ticks(sim_rules.nuke_arc_ticks(arc, SimRules.N_WARHEAD), bool(ms.get("icbm", false))) + fired * 2
		fired += 1
		_spawn_missile(o, int(ms.k), SimRules.N_WARHEAD, from, wp, ft, arc, {"mirv": true, "r": sim_rules.mrv_warhead(), "evade": bool(ms.get("evade", false)), "icbm": bool(ms.get("icbm", false))})

func g_randi() -> int:
	return rng.randi()

# ---------------------------------------------------------------- detonation (SimNukes._detonate)
# Inner disc + a random half of the outer ring -> fallout, nukeDeathFactor troop loss, everything inside
# the outer radius destroyed (sim/arsenal.gd nuke_blast). Then upstream's effect (FxLayer.nuke): shockwave
# ring, explosion burst, debris, and a small camera shake when the blast is on screen.
func detonate(o: int, c: Vector2, r: float, _eff_mult := 1.0, nk := SimRules.N_ATOM) -> void:
	if sim_cap != null: sim_cap.before_blast(c, r)
	sim_ars.nuke_blast(o, c, r, nk)
	if sim_cap != null:
		sim_cap.on_blast(c, r, o)
		if not sim_cap.in_missiles: sim_cap.flush()  # (a console bomb: no missile tick around it)
	var tile := clampi(int(c.y), 0, H - 1) * W + clampi(int(c.x), 0, W - 1)
	if fx_layer != null: fx_layer.nuke(nk, tile, r)
	_fx_shake_at(c, 0.9 if nk in [SimRules.N_HYDROGEN, SimRules.N_MEGA] else 0.5)

# MapCamera.add_shake(strength) when the tile is within 200 px of the screen: +-strength x 10 px.
func _fx_shake_at(c: Vector2, strength: float) -> void:
	if SimThread.off_main():
		call_deferred("_fx_shake_at", c, strength)  # (from the sim's worker: the camera)
		return
	if cam == null or not is_inside_tree(): return
	var sp := _screen_of(c * TS)
	var vp := get_viewport_rect().size
	if sp.x < -200 or sp.y < -200 or sp.x > vp.x + 200 or sp.y > vp.y + 200: return
	var sh_i := clampi(int(save.get("settings", {}).get("shake_i", 1)), 0, 2)
	shake_amp = maxf(shake_amp, strength * 10.0 * SHAKE_MULT[sh_i])
