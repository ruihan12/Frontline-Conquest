# Capitals rules (sim/capitals.gd).   godot --headless --path . -s res://tests/test_capitals.gd
extends SceneTree

var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	var R = load("res://sim/rules.gd")
	_ok(R.build_cost("sam", 0) == 1125000.0 and R.build_cost("sam", 5) == 2250000.0, "SAMs cost 25% less")
	hs.start(0, 0, Vector2(0.5, 0.38), 40, 5e7)
	var c = m.sim_cap
	var me: int = m.PLAYER
	_ok(c != null and c.has_capital(me), "the player has a capital")
	var t: int = c.caps[me].tile
	_ok(m.struct_at.has(t) and m.struct_at[t].k == 0 and m.struct_at[t].o == me, "it is a city on its own land")
	_ok(m.build_cost(me, 0) == R.build_cost("city", 0), "the capital does not raise the next city's price")
	var tribes := 0
	var nations_with := 0
	var other := 0
	for id in c.caps:
		if m.kind_of(id) == R.KIND_TRIBE: tribes += 1
		elif id != me:
			nations_with += 1
			if other == 0: other = id
	_ok(tribes == 0 and nations_with > 0, "AI nations have capitals, tribes do not (%d)" % nations_with)

	# conventional damage leaves the capital alone
	m.sim_ars.damage_struct(m.struct_at[t], 100000, other)
	hs.step(1)
	_ok(m.struct_at.has(t) and c.is_capital_struct(m.struct_at[t]), "artillery cannot destroy it")

	# above level 1 conventional damage knocks the capital down a level at a time, never below level 1 (owner 2026-12-09)
	m.struct_at[t].level = 3
	hs.step(1)
	m.sim_ars.damage_struct(m.struct_at[t], 100000, other)
	hs.step(1)
	_ok(m.struct_at.has(t) and int(m.struct_at[t].level) == 2, "a level 3 capital is knocked down to level 2 (%d)" % int(m.struct_at[t].level))
	m.sim_ars.damage_struct(m.struct_at[t], 100000, other)
	hs.step(1)
	_ok(m.struct_at.has(t) and int(m.struct_at[t].level) == 1, "and to level 1")
	m.sim_ars.damage_struct(m.struct_at[t], 100000, other)
	hs.step(1)
	_ok(m.struct_at.has(t) and c.is_capital_struct(m.struct_at[t]) and int(m.struct_at[t].level) == 1, "a level 1 capital is not damaged")

	# first minute: cannot be taken
	m._set_owner(t, other)
	hs.step(1)
	_ok(m.owner_map[t] == me and m.nations[me].alive and m.struct_at[t].o == me, "no capture in the first minute")

	# first nuke: absorbed, zone untouched
	var pos := Vector2(t % m.W + 0.5, t / m.W + 0.5)
	var zone := {}
	for tt in c._disk(t, 5): zone[tt] = [m.owner_map[tt], m.fallout[tt]]
	m.detonate(other, pos, 18.0)
	hs.step(1)
	var changed := 0
	for tt in zone:
		if m.fallout[tt] != zone[tt][1] or (zone[tt][0] == me and m.owner_map[tt] != me): changed += 1
	_ok(m.nations[me].alive and c.has_capital(me) and not c.caps[me].shield and m.struct_at.has(t), "the first nuke is absorbed")
	_ok(changed == 0, "the 5 tile zone is unaffected (%d changed)" % changed)

	# owner 2026-12-08: a capital whose shield took a nuke is immune to nukes for 25 s
	m.detonate(other, pos, 18.0)
	hs.step(1)
	_ok(m.nations[me].alive and c.has_capital(me), "a nuke inside the 25 s immunity does nothing")
	hs.step(260)
	# second nuke: knocked out, all land neutral, gold to the nuker
	m.nations[me].gold = 1000000.0
	var gold0: float = m.nations[other].gold
	m.detonate(other, pos, 18.0)
	hs.step(1)
	var mine := 0
	for o in m.owner_map:
		if o == me: mine += 1
	_ok(not c.has_capital(me) and mine == 0 and not m.nations[me].alive, "the second nuke knocks the player out, land neutral (%d left)" % mine)
	_ok(m.nations[other].gold > gold0 + 100000.0, "the nuker gets the gold")

	# capture after the first minute
	var victim := 0
	for id in c.caps:
		if id != other and m.nations[id].alive:
			victim = id
			break
	c.start = m.sim_atk.tick - c.PROTECT_TICKS
	var vt: int = c.caps[victim].tile
	m._set_owner(vt, other)
	hs.step(1)
	var left := 0
	for o in m.owner_map:
		if o == victim: left += 1
	_ok(not m.nations[victim].alive and left == 0 and m.owner_map[vt] == other, "taking the capital tile knocks them out at once (%d left)" % left)

	# last capital standing: only from 10 minutes on
	for id in c.caps.keys():
		if id != other:
			c._drop(id)
	hs.step(1)
	_ok(c.winner == 0, "no capital win before 10 minutes")
	c.start = m.sim_atk.tick - c.WIN_TICKS
	hs.step(1)
	_ok(c.winner == other, "the last capital wins after 10 minutes")

	# the last two falling together: more land wins
	c.begin()
	var ids: Array = c.caps.keys()
	for id in ids.slice(2): c._drop(id)
	c.start = m.sim_atk.tick - c.WIN_TICKS
	var a: int = c.caps.keys()[0]
	var b: int = c.caps.keys()[1]
	var big: int = a if m.nations[a].land > m.nations[b].land else b
	c._fall({a: b, b: a})
	_ok(c.winner == big and m.nations[big].land > 0, "a tie goes to the one with more land")

	print("CAPITALS_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails > 0 else 0)
