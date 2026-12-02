# Cross-border roads (owner ask 2026-12-02, "roads should be able to go intercity", "Across borders"; upstream
# RoWorld SimStructures._stations_near links cities, ports and factories of any owner): one rail web for every owner.
# A factory of the player and two cities, one the player's and one a neighbour's across the border, on the World map:
#   - the neighbour's city is a station (the player's factory is in range) and is linked across the border;
#   - a train from the player's factory to it pays trainGold "other" (25K) to both owners;
#   - at war (a live attack between the two) no train heads there;
#   - when the neighbour's city changes hands the road stays.
# Runs on both sim paths (Luau and NO_LUAU_SIM) and checks they give the same results.
#   godot --headless --path . -s res://tests/test_rail_borders.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


# a tile of `o` near (x, y) with no structure, or -1
func _near(m, x: int, y: int, o: int) -> int:
	for r in 12:
		for dy in range(-r, r + 1):
			for dx in range(-r, r + 1):
				var tx := x + dx; var ty := y + dy
				if tx < 0 or ty < 0 or tx >= m.W or ty >= m.H: continue
				var t: int = ty * m.W + tx
				if m.owner_map[t] == o and not m.struct_at.has(t): return t
	return -1


func _web_reach(m, from) -> Dictionary:
	var seen := {from.tile: true}
	var q := [from]
	while not q.is_empty():
		var cur = q.pop_back()
		for nb in m._rail_neighbors(cur):
			if not seen.has(nb.tile):
				seen[nb.tile] = true
				q.append(nb)
	return seen


func _play(luau: bool) -> Dictionary:
	if luau: OS.unset_environment("NO_LUAU_SIM")
	else: OS.set_environment("NO_LUAU_SIM", "1")
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	var st: int = hs.start(0, 0, Vector2(0.5, 0.38), 60, 5e8)
	var P: int = m.PLAYER
	var W: int = m.W
	var cx: int = st % W; var cy: int = st / W
	var res := {"err": ""}
	# the neighbour: any other nation; it takes the player's land east of cx + 12
	var B := -1
	for id in range(1, m.nations.size()):
		if id != P and m.nations[id].alive: B = id; break
	for t in m.owner_map.size():
		if m.owner_map[t] == P and t % W > cx + 12: m._set_owner(t, B)
	var fac_t := _near(m, cx, cy, P)
	var own_t := _near(m, cx - 40, cy, P)
	var their_t := _near(m, cx + 40, cy, B)
	if fac_t < 0 or own_t < 0 or their_t < 0:
		res.err = "no land for the structures (%d %d %d)" % [fac_t, own_t, their_t]
		hs.free()
		return res
	m._struct_add(2, fac_t, P)
	m._struct_add(0, own_t, P)
	m._struct_add(0, their_t, B)
	var fac = m.struct_at[fac_t]; var own = m.struct_at[own_t]; var their = m.struct_at[their_t]
	for s in [fac, own, their]: s.bt = 0.0
	m._rail_sv += 1  # construction finished (the sim picks it up within 6 s; the test wants it now)
	for a in m.attacks:
		if (a.a == P and a.t == B) or (a.a == B and a.t == P): res.err = "already at war with the neighbour"
	m.sim_naval._hp_tick = -1
	m._rail_calc_left = 1000; m._rail_bfs_left = 1000
	# 1. links across the border
	var reach := _web_reach(m, fac)
	res.linked = reach.has(their_t) and reach.has(own_t)
	var cross := 0
	var crosses_land := false
	for s in [fac, own, their]:
		for nb in m._rail_neighbors(s):
			if nb.o != s.o:
				cross += 1
				var rc: Array = m._rail_curve(s.tile, nb.tile)
				var owners := {}
				if not rc.is_empty():
					for p in (rc[0] as PackedVector2Array): owners[m.owner_map[int(p.y) * W + int(p.x)]] = true
				if owners.has(P) and owners.has(B): crosses_land = true
	res.cross = cross
	res.crosses_land = crosses_land
	# 2. trains to the neighbour's city pay both owners trainGold "other"
	var gb0: float = m.nations[B].gold
	fac.last_spawn = m.sim_atk.tick  # the tick count stands still here: the factory's own spawn roll stays off
	var to_them := 0
	for _i in 60:
		m.trains.clear(); fac.trucks = 0
		if m.spawn_train_from(fac) and m.trains.size() == 1 and is_same(m.trains[0].route[-1], their):
			to_them += 1
			for _k in 400:
				if m.trains.is_empty(): break
				m._trains_tick()
			if to_them >= 2: break
	m.trains.clear(); fac.trucks = 0
	res.to_them = to_them
	res.b_gold = m.nations[B].gold - gb0
	# 3. at war: no train heads for the neighbour's city
	m.attacks.append({"a": P, "t": B, "dead": false})
	m.sim_naval._hp_tick = -1
	var war_to_them := 0
	var war_spawns := 0
	for _i in 40:
		m.trains.clear(); fac.trucks = 0
		if m.spawn_train_from(fac):
			war_spawns += 1
			for s in m.trains[0].route:
				if is_same(s, their): war_to_them += 1
	m.trains.clear(); fac.trucks = 0
	m.attacks.pop_back()
	m.sim_naval._hp_tick = -1
	res.war_spawns = war_spawns
	res.war_to_them = war_to_them
	# 4. the neighbour's city changes hands: the road stays
	var before := []
	for nb in m._rail_neighbors(their): before.append(nb.tile)
	m._set_owner(their_t, P)
	var after := []
	for nb in m._rail_neighbors(their): after.append(nb.tile)
	res.captured = their.o == P
	res.road_kept = not before.is_empty() and before == after
	res.luau_calls = m.sim_rails.luau_calls
	m.queue_free()
	await process_frame
	await process_frame
	return res


func _run() -> void:
	var lua: Dictionary = await _play(true)
	var gd: Dictionary = await _play(false)
	OS.unset_environment("NO_LUAU_SIM")
	for r in [lua, gd]:
		var tag := "Luau" if r == lua else "GDScript"
		if r.err != "":
			_check(false, "%s: %s" % [tag, r.err])
			continue
		_check(bool(r.linked), "%s: the neighbour's city is on the player's rail web" % tag)
		_check(int(r.cross) > 0 and bool(r.crosses_land), "%s: a road links stations of two owners and runs over both lands (%d links)" % [tag, r.cross])
		_check(int(r.to_them) > 0 and is_equal_approx(float(r.b_gold), 25000.0 * int(r.to_them)),
			"%s: trains to the neighbour's city pay it trainGold other (%d trains, +%.0f)" % [tag, r.to_them, r.b_gold])
		_check(int(r.war_spawns) > 0 and int(r.war_to_them) == 0, "%s: at war no train heads there (%d spawns)" % [tag, r.war_spawns])
		_check(bool(r.captured) and bool(r.road_kept), "%s: the road stays when the city changes hands" % tag)
	_check(lua.luau_calls > 0 and gd.luau_calls == 0, "the first run used Luau, the second GDScript (%d, %d)" % [lua.luau_calls, gd.luau_calls])
	lua.erase("luau_calls"); gd.erase("luau_calls")
	_check(lua == gd, "both paths give the same results")
	print("RAIL_BORDERS_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails > 0 else 0)
