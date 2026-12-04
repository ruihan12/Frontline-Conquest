# Every owner console command (game/shop.gd run_console_cmd), single-player: each one has to change what it says.
# The online half (the server runs them for the owner's signed token) is tests/test_console_online.gd.
#   godot --headless --path . -s res://tests/test_console_cmds.gd
extends SceneTree

var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _log(m) -> String:
	return m.console_log.get_parsed_text() if m.console_log != null else ""


func _cmd(m, c: String) -> String:
	var before: int = _log(m).length()
	m.run_console_cmd(c)
	return _log(m).substr(before)


func _count_structs(m, k: int, o: int) -> int:
	var c := 0
	for st in m.structs:
		if int(st.k) == k and int(st.o) == o:
			c += 1
	return c


## Up to `most` land tiles next to water whose owner passes `want` (every 3rd tile scanned).
func _coasts(m, want: Callable, most := 40) -> Array:
	var W: int = m.W
	var out := []
	for t in range(0, m.W * m.H, 3):
		var o: int = m.owner_map[t]
		if o < 0 or m.struct_at.has(t) or not want.call(o):
			continue
		for d in [1, -1, W, -W]:
			var u: int = t + d
			if u >= 0 and u < W * m.H and m.owner_map[u] == m.WATER and not (d == 1 and t % W == W - 1) and not (d == -1 and t % W == 0):
				out.append(t)
				break
		if out.size() >= most:
			break
	return out


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	var st: int = hs.start(0, 0, Vector2(0.5, 0.38), 40, 1e6)
	var P: int = m.PLAYER
	_ok(m.state == "play", "a match is running")
	m.console_tile = st  # the cursor stand-in (headless has no mouse)

	var out := _cmd(m, "help")
	_ok(out.find("spawn") >= 0 and out.find("nuke") >= 0 and out.find("claim") >= 0, "help lists the commands")

	_cmd(m, "gold 5000")
	_ok(is_equal_approx(m.nations[P].gold, 5000.0), "gold 5000 sets gold (%s)" % m.nations[P].gold)
	_cmd(m, "gold +250")
	_ok(is_equal_approx(m.nations[P].gold, 5250.0), "gold +250 adds")
	_cmd(m, "/gold 7000")
	_ok(is_equal_approx(m.nations[P].gold, 7000.0), "a leading slash still works")
	_cmd(m, "gold = 8000")
	_ok(is_equal_approx(m.nations[P].gold, 8000.0), "gold = 8000 works")
	_cmd(m, "troops 12345")
	_ok(is_equal_approx(m.nations[P].troops, 12345.0), "troops 12345 sets troops")
	_cmd(m, "troops +5")
	_ok(is_equal_approx(m.nations[P].troops, 12350.0), "troops +5 adds")
	var stars0: int = int(m.save.stars)
	_cmd(m, "stars +3")
	_ok(int(m.save.stars) == stars0 + 3, "stars +3 adds stars")
	_cmd(m, "stars %d" % stars0)
	_ok(int(m.save.stars) == stars0, "stars <n> sets stars")
	_cmd(m, "speed 2")
	_ok(is_equal_approx(m.sim_speed, 2.0 * m.SPEED_BASE), "speed 2 doubles the sim speed")
	_cmd(m, "speed 1")
	_cmd(m, "peace 30")
	_ok(absf(m.peace - m.elapsed - 30.0) < 0.01, "peace 30 sets 30 s of peace")
	_cmd(m, "peace 0")

	var saved_unlocked: Array = m.save.unlocked.duplicate()
	_cmd(m, "unlock all")
	_ok(m.save.unlocked.size() >= m.ARSENAL.size(), "unlock all unlocks the Arsenal (%d)" % m.save.unlocked.size())
	_cmd(m, "lock all")
	_ok(m.save.unlocked.is_empty(), "lock all locks it")
	var an_id: String = str(m.ARSENAL[0].id)
	_cmd(m, "unlock " + an_id)
	_ok(an_id in m.save.unlocked, "unlock <id> unlocks one (%s)" % an_id)
	m.save.unlocked = saved_unlocked
	m.write_save()

	_cmd(m, "god")
	_ok(m.god_mode, "god turns god mode on")
	hs.step(2)
	_ok(m.nations[P].gold >= 999e6 and m.nations[P].troops >= m.troop_cap(P) - 1.0, "god mode fills gold and troops")
	_cmd(m, "god")
	_ok(not m.god_mode, "god again turns it off")
	_cmd(m, "inf_gold")
	m.nations[P].gold = 0.0
	hs.step(1)
	_ok(m.inf_gold and m.nations[P].gold >= 999e6, "inf_gold keeps gold full")
	_cmd(m, "inf_gold")
	_ok(not m.inf_gold, "inf_gold again turns it off")
	_cmd(m, "no_cd")
	_ok(m.no_cd, "no_cd turns cooldowns off")
	_cmd(m, "no_cd")
	_cmd(m, "mirv")
	_ok(not m.mirv_enabled, "mirv toggles the MIRV off")
	_cmd(m, "mirv")
	_ok(m.mirv_enabled, "mirv toggles it back on")

	var land0: int = m.nations[P].land
	m.console_tile = st + 50
	_cmd(m, "claim 12")
	m.console_tile = st
	_ok(m.nations[P].land > land0, "claim 12 claims land (%d to %d)" % [land0, m.nations[P].land])

	# spawn: every structure by name, ships on water, levels
	for pair in [["city", 0], ["port", 1], ["factory", 2], ["defense", 3], ["sam", 4], ["silo", 5], ["artillery", 10], ["airfield", 14], ["railgun", 15]]:
		var k: int = pair[1]
		var n0 := _count_structs(m, k, P)
		if k == 1:
			var mine := _coasts(m, func(o: int) -> bool: return o == P, 1)
			if mine.is_empty():  # (a landlocked start: take a bit of coast first)
				var any := _coasts(m, func(o: int) -> bool: return o == m.NEUTRAL, 1)
				m._claim_blob(P, int(any[0]), 3)
				mine = [any[0]]
			m.console_tile = int(mine[0])
		out = _cmd(m, "spawn %s 3" % pair[0])
		m.console_tile = st
		_ok(_count_structs(m, k, P) == n0 + 1, "spawn %s spawns one (%s)" % [pair[0], out.strip_edges()])
	var lv := 0
	for s in m.structs:
		if int(s.k) == 5 and int(s.o) == P:
			lv = int(s.level)
	_ok(lv == 3, "spawn silo 3 is level 3 (%d)" % lv)
	_cmd(m, "spawn missile silo 2")
	_ok(_count_structs(m, 5, P) == 2, "spawn takes a two-word name (missile silo)")
	var nst: int = m.structs.size()
	out = _cmd(m, "spawn atom")
	_ok(m.structs.size() == nst, "spawn atom (a bomb) builds nothing (%s)" % out.strip_edges())
	var ws0: int = m.warships.size()
	_cmd(m, "spawn warship")
	_ok(m.warships.size() == ws0 + 1, "spawn warship spawns a warship")
	# Use a troop count for which the requested cargo is above the normal 1% minimum.
	m.nations[P].troops = 95000.0
	# a transport with free troops to someone's coast across the water
	var tried := 0
	var launched := false
	for t in _coasts(m, func(o: int) -> bool: return o > 0 and o != P, 60):
		tried += 1
		var b0: int = m.boats.size()
		var tr_before: float = m.nations[P].troops
		m.console_tile = int(t)
		out = _cmd(m, "spawn boat 5000")
		if m.boats.size() == b0 + 1:
			launched = true
			_ok(absf(float(m.boats[b0].troops) - 5000.0) < 1.0, "the transport carries the 5000 free troops (%s)" % m.boats[b0].troops)
			_ok(absf(m.nations[P].troops - tr_before) < 1.0, "and the player's own troops stay (%s to %s)" % [tr_before, m.nations[P].troops])
			break
		_ok(absf(m.nations[P].troops - tr_before) < 1.0, "a refused transport gives the free troops back")
	_ok(launched, "spawn boat launches a transport (%d coasts tried; %s)" % [tried, out.strip_edges()])
	# a trade ship: needs our port and someone else's
	var theirs := _coasts(m, func(o: int) -> bool: return o > 0 and o != P, 1)
	m.console_tile = int(theirs[0])
	_cmd(m, "spawn port")
	m.console_tile = st
	var tr0: int = m.traders.size()
	out = _cmd(m, "spawn trade")
	_ok(m.traders.size() == tr0 + 1, "spawn trade sends a trade ship (%s)" % out.strip_edges())
	m.console_tile = st
	hs.step(5)

	# nuke: on an enemy's land, owner-free
	var enemy := -1
	for id in range(1, m.nations.size()):
		if id != P and m.nations[id].alive and (enemy < 0 or m.nations[id].land > m.nations[enemy].land):
			enemy = id
	var et := -1
	if enemy > 0:
		for t in m.W * m.H:
			if m.owner_map[t] == enemy:
				et = t
				break
	_ok(enemy > 0, "an enemy tile to aim at")
	if enemy > 0:
		m.console_tile = et
		var el0: int = m.nations[enemy].land
		out = _cmd(m, "nuke atom")
		hs.step(1)
		_ok(m.nations[enemy].land < el0 or m.owner_map[et] != enemy, "nuke atom hits the aim at once (%d to %d; %s)" % [el0, m.nations[enemy].land, out.strip_edges()])
		m.console_tile = st

	# nation <name|id> <field> <value>
	var other := -1
	for id in range(2, m.nations.size()):
		if m.nations[id].alive and m.nations[id].land > 0:
			other = id
			break
	_cmd(m, "nation %d gold 4242" % other)
	_ok(is_equal_approx(m.nations[other].gold, 4242.0), "nation <id> gold sets that nation's gold")
	var nm: String = str(m.nations[other].name).split(" ")[0]
	_cmd(m, "nation %s troops 777" % nm)
	_ok(is_equal_approx(m.nations[other].troops, 777.0), "nation <name> troops sets troops (%s)" % nm)
	_cmd(m, "nation %d troops +23" % other)
	_ok(is_equal_approx(m.nations[other].troops, 800.0), "nation <id> troops +23 adds (%s)" % m.nations[other].troops)

	# assignments and expressions
	_cmd(m, "boat_speed = 6.0")
	_ok(is_equal_approx(m.boat_speed, 6.0), "boat_speed = 6.0 assigns")
	_cmd(m, "NUKE_R[7] = 27")
	_ok(is_equal_approx(float(m.NUKE_R[7]), 27.0), "NUKE_R[7] = 27 assigns")
	m.NUKE_R[7] = 30.0
	_cmd(m, "nations[%d].gold = 9e8" % other)
	_ok(is_equal_approx(m.nations[other].gold, 9e8), "nations[i].gold = 9e8 assigns")
	out = _cmd(m, "1 + 2")
	_ok(out.find("3") >= 0, "an expression prints its value (%s)" % out.strip_edges())

	out = _cmd(m, "vars")
	_ok(out.find("god_mode") >= 0, "vars lists the live variables")
	out = _cmd(m, "leaderboard")
	_ok(out.find("leaderboard") >= 0, "leaderboard toggles it")
	out = _cmd(m, "bogus_cmd_xyz")
	_ok(out.find("Unknown") >= 0, "an unknown command says so (%s)" % out.strip_edges())
	_cmd(m, "clear")
	_ok(_log(m).strip_edges().is_empty(), "clear empties the log")

	_cmd(m, "nation %d alive false" % other)
	_ok(not m.nations[other].alive, "nation <id> alive false")
	m.nations[other].alive = true
	_cmd(m, "win")
	_ok(m.state != "play", "win ends the match (state %s)" % m.state)

	print("test_console_cmds: %d fail(s)" % fails)
	quit(1 if fails > 0 else 0)
