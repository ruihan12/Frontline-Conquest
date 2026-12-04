# A team game needs two people even where one may start a match (FRONTLINE_VOTE_MIN=1): alone, the countdown holds.
#   godot --headless --path . -s res://tests/test_lobby_solo_team.gd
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
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.vote_min = 1
	host.team_game = true
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	clients[1] = ca
	ca.join("Alice")
	for i in 40:
		host.frame(5.0)
	_ok(host.lobby and is_equal_approx(host.lobby_left, host.lobby_secs), "alone in a team game: the countdown holds (%.1f s left)" % host.lobby_left)
	_ok(bool(ha.m.net_lobby.get("waiting", false)) and int(ha.m.net_lobby.get("vote_min", 0)) == 2, "the room says it waits for another player")
	ca.send_vote(true)
	host.frame(15.0)
	_ok(host.lobby and not bool(ha.m.net_lobby.get("vote_started", false)), "a solo vote does not start it")
	print("LOBBY_SOLO_TEAM_TEST ", "PASS" if fails == 0 else "FAIL", " fails=%d" % fails)
	quit(0 if fails == 0 else 1)
