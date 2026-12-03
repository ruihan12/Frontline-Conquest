# Online elimination screen (owner report 2026-12-02, "multiplayer death screens don't exist"): a viewer whose nation
# falls while the match goes on gets upstream's ELIMINATED screen 0.8 s later (UIAdvisor.on_owner_eliminated /
# on_elim_timeout), with "Conquered by <killer>" (the killer rides the nation scalars, net/rep.gd), Keep watching,
# no PLAY AGAIN, no bottom bar, and the spectate pill's Leave; at the match's end (S_END) the result replaces it in
# place as MATCH OVER (UIAdvisor.on_game_over: a fallen player's online kind is "result").
#   godot --headless --path . -s res://tests/test_net_elim.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const NetRep = preload("res://net/rep.gd")
var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _texts(n: Node) -> Array:
	var out := []
	if n is Label:
		out.append(str(n.text))
	for ch in n.get_children():
		out.append_array(_texts(ch))
	return out


func _frames(n: int) -> void:
	for _i in n:
		await process_frame


func _initialize() -> void:
	OS.set_environment("NO_CAPITALS", "1")  # written before capitals; tests/test_capitals.gd covers them
	# nation scalars: a fallen nation carries its killer (swapped into the receiver's ids) and an army of 0
	var hm = load("res://sim/headless_sim.gd").new(self)
	await hm.ready_async()
	hm.start(0, 0)
	hm.m.nations[3].alive = false
	hm.m.nations[3].land = 0
	hm.m.nations[3].troops = 1030.0
	hm.m.nations[3]["last_by"] = 2
	var arr: Array = bytes_to_var(NetRep.encode_nations(hm.m, 2).decompress_dynamic(1 << 24, FileAccess.COMPRESSION_DEFLATE))
	var row3: Array = []
	var row2: Array = []
	for e in arr:
		if int(e[0]) == 3: row3 = e
		if int(e[0]) == 1: row2 = e
	_ok(row3.size() == 9 and int(row3[8]) == 1, "a fallen nation's killer travels, in the receiver's ids (2 -> 1): %s" % [row3.slice(8)])
	_ok(row3.size() > 1 and float(row3[1]) == 0.0, "a fallen nation's army reads 0, as upstream Sim._eliminate")
	_ok(row2.size() == 9 and int(row2[8]) == 0, "a living nation sends no killer")
	hm.m.queue_free()

	# a full client (main.tscn) watching a headless host
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	await _frames(2)
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hb.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	var c := Client.new(m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = c
	clients[2] = cb
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	c.join("Alice")
	cb.join("Bob")
	await _frames(4)
	_ok(m.net_remote and m.client != null, "the client is a remote viewer with the HUD")
	var nb: int = host.peers[1].nid
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	c.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": hs.m._find_spawn_tile(hs.m.W / 4, hs.m.H / 2)})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	for _k in 20:
		hs.step(1)
		await process_frame
	_ok(m.state == "play" and bool(m.nations[1].alive) and int(m.nations[1].land) > 0, "the viewer plays (%s, %d tiles)" % [m.state, int(m.nations[1].land)])
	await _frames(3)
	_ok(m.client.bar.visible, "the bottom bar shows while alive")
	# the result's numbers on a viewer (owner report 2026-12-02, an online VICTORY read 0.0% / 0 / 0): its own peak
	# land and army, and the nations it took the last tile of (the viewer runs no sim, so the kill rides the scalars)
	var bob0: int = host.peers[2].nid
	var victim := 0
	for id in range(2, hs.m.nations.size()):
		if id != nb and id != bob0 and bool(hs.m.nations[id].alive) and int(hs.m.nations[id].land) > 0 \
				and (victim == 0 or int(hs.m.nations[id].land) < int(hs.m.nations[victim].land)):
			victim = id
	_ok(victim > 0, "a small nation to take (%d)" % victim)
	_ok(int(m.stats.elims) == 0, "no kills yet")
	for t in hs.m.owner_map.size():
		if hs.m.owner_map[t] == victim:
			hs.m.nations[victim]["last_by"] = nb
			hs.m._set_owner(t, nb)
	for _k in 3:
		hs.step(1)
		await process_frame
	_ok(not bool(hs.m.nations[victim].alive), "the host marks the taken nation dead")
	_ok(int(m.stats.elims) == 1, "the viewer counts it: Nations eliminated %d" % int(m.stats.elims))
	_ok(float(m.stats.peak) > 0.0, "peak land tracked on the viewer (%.2f%%)" % float(m.stats.peak))
	_ok(float(m.stats.maxtroops) > 0.0, "max troops tracked on the viewer (%.0f)" % float(m.stats.maxtroops))
	for _k in 3:
		hs.step(1)
		await process_frame
	_ok(int(m.stats.elims) == 1, "counted once")
	_ok(not m.client.over.is_open, "no end screen while alive")
	# the killer: a nation (id 2 on the host) takes every tile of ours
	var bob: int = host.peers[2].nid
	var killer := 2
	while killer == nb or killer == bob:
		killer += 1
	for t in hs.m.owner_map.size():
		if hs.m.owner_map[t] == nb:
			hs.m.nations[nb]["last_by"] = killer
			hs.m._set_owner(t, killer)
	for _k in 3:
		hs.step(1)
		await process_frame
	_ok(not bool(hs.m.nations[nb].alive), "the host's sim marks the viewer's nation dead")
	_ok(not bool(m.nations[1].alive), "the viewer hears it (nation scalars)")
	_ok(int(m.nations[1].get("last_by", 0)) == NetRep.swap_id(killer, nb), "the viewer knows who took the last tile")
	_ok(not host.ended, "the match goes on (Bob still plays)")
	_ok(not m.client.over.is_open, "no screen at once: the last tiles fall first (0.8 s)")
	var t0 := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < 1500 and not m.client.over.is_open:
		await process_frame
	var over = m.client.over
	_ok(over.is_open and over._kind == "eliminated", "ELIMINATED opens online (%s)" % over._kind)
	var kname: String = m.nations[NetRep.swap_id(killer, nb)].name
	_ok(str(over._sub.text).begins_with("Conquered by %s at " % kname), "copy: '%s'" % over._sub.text)
	_ok(over._spec.visible and over._spec.text == "Keep watching", "Keep watching is offered")
	_ok(not over._again.visible, "no PLAY AGAIN online (upstream: solo only)")
	_ok(over._home.visible, "Return to title is offered")
	_ok(not m.client.bar.visible, "the bottom bar is gone (no army)")
	_ok(m.state == "play", "the viewer still follows the host's match")
	# Keep watching: the spectate pill, with Leave and no Play again
	over._spec.pressed.emit()
	await _frames(3)
	_ok(m.spectating and not over.is_open, "watching")
	_ok(m.client.spectate_pill.visible, "the spectate pill shows")
	_ok(not m.client._spec_again.visible and m.client._spec_leave.text == "Leave", "pill: Leave, no Play again (upstream MODE_MULTI)")
	_ok(str(m.client._spec_sub.text).begins_with("Conquered by %s" % kname), "pill copy: '%s'" % m.client._spec_sub.text)
	# no second ELIMINATED while watching
	await _frames(60)
	_ok(not over.is_open, "the ELIMINATED screen does not come back")
	# the match ends: the result in place, MATCH OVER (a fallen player online), once
	# the end, as the host sends it (the killer won)
	var send_end := func() -> void:
		host.ended = true
		hs.m.state = "over"
		var my: int = nb
		var ranks := []
		for id in range(1, hs.m.nations.size()):
			ranks.append([NetRep.swap_id(id, my), int(hs.m.nations[id].land), bool(hs.m.nations[id].alive)])
		m.net_client.on_message(Host._pack(Host.S_END, {"winner": NetRep.swap_id(killer, my), "ranks": ranks, "winner_team": 0, "me_team": 0}))
	send_end.call()
	await _frames(3)
	_ok(over.is_open and over._kind == "result", "the result replaces it at the end (%s)" % over._kind)
	_ok(not m.spectating and not m.client.spectate_pill.visible, "no pill over the result")
	_ok(not over._again.visible, "no PLAY AGAIN on the online result")
	var cards := _texts(over._stats)
	_ok(cards.has("1") and not cards.has("0.0%") and cards.size() >= 8, "result cards: %s" % [cards])
	_ok(not str(over._sub.text).contains("fallout included"), "copy: '%s'" % over._sub.text)
	print("NET_ELIM_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	m.queue_free()
	hs.m.queue_free()
	hb.m.queue_free()
	quit(fails)
