# Warship shells and SAM missiles spare allies and teammates when they land (owner 2026-12-03, "Saying it is a base
# game bug doesn't mean it's not getting fixed"; upstream SimWarships._shells_tick and SimNukes._sam_intercept check
# only the owner, so a shell or a SAM missile already in flight hit a nation that had become an ally or teammate).
# Both sim paths: the Luau one and the GDScript fallback (NO_LUAU_SIM).
#   godot --headless --path . -s res://tests/test_ally_shells.gd
extends SceneTree

var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _initialize() -> void:
	OS.set_environment("NO_CAPITALS", "1")  # a nation can be knocked out before the shell lands
	_run()


func _ally(m, a: int, b: int) -> void:
	m.form_alliance(a, b)


func _own_tile(m, o: int, near: int) -> int:
	var best := -1
	var bd := 1e18
	var p := Vector2(near % m.W, near / m.W)
	for i in m.owner_map.size():
		if m.owner_map[i] != o or m.struct_at.has(i):
			continue
		var d := p.distance_squared_to(Vector2(i % m.W, i / m.W))
		if d < bd:
			bd = d
			best = i
	return best


## A shell at a transport (or a warship) is in flight; the two owners become allies before it lands.
func _shell_case(m, kind: String) -> Array:
	var tick_cap := 6000
	while tick_cap > 0:
		tick_cap -= 1
		m._sim_tick_whole()
		var t: int = int(m.sim_atk.tick)
		for s in m.sim_ws.shells:
			var tg: Dictionary = s.target
			if tg.kind != kind or int(s.t1) < t + 2:
				continue
			var r: Dictionary = tg.ref
			var victim: int = int(r.a) if kind == "boat" else int(r.o)
			if kind == "boat":
				var cum: PackedFloat32Array = r.cum
				if cum.is_empty() or float(cum[cum.size() - 1]) - float(r.d) < 40.0 * m.TS:
					continue  # (it would land on its own before the shell)
			var hp0: float = float(r.get("hp", 0.0))
			_ally(m, int(s.o), victim)
			var t1: int = int(s.t1)
			while int(m.sim_atk.tick) <= t1 + 1:
				m._sim_tick_whole()
			var alive: bool = SimWarships.has_ref(m.boats if kind == "boat" else m.warships, r)
			var hp1: float = float(r.get("hp", 0.0))
			return [true, alive, hp0, hp1, int(s.o), victim]
	return [false]


func _sam_case(m) -> Array:
	# the two biggest living nations (the solo player may have no land here)
	var cand := []
	for id in range(1, m.nations.size()):
		var n: Dictionary = m.nations[id]
		if n.alive and int(n.land) >= 50 and m.kind_of(id) != SimRules.KIND_TRIBE:
			cand.append(id)
	cand.sort_custom(func(x, y): return int(m.nations[x].land) > int(m.nations[y].land))
	var a := -1
	var b := -1
	# the biggest two that are not already allies (the seeded match's own alliances move with every rule change)
	for i in cand.size():
		for j in range(i + 1, cand.size()):
			if not m.allied(cand[i], cand[j]) and a < 0:
				a = cand[i]; b = cand[j]
	if a < 0 or b < 0:
		return [false]
	var ta := _own_tile(m, a, _own_tile(m, b, 0))
	var silo_t := _own_tile(m, a, ta)
	m._struct_add(5, silo_t, a); m.struct_at[silo_t].bt = 0.0
	var tb := _own_tile(m, b, ta)
	var sam_t := _own_tile(m, b, tb)
	m._struct_add(4, sam_t, b); m.struct_at[sam_t].bt = 0.0
	for _i in 40: m._sim_tick_whole()
	m.nations[a].gold = 1e12
	var tgt := _own_tile(m, b, sam_t)
	var fired0: int = int(m.sim_ars.stats.sam_fired)
	var hits0: int = int(m.sim_ars.stats.sam_hits)
	if not m.launch_nuke(a, 7, tgt):
		return [false]
	var allied_at := -1
	for _i in 600:
		m._sim_tick_whole()
		if allied_at < 0 and int(m.sim_ars.stats.sam_fired) > fired0:
			_ally(m, a, b)
			allied_at = int(m.sim_atk.tick)
		if allied_at >= 0 and int(m.sim_atk.tick) > allied_at + 200:
			break
	return [allied_at >= 0, int(m.sim_ars.stats.sam_hits) - hits0]


func _play(luau: bool) -> Dictionary:
	if luau: OS.unset_environment("NO_LUAU_SIM")
	else: OS.set_environment("NO_LUAU_SIM", "1")
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	var out := {"boat": _shell_case(m, "boat"), "ws": _shell_case(m, "ws"), "sam": _sam_case(m),
		"luau_ws": int(m.sim_ws.luau_calls)}
	m.queue_free()
	await process_frame
	await process_frame
	return out


func _run() -> void:
	for luau in [true, false]:
		var path := "Luau" if luau else "GDScript"
		if luau and not LuauVM.available():
			print("  skip Luau: the extension is not loaded here")
			continue
		var r: Dictionary = await _play(luau)
		var bt: Array = r.boat
		_ok(bt[0], "%s: a warship shell was in flight at a transport" % path)
		if bt[0]:
			_ok(bt[1], "%s: the transport of %d survives a shell from %d, an ally since the shot" % [path, bt[5], bt[4]])
		var ws: Array = r.ws
		_ok(ws[0], "%s: a warship shell was in flight at a warship" % path)
		if ws[0]:
			# a warship near its own port heals +1 HP a tick while the shell flies; a landed shell takes at least 200
			# (SimRules.shell_damage), so "not lower than before" is what separates a spared ship from a hit one
			_ok(ws[1] and float(ws[3]) >= float(ws[2]),
				"%s: the warship of %d takes no damage (hp %.0f -> %.0f)" % [path, ws[5], ws[2], ws[3]])
		var sm: Array = r.sam
		_ok(sm[0], "%s: a SAM fired at the bomb" % path)
		if sm[0]:
			_ok(int(sm[1]) == 0, "%s: the bomb of a new ally is not shot down (%d hits)" % [path, sm[1]])
		if luau:
			_ok(int(r.luau_ws) > 0, "Luau: the warships ran in Luau (%d calls)" % r.luau_ws)
	OS.unset_environment("NO_LUAU_SIM")
	print("ALLY_SHELLS_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
