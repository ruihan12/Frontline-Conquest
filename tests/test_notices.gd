# The gameplay notices of upstream's Sim / SimNaval / SimStructures / SimAttacks (a transport sailing, landing, turning back, a
# structure captured, an elimination, a conquest that leaves pockets, the attack refusals, a warship heading for repairs).
#   godot --headless --path . -s res://tests/test_notices.gd
extends SceneTree

var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _has(g, part: String) -> bool:
	for n in g.notes:
		if str(n.text).contains(part):
			return true
	return false

func _kind_of(g, part: String) -> String:
	for n in g.notes:
		if str(n.text).contains(part):
			return str(n.kind)
	return ""

func _init() -> void:
	var so = load("res://sim/headless_sim.gd").new(self)
	await so.ready_async()
	so.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	await process_frame
	so.step(20)
	var g = so.m
	var me: int = int(g.PLAYER)
	var foe := 2
	for id in range(2, g.nations.size()):
		if int(g.nations[id].land) > 0 and g.kind_of(id) != SimRules.KIND_TRIBE:
			foe = id
			break
	g.peace = 0.0
	# the player is the one who hears: a transport of the foe's toward the player's coast
	var my_tile := -1
	for i in g.W * g.H:
		if g.owner_map[i] == me:
			my_tile = i
			break
	g.notes.clear()
	g._spawn_boat(foe, PackedVector2Array([Vector2(1, 1), Vector2(2, 2)]), my_tile, 40.0)
	_ok(_has(g, "sent a transport toward your coast") and _kind_of(g, "sent a transport") == "bad", "the target hears of the transport, as an alert (tile %d owner %d, notes %s)" % [my_tile, g.owner_map[my_tile] if my_tile >= 0 else -9, str(g.notes.map(func(n): return str(n.kind) + ":" + str(n.text)))])
	g.boats.clear()
	# the player's transport lands on the foe: both are told
	var foe_tile := -1
	for i in g.W * g.H:
		if g.owner_map[i] == foe and g._coastal(i):
			foe_tile = i
			break
	g.notes.clear()
	g.nations[me].troops = 500.0
	g._spawn_boat(me, PackedVector2Array([Vector2(1, 1), Vector2(2, 2)]), foe_tile, 40.0)
	var bt = g.boats[g.boats.size() - 1]
	bt.d = 1.0e9
	g._tick_boats(0.1)
	_ok(_has(g, "Your transport landed"), "the lander hears of the landing (%s)" % [str(g.notes.map(func(n): return n.text))])
	# an attack on an ally is refused with the upstream words
	g.notes.clear()
	g.form_alliance(me, foe)
	g.launch_attack(me, foe, 0.2)
	_ok(_has(g, "You can't attack your ally"), "attacking an ally says so")
	g.end_alliance(me, foe, 0)
	# a structure captured
	var city = null
	for s in g.structs:
		if int(s.o) == foe:
			city = s
			break
	g.notes.clear()
	if city != null:
		g._set_owner(int(city.tile), me)
		_ok(_has(g, "Captured "), "the capturer hears \"Captured X from Y!\"")
	else:
		_ok(false, "the foe has a structure to capture")
	# the victim of a conquest that leaves land behind
	g.notes.clear()
	g.nations[me].land = maxi(1, int(g.nations[me].land))
	g._on_conquest(me, foe, 0.0)
	_ok(_has(g, "has conquered your nation"), "a fall that leaves pockets tells the victim")
	print("NOTICES ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(fails)
