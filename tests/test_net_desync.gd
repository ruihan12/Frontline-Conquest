# Desync detector (owner 2026-12-07): the host adds a sampled ownership hash to every 10th S_TICK; a viewer whose own
# map hashes differently asks for a snapshot (C_RESYNC) and is made whole; matching viewers never ask.
#   godot --headless --path . -s res://tests/test_net_desync.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _init() -> void:
	OS.set_environment("NO_CAPITALS", "1")
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	clients[1] = ca
	ca.join("Alice")
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(60)
	_ok(ca.desyncs == 0 and host.desync_reports == 0, "a viewer in step never asks for a resync (%d mismatches over 60 ticks)" % ca.desyncs)
	# the hash is a function of the map and the receiver: same map and salt, same value; another tile, another value
	var NetRep = load("res://net/rep.gd")
	var h1: int = NetRep.sample_hash(hs.m.owner_map, 30, 1)
	_ok(h1 == NetRep.sample_hash(hs.m.owner_map, 30, 1), "the sampled hash is stable")
	# a wrong map on the viewer: half the tiles flipped
	for i in range(0, ha.m.owner_map.size(), 2):
		if ha.m.owner_map[i] >= 0:  # (land only: water stays water, a wrong map is wrong about who owns what)
			ha.m.owner_map[i] = 7
	hs.step(12)  # a multiple of 10 comes by
	_ok(ca.desyncs >= 1, "the viewer sees the mismatch (%d)" % ca.desyncs)
	_ok(host.desync_reports == 1, "and asks the host once (%d reports)" % host.desync_reports)
	hs.step(2)
	var diff := 0
	for i in hs.m.owner_map.size():
		if ha.m.owner_map[i] != hs.m.owner_map[i]:
			diff += 1
	_ok(diff == 0, "the snapshot made the viewer whole (%d differing tiles)" % diff)
	var seen := ca.desyncs
	hs.step(40)
	_ok(ca.desyncs == seen, "no more mismatches after the resync")
	print("NET_DESYNC ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails else 0)
