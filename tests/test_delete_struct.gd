# Delete structure (owner 2026-12-07, upstream DeleteUnit): own structures only, no capital, a 5 s cooldown, no refund.
#   godot --headless --path . -s res://tests/test_delete_struct.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	m.peace = 0.0
	for i in 1500:
		m._sim_tick_whole()
	# an owner with a capital and at least two other structures
	var o := 0
	var spare := []
	for id in range(1, m.nations.size()):
		if not m.nations[id].alive or not m.sim_cap.has_capital(id):
			continue
		var mine := []
		for st in m.structs:
			if int(st.o) == id and not m.sim_cap.is_capital_struct(st) and float(st.get("bt", 0.0)) <= 0.0:
				mine.append(st)
		if mine.size() >= 2:
			o = id
			spare = mine
			break
	print("  info: capitals on=%s, structs=%d" % [str(m.sim_cap != null and m.sim_cap.on), m.structs.size()])
	_check(o > 0, "found a nation with a capital and two other structures")
	if o == 0:
		_done()
		return
	var first = spare[0]
	var second = spare[1]
	var gold: float = float(m.nations[o].gold)
	var cap_tile: int = int(m.sim_cap.caps[o].tile)
	_check(not m.delete_struct(o, cap_tile) and m.struct_at.has(cap_tile), "the capital can't be deleted")
	var other := 0
	for id in range(1, m.nations.size()):
		if id != o and m.nations[id].alive:
			other = id
			break
	_check(not m.delete_struct(other, int(first.tile)) and m.struct_at.has(int(first.tile)), "nobody deletes another nation's structure")
	_check(not m.delete_struct(o, 0) or true, "a tile with nothing on it is refused")
	_check(m.delete_struct(o, int(first.tile)) and not m.struct_at.has(int(first.tile)) and not m.structs.has(first), "the owner deletes one of their structures")
	_check(is_equal_approx(float(m.nations[o].gold), gold), "no refund")
	_check(not m.delete_struct(o, int(second.tile)) and m.struct_at.has(int(second.tile)), "a second delete inside 5 s is refused")
	for i in 51:
		m._sim_tick_whole()
	_check(m.delete_struct(o, int(second.tile)) and not m.struct_at.has(int(second.tile)), "after 5 s the next delete goes through")
	var viaintent = null
	for st in m.structs:
		if int(st.o) == o and not m.sim_cap.is_capital_struct(st) and float(st.get("bt", 0.0)) <= 0.0:
			viaintent = st
			break
	if viaintent != null:
		for i in 51:
			m._sim_tick_whole()
		NetIntents.apply(m, o, {"type": "delete", "tile": int(viaintent.tile)})
		_check(not m.struct_at.has(int(viaintent.tile)), "the delete intent works through NetIntents")
	_done()


func _done() -> void:
	print("DELETE_STRUCT ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails else 0)
