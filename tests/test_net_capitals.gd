extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var failures := 0


func check(ok: bool, description: String) -> void:
	print(("ok   " if ok else "FAIL ") + description)
	if not ok:
		failures += 1


func _init() -> void:
	var host_sim = load("res://sim/headless_sim.gd").new(self)
	var viewer_sim = load("res://sim/headless_sim.gd").new(self)
	await host_sim.ready_async()
	await viewer_sim.ready_async()
	var game = host_sim.m
	var viewer = viewer_sim.m
	var connections := {}
	var host := Host.new(game, func(peer: int, packet: PackedByteArray) -> void:
		if connections.has(peer):
			connections[peer].on_message(packet))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var first := host.join(10, "Alice", 1)
	var second := host.join(20, "Bob", 2)
	host.ranked = true
	var a: int = game._find_spawn_tile(game.W / 2, game.H / 2)
	var b: int = game._find_spawn_tile(game.W / 4, game.H / 2)
	host.apply_intent(first, {"type": "spawn", "tile": a})
	host.apply_intent(second, {"type": "spawn", "tile": b})
	game.state = "play"
	game.begin_shields()
	check(game.sim_cap.has_capital(first) and game.sim_cap.has_capital(second), "both human seats hold capitals")

	var token: String = host.peers[10].resume
	host.transport_lost(10, Time.get_ticks_msec() - 120_000)
	host.expire_disconnected(Time.get_ticks_msec())
	check(game.is_bot(first) and game.sim_ai.st.has(first), "disconnected nation is ready for AI control")
	game.sim_ai.tick()
	check(game.sim_ai.st[first].started, "the AI can command the first server seat")
	check(host.peers.has(10) and not host.left_early.has(first), "disconnect stays resumable beyond the original grace period")

	var fresh := Client.new(viewer, func(packet: PackedByteArray) -> void: host.on_message(30, packet))
	connections[30] = fresh
	fresh.resume_token = token
	fresh.resume()
	check(host.peers.has(30) and not game.is_bot(first) and not host.left_early.has(first), "a fresh client reclaims the same nation")
	check(viewer.remote_capitals.get(1, {}).get("tile") == game.sim_cap.caps[first].tile, "viewer sees its own capital")
	game.sim_cap.caps[first].shield = false
	fresh.on_message(Host._pack(Host.S_STATE, host._state_dict(first)))
	check(not viewer.remote_capitals[1].shield, "viewer sees the spent shield")

	game.nations[first].land = 1
	game.nations[second].land = 30
	host.on_message(30, Host._pack(Host.C_LEAVE, {}))
	check(game.is_bot(first) and host.left_early.has(first) and not host._resume(31, token), "deliberate leave gives control to a bot and revokes the seat")
	for entry in host.placements(first):
		if entry.nid == first:
			check(entry.placement == 2, "a winning takeover cannot improve a quitter's rank")

	var second_token: String = host.peers[20].resume
	host.transport_lost(20)
	connections[20] = fresh
	check(host._resume(20, second_token), "a reconnect can reuse the same transport peer ID")
	host.transport_lost(20)
	game.sim_cap._drop(second)
	game.sim_cap._wipe(second, first)
	game.nations[second].alive = false
	check(not host._resume(40, str(host.peers[20].resume)), "the seat expires immediately when its capital falls")
	host._send_full(20)
	viewer._online_elim_tick(1.0)
	viewer._online_elim_tick(1.0)
	check(viewer.client.over.is_open, "the online viewer sees the defeat screen")
	check(viewer.capital_knockouts.has(1), "an online viewer receives the cause of elimination")
	var copy: Dictionary = viewer.client.over._copy("eliminated", 0, 0, -1, 12.0, true)
	check(copy.sub == "Your capital fell at %s." % UITheme.fmt_time(12.0), "elimination copy identifies the fallen capital")
	var state: Dictionary = host._state_dict(first)
	check(not state.capitals.has(second), "capital knockout is visible in replicated state")
	for waiting in [true, false]:
		for placed in [true, false]:
			host.team_game = waiting or not placed
			host.lobby_enabled = waiting
			host.start_match(0, 0, 0)
			var nid := host.join(50, "Carol", 3)
			host.join(60, "Dave", 4)
			if placed:
				host.apply_intent(nid, {"type": "spawn", "tile": game._find_spawn_tile(game.W / 2, game.H / 2)})
			var held: String = host.peers[50].resume
			# Simulate the connection dropping before the match enters play.
			# in the waiting room the grace is still running when the room closes; in the spawn phase it is long past
			host.transport_lost(50, Time.get_ticks_msec() - (0 if waiting else 120_000))
			host.expire_disconnected(Time.get_ticks_msec())
			if host.team_game:
				host.make_teams()
				check(int(game.nations[nid].get("team", 0)) > 0, "the disconnected seat keeps a team")
			if waiting:
				host._end_lobby()
				host.expire_disconnected(Time.get_ticks_msec() + 3_600_000)
			host.autoplace()
			game.state = "play"
			game.begin_shields()
			host.expire_disconnected(Time.get_ticks_msec())
			check(game.sim_cap.has_capital(nid) and game.is_bot(nid), "pre-play disconnect gets a bot with a capital (waiting=%s placed=%s)" % [waiting, placed])
			check(host._resume(51, held) and not host.left_early.has(nid), "pre-play disconnect can rejoin without a ranked quit")
	# a tab closed in the waiting room gives its seat back after the grace, or closed tabs would fill the room
	host.team_game = false
	host.lobby_enabled = true
	host.start_match(0, 0, 0)
	for i in 8:
		host.join(100 + i, "Tab%d" % i)
		host.transport_lost(100 + i, Time.get_ticks_msec())
	host.expire_disconnected(Time.get_ticks_msec() + Host.RESUME_GRACE_MS + 1)
	check(host.peers.is_empty() and host.join(500, "Newcomer") > 0, "closed tabs in the waiting room free their seats")
	# nobody connected for 2 minutes ends the match (bots would otherwise play it out and keep newcomers waiting)
	host.team_game = false
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var results := []
	host.on_end = func(list: Array) -> void: results.append(list)
	for who in [[10, "Alice"], [20, "Bob"]]:
		host.apply_intent(host.join(who[0], who[1]), {"type": "spawn", "tile": game._find_spawn_tile(game.W / (2 if who[0] == 10 else 4), game.H / 2)})
	game.state = "play"
	game.begin_shields()
	var back: String = host.peers[10].resume
	host.transport_lost(10)
	host.frame(300.0)
	host.check_end()
	check(not host.ended, "one player still connected: no time limit")
	host.transport_lost(20)
	host.frame(Host.ABANDON_SECS - 1.0)
	host.check_end()
	check(not host.ended, "nobody connected for under 2 minutes: the match goes on")
	check(host._resume(11, back), "a player is back")
	host.frame(5.0)
	host.transport_lost(11)
	host.frame(Host.ABANDON_SECS - 1.0)
	host.check_end()
	check(not host.ended, "the 2 minutes start over after somebody was back")
	host.frame(2.0)
	host.check_end()
	check(host.ended and game.state == "over" and results.is_empty(), "nobody connected for 2 minutes: the match ends once")
	host.start_match(0, 0, 8, 1)
	check(not host.ended and not host.abandoned, "the next match starts clean")
	for scenario in ["spawn", "play", "mixed", "player host"]:
		host.host_is_player = scenario == "player host"
		host.start_match(0, 0, 0)
		host.join(10, "Alice")
		if scenario == "mixed":
			host.join(20, "Bob")
		if scenario != "spawn":
			host.autoplace()
			game.state = "play"
			game.begin_shields()
		if scenario == "mixed":
			host.transport_lost(10)
			host.leave(20)
		else:
			host.on_message(10, Host._pack(Host.C_LEAVE, {}))
		# everybody left on purpose: only bots remain, 20 s; a seat that is only disconnected keeps the 2 minutes
		var wait: float = Host.ABANDON_SECS if scenario == "mixed" else Host.BOTS_ONLY_SECS
		host.frame(wait - 1)
		check(not host.ended, "%s: still open before the deadline" % scenario)
		host.frame(1)
		check(host.ended == (scenario != "player host"), "%s: only the empty dedicated match ends" % scenario)
		if host.ended:
			check(host.result_winner == 0 and results.is_empty(), "%s: abandonment records no winner or results" % scenario)
	print("NET_CAPITALS ", "PASS" if failures == 0 else "FAIL")
	quit(0 if failures == 0 else 1)
