# Online alliance renewal (owner 2026-12-02, "where's the popup": an online viewer got "wants to renew your alliance"
# in the feed and no Renew / Ignore card). Upstream UIAdvisor.check_renewals raises the card on each client; Sim.ally_extend
# leaves a person's answer to that person (SimAI answers only o_ai nations).
#   godot --headless --path . -s res://tests/test_net_renew.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const Rep = preload("res://net/rep.gd")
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
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = ca
	clients[2] = cb
	ca.join("Alice")
	cb.join("Bob")
	_ok(ca.started and cb.started, "both viewers started")
	var na: int = host.peers[1].nid
	var nb: int = host.peers[2].nid
	ca.send_intent({"type": "spawn", "tile": hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)})
	cb.send_intent({"type": "spawn", "tile": hs.m._find_spawn_tile(hs.m.W / 4, hs.m.H / 2)})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(10)
	var g = hs.m
	g.form_alliance(na, nb)
	var key: int = g._akey(na, nb)
	g.allies[key] = g.sim_atk.tick + 200  # inside the last ALLIANCE_EXTEND_WINDOW_TICKS
	hs.step(6)
	var a_bob := Rep.swap_id(nb, na)  # Bob in Alice's view
	var b_alice := Rep.swap_id(na, nb)
	_ok(ha.m.state == "play" and hb.m.state == "play", "viewers are in play")
	_ok(ha.m.allied(ha.m.PLAYER, a_bob) and hb.m.allied(hb.m.PLAYER, b_alice), "both viewers see the alliance")
	_ok(ha.m.client != null and hb.m.client != null, "viewers have the remade client")
	ha.m._tick_alliances(); hb.m._tick_alliances()
	_ok(ha.m.client.feed.has_renewal_card(a_bob), "Alice's viewer raises the renewal card")
	_ok(hb.m.client.feed.has_renewal_card(b_alice), "Bob's viewer raises the renewal card")
	# Alice renews: Bob's viewer learns she asked; nobody answers for Bob
	ca.send_intent({"type": "ally_extend", "target": a_bob})
	_ok(g.asked_to_extend(na, nb), "the host records Alice's ask")
	_ok(g.ally_extensions.is_empty(), "no AI answer is queued for Bob (a person)")
	hs.step(60)
	_ok(int(g.allies.get(key, -1)) > 0 and g.asked_to_extend(na, nb) and not g.asked_to_extend(nb, na), "Bob's side is still unanswered 6 s later")
	_ok(hb.m.asked_to_extend(b_alice, hb.m.PLAYER), "Bob's viewer knows Alice asked (ally_ext replicated)")
	_ok(not hb.m.asked_to_extend(hb.m.PLAYER, b_alice), "Bob's viewer: Bob has not asked")
	_ok(ha.m.asked_to_extend(ha.m.PLAYER, a_bob), "Alice's viewer: Alice asked")
	ha.m._tick_alliances(); hb.m._tick_alliances()
	_ok(not ha.m.client.feed.has_renewal_card(a_bob), "Alice's card closes once she asked")
	_ok(hb.m.client.feed.has_renewal_card(b_alice), "Bob's card stays up")
	var info = hb.m.client.ctx.state.alliance_info(hb.m.PLAYER, b_alice)
	_ok(info != null and bool(info.other_asked) and bool(info.can_extend), "Bob's radial: Renew available, other asked")
	# Bob renews from his card
	var before: int = int(g.allies[key])
	cb.send_intent({"type": "ally_extend", "target": b_alice})
	_ok(int(g.allies.get(key, -1)) > before and not g.asked_to_extend(na, nb), "renewed once both asked")
	hs.step(6)
	ha.m._tick_alliances(); hb.m._tick_alliances()
	_ok(not hb.m.client.feed.has_renewal_card(b_alice), "Bob's card closes after the renewal")
	_ok(not ha.m.in_extension_window(ha.m.PLAYER, a_bob), "viewers see the new expiry")
	# a renewal ask from a person to an AI ally still gets the AI's answer
	var ai := -1
	for id in range(2, g.nations.size()):
		if id != na and id != nb and g.nations[id].alive and g.ai_answers(id):
			ai = id
			break
	if ai > 0:
		g.form_alliance(na, ai)
		g.allies[g._akey(na, ai)] = g.sim_atk.tick + 200
		ca.send_intent({"type": "ally_extend", "target": Rep.swap_id(ai, na)})
		_ok(g.ally_extensions.size() == 1, "an AI ally gets its answer queued")
	print("NET_RENEW_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	hs.m.queue_free(); ha.m.queue_free(); hb.m.queue_free()
	quit(fails)
