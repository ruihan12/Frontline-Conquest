# Moving the capital onto another city for 5M (owner 2026-12-18, sim/capitals.gd move_capital).
#   godot --headless --path . -s res://tests/test_move_capital.gd
extends SceneTree

var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _own_tile(m, me: int, avoid: Array) -> int:
	for i in m.owner_map.size():
		if m.owner_map[i] == me and not m.struct_at.has(i) and not avoid.has(i):
			return i
	return -1


func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	hs.start(0, 0, Vector2(0.5, 0.38), 40, 5e7)
	var c = m.sim_cap
	var me: int = m.PLAYER
	var t0: int = c.caps[me].tile
	var t1: int = _own_tile(m, me, [t0])
	m._struct_add(0, t1, me)
	m.struct_at[t1].bt = 0.0
	_ok(c.move_capital(me, t1) == "Wait for the first minute to end", "no move in the first minute")
	hs.step(620)
	m.nations[me].gold = 1000000.0
	_ok(c.move_capital(me, t1) == "Not enough gold" and c.caps[me].tile == t0, "5M gold needed, nothing changes without it")
	m.nations[me].gold = 6000000.0
	_ok(c.move_capital(me, t0) == "That is already your capital", "not onto itself")
	var t2: int = _own_tile(m, me, [t0, t1])
	m._struct_add(1, t2, me)
	m.struct_at[t2].bt = 0.0
	_ok(c.move_capital(me, t2) == "Pick one of your own cities", "only a city")
	_ok(c.move_capital(me, -1) == "Pick one of your own cities", "a tile with nothing")
	_ok(c.move_capital(me, t1) == "" and c.caps[me].tile == t1 and c.by_tile.get(t1) == me and not c.by_tile.has(t0), "moved")
	_ok(is_equal_approx(float(m.nations[me].gold), 1000000.0), "5M paid")
	_ok(c.is_capital_struct(m.struct_at[t1]) and not c.is_capital_struct(m.struct_at[t0]), "the new city is the capital, the old one a plain city")
	m.nations[me].gold = 9000000.0
	_ok(c.move_capital(me, t0) == "Wait a moment before moving the capital again", "one minute between moves")
	hs.step(610)
	m.nations[me].gold = 9000000.0
	c.caps[me].shield = false
	_ok(c.move_capital(me, t0) == "Your capital's shield is spent", "no move once the shield is spent")
	c.caps[me].shield = true
	_ok(c.move_capital(me, t0) == "" and c.caps[me].tile == t0, "and back")
	hs.step(5)
	_ok(m.nations[me].alive and c.caps.has(me) and m.owner_map[t0] == me, "still standing after the ticks")
	print("move_capital: %s" % ("PASS" if fails == 0 else "%d FAIL" % fails))
	quit(1 if fails else 0)
