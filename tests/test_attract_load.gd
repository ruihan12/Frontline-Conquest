# Starting a match from the title screen stops the title's attract sim before the new world is built (owner report
# 2026-11-29, "Fix and rebuild"; seen in the web debug build: "Out of bounds get index 15 / 16 / 30 / 31 / 45 / 46"
# in map.gd _set_owner at every match start). The attract sim kept ticking through the load (state stays "menu"),
# so its attacks, held in Luau, wrote owners of nations the cleared list no longer had, and the GDScript sim touched
# a world half built. On the Luau path and on the GDScript fallback (NO_LUAU_SIM): an attract world runs with
# attacks under way, then a solo match is started the way the Play button does (_start_game_ui) and every frame of
# the load is watched: the sim never ticks, Luau holds no attack, and the new world's owners and land counts agree.
#   godot --headless --path . -s res://tests/test_attract_load.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _luau_attacks(m) -> int:
	var lu = m.luau_link
	if lu == null or not lu.on:
		return 0
	var at: Dictionary = lu.vm.call_fn("Core/SimAttacks", "debug", [0])
	return int(at.get("n", 0))


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	var luau: bool = m.luau_link != null and m.luau_link.on
	print("  sim path: %s" % ("Luau" if luau else "GDScript"))
	m.rng.seed = 5516; seed(5516)
	m._attract_begin()
	var guard := 0
	while (m.attacks.size() < 3 or m.sim_atk.tick < 40) and guard < 4000:
		await process_frame
		guard += 1
	_check(m._attract_active() and m.attacks.size() >= 3, "the attract sim runs with %d attacks under way (tick %d)" % [m.attacks.size(), m.sim_atk.tick])
	if luau:
		_check(_luau_attacks(m) >= 3, "Luau holds them (%d)" % _luau_attacks(m))
	# Play: what the solo menu's button calls
	m._start_game_ui()
	var t0: int = m.sim_atk.tick
	var ticked := false
	var bad_owner := false
	var luau_left := 0
	var frames := 0
	while m._loading and frames < 4000:
		await process_frame
		frames += 1
		if m.sim_atk.tick != t0 and m.state == "menu": ticked = true
		luau_left = maxi(luau_left, _luau_attacks(m)) if frames > 1 else luau_left
	_check(not m._loading and m.state == "pick", "the match loaded in %d frames and waits for the spawn pick (%s)" % [frames, m.state])
	_check(not ticked, "the attract sim never ticked during the load")
	_check(not m.attract_on, "the attract sim is off")
	if luau:
		_check(luau_left == 0, "Luau held no attack of the attract world during the load (%d at most)" % luau_left)
	var n: int = m.nations.size()
	var land := {}
	for t in m.owner_map.size():
		var o: int = m.owner_map[t]
		if o > 0:
			if o >= n: bad_owner = true
			land[o] = int(land.get(o, 0)) + 1
	_check(not bad_owner, "every owned tile belongs to a nation of the new world (%d nations)" % n)
	var mismatch := 0
	for id in range(1, n):
		if int(m.nations[id].land) != int(land.get(id, 0)): mismatch += 1
	_check(mismatch == 0, "every nation's land count matches its tiles (%d off)" % mismatch)
	_check(m.attacks.is_empty() and _luau_attacks(m) == 0, "the new world starts with no attack")
	m.queue_free()
	await process_frame
	print("ATTRACT_LOAD_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
