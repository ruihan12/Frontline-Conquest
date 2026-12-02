# Online structure capture: each viewer gets the host's capture note once and its own "Captured" float
# (owner 2026-12-02: the viewer's own _set_owner used to add a second copy of the note and ka-ching).
#   godot --headless --path . -s res://tests/test_net_capture.gd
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
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false  # (the waiting room has its own test: test_net_lobby.gd)
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = ca
	clients[2] = cb
	ca.join("Alice")
	cb.join("Bob")
	_ok(host.human_count() == 2, "two people joined")
	_ok(ca.started and cb.started, "both viewers started their round from HELLO")
	var nb: int = host.peers[2].nid
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	var tb: int = hs.m._find_spawn_tile(hs.m.W / 4, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": tb})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(50)
	# a defense post of Bob's on one of his tiles, replicated to both viewers
	var bt := -1
	for t in hs.m.owner_map.size():
		if hs.m.owner_map[t] == nb and not hs.m.struct_at.has(t):
			bt = t
			break
	_ok(bt >= 0, "Bob has land")
	hs.m._struct_add(3, bt, nb)
	hs.step(15)
	_ok(ha.m.struct_at.has(bt) and hb.m.struct_at.has(bt), "both viewers list Bob's structure")
	ha.m.notes.clear(); hb.m.notes.clear(); ha.m.floats.clear(); hb.m.floats.clear()
	host.peers[1].note_budget = 6.0; host.peers[2].note_budget = 6.0
	# Alice takes the tile
	hs.m._set_owner(bt, 1)
	hs.step(5)
	_ok(ha.m.owner_map[bt] == 1 and int(ha.m.struct_at[bt].o) == 1, "Alice's viewer shows the structure as hers")
	var a_cap := 0
	for n in ha.m.notes:
		if str(n.text).begins_with("Captured "): a_cap += 1
	var b_cap := 0
	for n in hb.m.notes:
		if str(n.text).contains(" captured your "): b_cap += 1
	_ok(a_cap == 1, "Alice gets the capture note once (%d)" % a_cap)
	_ok(b_cap == 1, "Bob gets the lost-structure note once (%d)" % b_cap)
	_ok(ca.last_event.get("type") == "sfx" and ca.last_event.get("key") == "ka_ching", "Alice's ka-ching comes from the host")
	_ok(ha.m.floats.size() == 1 and str(ha.m.floats[0].text) == "Captured", "Alice's viewer floats \"Captured\" once")
	_ok(hb.m.floats.is_empty(), "Bob's viewer floats nothing")
	print("NET_CAPTURE_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	hs.m.queue_free(); ha.m.queue_free(); hb.m.queue_free()
	quit(fails)
