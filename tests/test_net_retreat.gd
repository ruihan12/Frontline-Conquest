# Retreat from the attacks panel (owner report 2026-12-02, "retreat button doesn't work", an outgoing row against a
# Guest online): the panel's Retreat sent {type: retreat, attack: <row>} with no attack_id, so a server refused it
# (net/mp_host.gd checks attack_id against the sender's own attacks) and nothing happened. Upstream UIRoot sends the
# panel's Retreat through UIInteract.retreat ({type: retreat, attack_id}), as Backspace and the radial menu do.
# Online: a viewer's retreat by id freezes the host's attack and brings the troops home RETREAT_DELAY_TICKS later
# (upstream SimAttacks.retreat; neutral land: all of them); another nation's attack id and the old row form do nothing.
# Solo: the panel's signal sends attack_id and the attack retreats.
#   godot --headless --path . -s res://tests/test_net_retreat.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0
var _client = null

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _row(m, a: int):
	for at in m.attacks:
		if int(at.a) == a and int(at.get("aid", 0)) > 0:
			return at
	return null

func _init() -> void:
	await _online()
	await _solo()
	print("NET_RETREAT_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(fails)

func _online() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async()
	var host := Host.new(hs.m, func(_peer: int, pkt: PackedByteArray) -> void:
		if _client != null: _client.on_message(pkt))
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
	hs.step(30)
	var edge := -1
	for r in range(10, 300):
		if ta + r < m.owner_map.size() and m.owner_map[ta + r] == 0:
			edge = ta + r
			break
	_ok(edge >= 0, "unclaimed land near Alice")
	m.nations[1].troops = 20000.0
	ca.send_intent({"type": "attack", "tile": edge, "ratio": 0.5})
	hs.step(2)
	var srv = _row(m, 1)
	var vw = _row(ha.m, ha.m.PLAYER)
	_ok(srv != null and vw != null, "Alice's expansion runs on the server and shows on her screen")
	if srv == null or vw == null:
		return
	_ok(int(vw.aid) == int(srv.aid), "the viewer's row carries the server's attack id (%d)" % int(srv.aid))
	# the old panel order: the whole row, no attack_id -> refused, the attack keeps going
	ca.send_intent({"type": "retreat", "attack": {"aid": int(vw.aid), "attacker": ha.m.PLAYER, "target": 0}})
	_ok(int(srv.get("retreat_at", 0)) == 0, "a retreat without attack_id changes nothing (the old panel order)")
	# someone else's attack: refused
	var other = null
	for at in m.attacks:
		if int(at.a) != 1 and int(at.get("aid", 0)) > 0:
			other = at; break
	if other != null:
		ca.send_intent({"type": "retreat", "attack_id": int(other.aid)})
		_ok(int(other.get("retreat_at", 0)) == 0, "Alice can't recall nation %d's attack" % int(other.a))
	else:
		print("  (no other nation attacking yet: spoof check skipped)")
	# the panel's order now: attack_id
	var sent: float = float(srv.troops)
	ca.send_intent({"type": "retreat", "attack_id": int(vw.aid)})
	_ok(int(srv.get("retreat_at", 0)) > 0, "a retreat by attack_id is taken by the server")
	hs.step(1)
	vw = _row(ha.m, ha.m.PLAYER)
	_ok(vw != null and int(vw.get("retreat_at", 0)) > 0, "the viewer's row shows it retreating")
	var aid := int(srv.aid)
	var home0: float = float(m.nations[1].troops)
	var away: float = float(srv.troops)
	hs.step(SimRules.RETREAT_DELAY_TICKS + 2)
	var gone := true
	for at in m.attacks:
		if int(at.get("aid", 0)) == aid: gone = false
	_ok(gone, "the attack ends RETREAT_DELAY_TICKS after the order")
	var back: float = float(m.nations[1].troops) - home0
	_ok(back >= away - 1.0, "its troops come home (%.0f of %.0f left in the field, %.0f sent)" % [back, away, sent])
	var still := false
	for at in ha.m.attacks:
		if int(at.get("aid", 0)) == aid: still = true
	_ok(not still, "the row is gone on the viewer too")
	_client = null
	for h in [hs, ha]:
		h.m.queue_free()
	await process_frame

func _solo() -> void:
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	await process_frame
	await process_frame
	m.map_tab = 0; m.map_i = 0
	m.gen_map()
	m.rng.seed = 20261202; seed(20261202)
	m._start_game()
	for _f in 3: await process_frame
	var c = m.client
	var it = c.interact
	it.enabled = true
	var st: int = m._find_spawn_tile(int(m.W * 0.47), int(m.H * 0.40))
	it._last_click_tile = -1
	it.on_click(st)
	m.deploy_t = 0.0; m.state = "play"; m.peace = 0.0
	m._claim_blob(m.PLAYER, st, 60)
	m.nations[m.PLAYER].troops = 50000.0
	for _f in 3: await process_frame
	it.enabled = true
	var neutral := -1
	for t in m.owner_map.size():
		if m.owner_map[t] != m.PLAYER:
			continue
		for d in [1, -1, m.W, -m.W]:
			var q: int = t + d
			if q >= 0 and q < m.owner_map.size() and m.owner_map[q] == m.NEUTRAL:
				neutral = q
		if neutral >= 0:
			break
	_ok(neutral >= 0, "solo: neutral land next to the player")
	it._last_click_tile = -1
	it.on_click(neutral)
	var a = _row(m, m.PLAYER)
	_ok(a != null, "solo: the click starts an expansion")
	if a == null:
		return
	c.attacks.retreat_requested.emit(int(a.aid))  # the panel row's Retreat button
	var last: Dictionary = c.ctx.sent_log[-1].intent if c.ctx.sent_log.size() > 0 else {}
	_ok(String(last.get("type", "")) == "retreat" and int(last.get("attack_id", -1)) == int(a.aid) and not last.has("attack"),
		"solo: the panel sends {type: retreat, attack_id} (%s)" % str(last.keys()))
	_ok(int(a.get("retreat_at", 0)) > 0, "solo: the expansion retreats")
	m.queue_free()
	await process_frame
