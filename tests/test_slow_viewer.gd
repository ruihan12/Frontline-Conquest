# Flow control (owner 2026-12-03: a slow viewer ran 3-5 minutes behind): a viewer that stops acking is sent only a
# few ticks ahead, and gets everything it missed in one batch once it catches up.
#   godot --headless --path . -s res://tests/test_slow_viewer.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async()
	var box := {"client": null, "queue": [], "stall": false, "got": 0}
	var host := Host.new(hs.m, func(_p: int, pkt: PackedByteArray) -> void:
		box.got += 1
		if box.stall: box.queue.append(pkt)
		else: box.client.on_message(pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 40, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	box.client = ca
	ca.join("Slow")
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(20)
	_ok(int(host.peers[1].get("ack_t", -1)) > 0, "the viewer acks ticks")
	box.stall = true
	var before: int = box.got
	hs.step(100)
	var sent: int = box.got - before
	var tick_marks := 0
	for pkt in box.queue:
		if pkt[0] == Host.S_TICK: tick_marks += 1
	_ok(tick_marks == Host.LAG_TICKS, "a silent viewer gets only %d ticks ahead (got %d, %d packets)" % [Host.LAG_TICKS, tick_marks, sent])
	box.stall = false
	var q: Array = box.queue
	box.queue = []
	for pkt in q: ca.on_message(pkt)  # it works through what it had, acking
	hs.step(1)
	_ok(not host.peers[1].has("held"), "the held changes went out in one catch-up batch")
	var diff := 0
	for i in hs.m.owner_map.size():
		var a: int = hs.m.owner_map[i]
		var nid: int = host.peers[1].nid
		if a == 1: a = nid
		elif a == nid: a = 1
		if a != ha.m.owner_map[i]: diff += 1
	_ok(diff == 0, "the viewer's map matches the host again (%d tiles differ)" % diff)
	print("SLOW_VIEWER_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails > 0 else 0)
