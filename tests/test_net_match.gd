# Multiplayer match over an in-process pipe: a host main node with two remote viewers.
#   godot --headless --path . -s res://tests/test_net_match.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const NetRep = preload("res://net/rep.gd")
const BuildInfo = preload("res://net/build_info.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	OS.set_environment("NO_CAPITALS", "1")  # the 30 s grace rule is for matches without capitals; tests/test_net_capitals.gd covers the rest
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
	_ok(ha.m.nations.size() == hs.m.nations.size() and hb.m.nations.size() == hs.m.nations.size(), "nation counts match the host (%d)" % hs.m.nations.size())
	_ok(ha.m.nations[1].name == "Alice" and hb.m.nations[1].name == "Bob", "each viewer is nation 1 under its own name")
	var nb: int = host.peers[2].nid
	_ok(nb > 1 and hs.m.nations[nb].name == "Bob", "Bob has nation %d on the host" % nb)
	_ok(hb.m.nations[nb].name == "Alice" and ha.m.nations[nb].name == "Bob", "each viewer sees the other under the host id (swap 1 and own)")
	# spawn phase: both pick a spot
	_ok(hs.m.state == "pick", "host is in the spawn phase")
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	var tb: int = hs.m._find_spawn_tile(hs.m.W / 4, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": tb})
	_ok(hs.m.nations[1].land > 0 and hs.m.nations[nb].land > 0, "spawn intents took effect (%d, %d tiles)" % [hs.m.nations[1].land, hs.m.nations[nb].land])
	# illegal intents are ignored
	var before: int = hs.m.nations[1].land
	_ok(not host.apply_intent(1, {"type": "format_disk"}), "unknown intent type refused")
	_ok(not host.apply_intent(1, {"type": "attack", "tile": "x"}), "malformed intent refused")
	_ok(not host.apply_intent(1, {"type": "attack", "tile": 1}), "attack refused during the spawn phase")
	# start play
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(50)
	# Alice attacks from her blob
	var edge := -1
	var W: int = hs.m.W
	for i in range(ta, ta + 400):
		pass
	for r in range(1, 80):
		var t: int = ta + r
		if t < W * hs.m.H and hs.m.owner_map[t] == 0:
			edge = t
			break
	var a0: int = hs.m.nations[1].land
	var tr0: float = ha.m.nations[1].troops
	ca.send_intent({"type": "attack", "tile": edge, "ratio": 0.5})
	_ok(float(ha.m.nations[1].troops) < tr0 * 0.6, "prediction: troops drop at once (%d -> %d)" % [tr0, ha.m.nations[1].troops])
	var prov := 0
	for at in ha.m.attacks:
		if int(at.aid) < 0: prov += 1
	_ok(prov == 1, "prediction: a provisional attack row shows at once")
	hs.step(80)
	hs.m.count_mirv(1); hs.m.count_mirv(1)
	hs.step(10)
	_ok(ha.m.mirvs_launched == 2 and hb.m.mirvs_launched == 0, "each viewer is told its own MIRV count (%d, %d)" % [ha.m.mirvs_launched, hb.m.mirvs_launched])
	hs.m.nations[1]["mirvs"] = 0
	_ok(ca.meter.order_ms >= 0 and ca.meter.land_ms >= 0, "the delay readout measured that attack (order %d ms, land %d ms)" % [ca.meter.order_ms, ca.meter.land_ms])
	# fallout: the host's sim sets it, the viewer must see the same tiles (and a late joiner's snapshot carries them)
	# (a neutral tile with no owner within 12 tiles: a bot expanding onto it would clear it on both sides)
	var ft := -1
	var om0: PackedInt32Array = hs.m.owner_map
	var H0: int = hs.m.H
	for t in om0.size():
		if om0[t] != 0 or hs.m.fallout[t] != 0:
			continue
		var tx := t % W
		var ty := t / W
		var clear := true
		for yy in range(maxi(ty - 12, 0), mini(ty + 13, H0)):
			for xx in range(maxi(tx - 12, 0), mini(tx + 13, W)):
				if om0[yy * W + xx] > 0:
					clear = false
					break
			if not clear: break
		if clear:
			ft = t
			break
	hs.m.fallout[ft] = 1; hs.m.fallout_list[ft] = true; hs.m.net_fdirty.append(ft)
	hs.step(5)
	_ok(ha.m.fallout[ft] == 1 and ha.m.fallout_list.has(ft), "fallout set on the host shows on the viewer")
	hs.m.fallout[ft] = 0; hs.m.fallout_list.erase(ft); hs.m.net_fdirty.append(ft)
	hs.step(5)
	_ok(ha.m.fallout[ft] == 0 and not ha.m.fallout_list.has(ft), "fallout cleared on the host clears on the viewer")
	# a real nuke on Bob's land: both viewers get the host's fallout tiles, its count and the land it took
	var bx: int = tb % W
	var by: int = tb / W
	hs.m.sim_ars.nuke_blast(1, Vector2(bx + 0.5, by + 0.5), 8.0, SimRules.N_ATOM)
	hs.step(10)  # (S_STATE, which carries the count, goes every 5 ticks)
	var hf: Array = hs.m.fallout_list.keys()
	var same := hf.size() > 0
	for t in hf:
		if ha.m.fallout[int(t)] != 1 or hb.m.fallout[int(t)] != 1 or ha.m.owner_map[int(t)] > 0:
			same = false
	same = same and ha.m.fallout_list.size() == hf.size() and hb.m.fallout_list.size() == hf.size()
	_ok(same, "a nuke's fallout (%d tiles) shows on both viewers, unowned" % hf.size())
	_ok(ha.m.fallout_count == hs.m.fallout_count and hs.m.fallout_count == hf.size(), "viewers get the fallout count the win goal uses (%d / host %d)" % [ha.m.fallout_count, hs.m.fallout_count])
	prov = 0
	for at in ha.m.attacks:
		if int(at.aid) < 0: prov += 1
	_ok(prov == 0, "prediction: the provisional row is replaced by the server's")
	_ok(hs.m.nations[1].land > a0, "Alice's attack grew her territory (%d -> %d)" % [a0, hs.m.nations[1].land])
	var mine := 0
	for at in ha.m.attacks:
		if int(at.a) == 1: mine += 1
	_ok(absi(ha.m.attacks.size() - hs.m.attacks.size()) <= 40 and ha.m.attacks.size() > 0, "Alice's viewer lists the host's attacks (%d vs %d, %d hers)" % [ha.m.attacks.size(), hs.m.attacks.size(), mine])
	# both viewers hold the same world as the host, in their own id space
	var diff_a := 0
	var diff_b := 0
	for i in hs.m.owner_map.size():
		var o: int = hs.m.owner_map[i]
		var want_a: int = NetRep.swap_id(o, 1) if o > 0 else (o if o < 0 else 0)
		var want_b: int = NetRep.swap_id(o, nb) if o > 0 else (o if o < 0 else 0)
		var ga: int = ha.m.owner_map[i]; var gb: int = hb.m.owner_map[i]
		if (ga if ga > 0 else (ga if ga < 0 else 0)) != want_a: diff_a += 1
		if (gb if gb > 0 else (gb if gb < 0 else 0)) != want_b: diff_b += 1
	_ok(diff_a == 0, "Alice's view equals the host's world (%d differing tiles)" % diff_a)
	_ok(diff_b == 0, "Bob's view equals the host's world (%d differing tiles)" % diff_b)
	_ok(ha.m.nations[1].land == hs.m.nations[1].land, "Alice's land count matches")
	_ok(hb.m.nations[nb].land == hs.m.nations[1].land, "Bob sees Alice's land under host id %d" % nb)
	# diplomacy: Alice asks Bob for an alliance; Bob's viewer sees the request, then accepts
	ca.send_intent({"type": "ally_request", "target": nb})
	_ok(cb.last_event.get("type") == "alliance_request" and cb.last_event.get("actor") == nb and cb.last_event.get("target") == 1, "viewer event is sent in the recipient’s nation space")
	hs.step(12)
	_ok(hs.m.ally_requests.size() > 0, "host has Alice's alliance request")
	_ok(hb.m.ally_requests.has(nb * 1024 + 1), "Bob's viewer sees the request (from Alice = id %d in his space)" % nb)
	cb.send_intent({"type": "ally_reply", "target": nb, "accept": true})
	hs.step(12)
	_ok(hs.m.allied(1, nb), "alliance formed on the host")
	_ok(ha.m.allied(1, nb) and hb.m.allied(1, nb), "both viewers see the alliance")
	# build id: the client names its build in C_JOIN; the host only logs it (a mismatch never rejects)
	var sent_join := []
	var probe := Client.new(hb.m, func(pkt: PackedByteArray) -> void: sent_join.append(pkt))
	probe.join("Probe")
	var jd = bytes_to_var(sent_join[0].slice(1)) if sent_join.size() == 1 else {}
	_ok(jd is Dictionary and str(jd.get("build", "")) == BuildInfo.ID, "C_JOIN carries the build id (%s)" % BuildInfo.ID)
	_ok(BuildInfo.clean("a1.b-c_d e/f\n") == "a1.b-c_def" and BuildInfo.clean("x".repeat(40)).length() == 24, "build id is cleaned to letters, digits and .-_ (24 max)")
	# entity lists: a tick where every named list is empty (and was empty in the viewer's last packet) sends nothing
	var cnt := {"lists": 0, "p2": 0}
	var inner: Callable = host.send
	host.send = func(peer: int, pkt: PackedByteArray) -> void:
		if pkt[0] == Host.S_LISTS: cnt.lists += 1
		if peer == 2: cnt.p2 += 1
		inner.call(peer, pkt)
	var plane := {"o": 1, "t": 0.5, "uid": 77}
	host.on_tick()
	while host._ntick % 5 != 0:
		host.on_tick()
	hs.m.planes.append(plane)
	cnt.lists = 0
	host.on_tick()  # tick 1 of 5: no attacks list, structs unchanged
	_ok(cnt.lists == 2 and ha.m.planes.size() == 1 and hb.m.planes.size() == 1, "a new entity is sent to both viewers (%d LISTS packets)" % cnt.lists)
	hs.m.planes.clear()
	cnt.lists = 0
	host.on_tick()
	_ok(cnt.lists == 2 and ha.m.planes.is_empty() and hb.m.planes.is_empty(), "the list going empty is sent once, so the viewers clear it (%d packets)" % cnt.lists)
	cnt.lists = 0
	host.on_tick()
	host.on_tick()
	_ok(cnt.lists == 0, "ticks where every named list stays empty send no LISTS packet (%d)" % cnt.lists)
	hs.m.planes.append(plane)
	host.on_tick()  # tick 5: the attacks list rides along
	_ok(ha.m.planes.size() == 1 and hb.m.planes.size() == 1 and ha.m.attacks.size() == hs.m.attacks.size(), "a list that is no longer empty reaches the viewers again")
	hs.m.planes.clear()
	host.on_tick()
	# a peer whose socket is closed gets nothing built
	host.peer_open = func(p: int) -> bool: return p != 2
	cnt.p2 = 0
	var skips0: int = host.skipped_closed
	host.on_tick()
	_ok(host.skipped_closed == skips0 + 1 and cnt.p2 == 0, "a peer with a closed socket is skipped (nothing built or sent)")
	host.peer_open = Callable()
	# rate limit: a flood is dropped
	var applied := 0
	for _k in 200:
		var pkt := Host._pack(Host.C_INTENT, {"type": "reinforce"})
		var tick0: int = hs.m.ticks_done
		host.on_message(1, pkt)
	_ok(float(host.peers[1].tokens) < 1.0, "intent flood drains the rate-limit bucket")
	var prior_token := cb.resume_token
	host.transport_lost(2)
	_ok(host.peers.has(2) and not hs.m.nations[nb].get("left", false), "disconnect holds the nation without flagging early leave")
	hs.m._set_owner(edge, nb)
	clients[3] = cb
	cb.send = func(pkt: PackedByteArray) -> void: host.on_message(3, pkt)
	hb.m.fallout[ft] = 1; hb.m.fallout_list[ft] = true  # stale on Bob's viewer: the host cleared it while he was away
	cb.resume()
	_ok(not host.peers.has(2) and host.peers.has(3) and host.peers[3].nid == nb, "resume keeps the nation across peer ids")
	_ok(host.peers[3].get("lists_empty", {}).is_empty(), "resume starts the quiet-list tracking over (a fresh snapshot is the new baseline)")
	_ok(hb.m.owner_map[edge] == 1, "resume replaces stale tile state with a fresh snapshot")
	var kept := true
	for t in hs.m.fallout_list.keys():
		if hb.m.fallout[int(t)] != 1: kept = false
	_ok(hb.m.fallout[ft] == 0 and not hb.m.fallout_list.has(ft) and kept and hb.m.fallout_list.size() == hs.m.fallout_list.size(), "resume drops stale fallout and keeps the host's (%d tiles)" % hb.m.fallout_list.size())
	_ok(cb.resume_token != prior_token and not host._resume(4, prior_token), "used token cannot be replayed")
	# placements: Bob eliminated first, Alice survives -> Alice 1st
	hs.m.nations[nb].alive = false
	hs.m.nations[nb].land = 0
	host.died_tick[nb] = 100
	var pl: Array = host.placements(0)
	_ok(pl.size() == 2 and pl[0].nid == 1 and pl[0].placement == 1 and pl[1].nid == nb and pl[1].placement == 2, "placements: survivor first, eliminated last")
	host.left_early[nb] = true
	_ok(host.placements(0)[1].left_early, "early leave is flagged")
	host.left_early.erase(nb)
	host.transport_lost(3, 100)
	host.expire_disconnected(99 + Host.RESUME_GRACE_MS)
	_ok(host.peers.has(3), "seat stays reserved until the grace deadline")
	host.expire_disconnected(100 + Host.RESUME_GRACE_MS)
	_ok(not host.peers.has(3) and host.left_early.has(nb), "expired reconnect counts as an early leave")
	print("NET_MATCH_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	for h in [hs, ha, hb]:
		h.m.queue_free()
	quit(fails)
