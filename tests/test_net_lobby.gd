# Waiting room and shared spawn phase over an in-process pipe.
#   godot --headless --path . -s res://tests/test_net_lobby.gd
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
	var hc = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async(); await hc.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.start_match(0, 0, 8, 1)
	_ok(host.lobby, "the match opens in the waiting room")
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = ca
	clients[2] = cb
	host.lobby_secs = 200.0  # (a long countdown, so the checks below have room)
	host.lobby_left = 200.0
	host.frame(5.0)
	_ok(is_equal_approx(host.lobby_left, host.lobby_secs), "the countdown waits for the first player")
	ca.join("Alice")
	_ok(ha.m.net_lobby.get("on", false) and int(ha.m.net_lobby.players) == 1, "Alice is told the room is open (1 player)")
	# upstream's waiting room (owner 2026-12-08, "Implement the upstream lobby"): the countdown runs from the first player;
	# a vote needs 2 players, until one has waited alone 30 s (then 1 may start it)
	host.frame(5.0)
	_ok(host.lobby_left < host.lobby_secs - 4.0, "alone, the countdown runs (%.1f s left)" % host.lobby_left)
	_ok(not bool(ha.m.net_lobby.get("waiting", true)) and int(ha.m.net_lobby.get("vote_min", 0)) == 2, "Alice is not held, the vote needs 2 at first")
	_ok(float(ha.m.net_lobby.get("solo_in", -1.0)) > 0.0, "she is told when the solo vote opens (%.0f s)" % float(ha.m.net_lobby.get("solo_in", -1.0)))
	host.frame(Host.VOTE_SOLO_AFTER_SECS)
	_ok(int(ha.m.net_lobby.get("vote_min", 0)) == 1, "alone for 30 s: one player may vote it through")
	_ok(host.lobby and host.lobby_left > Host.VOTE_START_SECS, "...but nothing started on its own")
	# bot players show up in the list in the last 10 s, never more than the empty places, and only the people count as votes
	var left0: float = host.lobby_left
	host.lobby_left = Host.FILL_REVEAL_SECS + 0.5
	host.frame(0.6)
	host.frame(8.8)
	var lb: Dictionary = ha.m.net_lobby
	_ok(int(lb.players) > 1 and int(lb.players) <= int(lb.max) and int(lb.humans) == 1, "bot players joined the list (%d of %d, humans %d)" % [int(lb.players), int(lb.max), int(lb.humans)])
	_ok(lb.names.size() == int(lb.players), "the list names them all (%d)" % lb.names.size())
	host.lobby_left = left0
	host._fill = {}
	cb.join("Bob")
	_ok(not bool(ha.m.net_lobby.get("waiting", true)), "a second player in")
	_ok(int(ha.m.net_lobby.get("vote_min", 0)) == 2, "with two in, the vote needs 2 again")
	_ok(int(ha.m.net_lobby.players) == 2 and int(hb.m.net_lobby.players) == 2, "both see 2 players")
	_ok(ha.m.in_waiting_room() and host.apply_intent(1, {"type": "spawn", "tile": 5}) == false, "no spawn in the waiting room")
	host.frame(10.0)
	_ok(host.lobby_left < left0 - 9.0, "the countdown runs")
	ca.send_vote(true)
	_ok(int(ha.m.net_lobby.votes) == 1 and int(ha.m.net_lobby.need) == 2, "1 of 2 votes needed")
	_ok(host.lobby_left > Host.VOTE_START_SECS, "one vote does not start it")
	cb.send_vote(true)
	_ok(host.lobby_left <= Host.VOTE_START_SECS, "two thirds voted: it starts in %d s" % int(Host.VOTE_START_SECS))
	host.frame(Host.VOTE_START_SECS - Host.JOIN_CLOSE_SECS + 1.0)
	var cc := Client.new(hc.m, func(pkt: PackedByteArray) -> void: host.on_message(3, pkt))
	clients[3] = cc
	cc.join("Late")
	_ok(cc.rejected == "match_started", "joins close just before the start (%s)" % cc.rejected)
	host.frame(Host.JOIN_CLOSE_SECS + 1.0)
	_ok(not host.lobby and hs.m.state == "pick", "the room closed, the spawn phase is on")
	_ok(is_equal_approx(hs.m.deploy_t, Host.SPAWN_SECS), "one shared spawn timer (%d s)" % int(hs.m.deploy_t))
	_ok(not ha.m.net_lobby.on, "viewers are told it closed")
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	_ok(hs.m.nations[1].land > 0, "Alice picked her start")
	var nb: int = host.peers[2].nid
	_ok(hs.m.nations[nb].land == 0, "Bob has not")
	host.autoplace()
	_ok(hs.m.nations[nb].land > 0, "Bob gets a start chosen for him when the timer ends (%d tiles)" % hs.m.nations[nb].land)
	# a PC that hosts and plays (party host, HOST ON THIS PC, a browser host over WebRTC): a friend's pick starts the
	# timer, and a host who never clicked still gets a start when it ends
	var hd = load("res://sim/headless_sim.gd").new(self)
	var he = load("res://sim/headless_sim.gd").new(self)
	await hd.ready_async(); await he.ready_async()
	var pc_clients := {}
	var pc := Host.new(hd.m, func(peer: int, pkt: PackedByteArray) -> void: pc_clients[peer].on_message(pkt))
	pc.host_is_player = true
	pc.start_match(0, 0, 8, 1)
	var cf := Client.new(he.m, func(pkt: PackedByteArray) -> void: pc.on_message(7, pkt))
	pc_clients[7] = cf
	cf.join("Friend")
	var nf: int = pc.peers[7].nid
	cf.send_intent({"type": "spawn", "tile": hd.m._find_spawn_tile(hd.m.W / 2, hd.m.H / 2)})
	_ok(hd.m.nations[nf].land > 0 and hd.m.nations[hd.m.PLAYER].land == 0, "the friend picked, the host has not")
	pc.autoplace()
	_ok(hd.m.nations[hd.m.PLAYER].land > 0, "the host gets a start chosen when the timer ends (%d tiles)" % hd.m.nations[hd.m.PLAYER].land)
	print("net lobby: %d failures" % fails)
	quit(1 if fails else 0)
