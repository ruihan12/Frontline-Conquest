# Bulk nuke launch online (owner report 2026-12-02, "launch multiple nukes (e.g. 41) doesn't work on multiplayer"):
# the server clamped an intent's amount to 10, so only 10 of a 41 launch flew. A viewer's 41 and 50 must all leave,
# NUKE_GAP_TICKS apart, as in solo (net/intents.gd); the cap is the bulk ring's last slot (UIRules.MAX_BULK).
#   godot --headless --path . -s res://tests/test_net_bulk_nuke.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _mine(m) -> int:
	var n := 0
	for ms in m.missiles:
		if int(ms.o) == 1:
			n += 1
	return n

func _launch(hs, ca, amount: int, target: int) -> Array:
	var m = hs.m
	m.nations[1].gold = 1.0e12
	var n0 := _mine(m)
	var g0: float = float(m.nations[1].gold)
	var cost: float = m.nuke_cost(7, 1)
	ca.send_intent({"type": "nuke", "kind": "atom", "tile": target, "amount": amount, "icbm": false})
	var first := _mine(m) - n0
	var ticks := 0
	while m.nuke_queue.size() > 0 and ticks < 400:
		hs.step(1)
		ticks += 1
	return [first, _mine(m) - n0, roundi((g0 - float(m.nations[1].gold)) / cost), ticks]

func _init() -> void:
	OS.set_environment("NO_CAPITALS", "1")  # written before capitals; tests/test_capitals.gd covers them
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async()
	var host := Host.new(hs.m, func(_peer: int, pkt: PackedByteArray) -> void: ha_on(ha, pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	_client = Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var ca = _client
	ca.join("Alice")
	var m = hs.m
	var ta: int = m._find_spawn_tile(m.W / 2, m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	m.state = "play"; m.deploy_t = 0.0; m.peace = 0.0
	m.begin_shields()
	hs.step(20)
	_ok(Host.MAX_AMOUNT == UIRules.MAX_BULK, "the server's cap is the bulk ring's last slot (%d)" % Host.MAX_AMOUNT)
	# a silo on Alice's land, levelled to 60 in one bulk build (also capped at MAX_AMOUNT a packet)
	m.nations[1].gold = 1.0e12
	ca.send_intent({"type": "build", "kind": "silo", "tile": ta})
	var silo := {}
	for st in m.structs:
		if int(st.o) == 1 and int(st.k) == 5:
			silo = st
	_ok(not silo.is_empty(), "Alice built a silo")
	silo["bt"] = 0.0  # (built)
	ca.send_intent({"type": "build", "kind": "silo", "tile": int(silo.get("tile", ta)), "amount": 59})
	_ok(int(silo.get("level", 1)) == 51, "a 59-level bulk upgrade is capped at %d a packet (level %d)" % [Host.MAX_AMOUNT, int(silo.get("level", 1))])
	ca.send_intent({"type": "build", "kind": "silo", "tile": int(silo.get("tile", ta)), "amount": 9})
	_ok(int(silo.get("level", 1)) == 60, "silo at level 60 (%d)" % int(silo.get("level", 1)))
	silo["shots"] = []  # (each upgrade starts its new slot reloading, upstream: load them all now)
	# an unowned target far from the silo, so nothing lands while the batch leaves
	var target := -1
	var best := -1.0
	for t in range(0, m.W * m.H, 97):
		if m.owner_map[t] == 0:  # (open water may be bombed)
			var d := Vector2(t % m.W, t / m.W).distance_to(Vector2(ta % m.W, ta / m.W))
			if d > best:
				best = d; target = t
	_ok(target >= 0, "a far unowned target (%d tiles away)" % int(best))
	var r41: Array = _launch(hs, ca, 41, target)
	_ok(r41[0] == 1, "the first bomb leaves at once (%d)" % r41[0])
	_ok(r41[1] == 41 and r41[2] == 41, "all 41 bombs launched online (%d missiles, %d paid)" % [r41[1], r41[2]])
	_ok(r41[3] >= 40 * m.NUKE_GAP_TICKS - 1 and r41[3] <= 40 * m.NUKE_GAP_TICKS + 1, "0.2 s apart: the batch takes %d ticks" % r41[3])
	m.missiles = m.missiles.filter(func(ms) -> bool: return int(ms.o) != 1)  # (the first batch is gone)
	silo["shots"] = []  # reload the silo for the next batch
	var r60: Array = _launch(hs, ca, 60, target)
	_ok(r60[1] == Host.MAX_AMOUNT and r60[2] == Host.MAX_AMOUNT, "a packet asking for 60 launches %d (%d missiles)" % [Host.MAX_AMOUNT, r60[1]])
	print("NET_BULK_NUKE_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	for h in [hs, ha]:
		h.m.queue_free()
	quit(fails)

var _client = null

func ha_on(_ha, pkt: PackedByteArray) -> void:
	if _client != null:
		_client.on_message(pkt)
