# Transports at sea online (owner report 2026-12-02, "there is now a hidden transport cap"): upstream SimNaval gives
# every person (kind human, not a bot player) MAX_BOATS_PLAYER (10) transports at sea, the AI MAX_BOATS_PER_OWNER (3).
# The host gave 10 only to PLAYER (the first seat); everyone who joined after got the AI's 3, refused on the host
# while their UI still offered a boat. Both people must reach 10 and be refused at the 11th.
#   godot --headless --path . -s res://tests/test_net_boat_cap.gd
extends SceneTree

var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")

func _coast_spawn(m, fx: float, fy: float) -> int:
	var W: int = m.W
	var H: int = m.H
	for r in range(0, 400, 2):
		for k in 60:
			var x := clampi(int(W * fx) + m.rng.randi_range(-r, r), 1, W - 2)
			var y := clampi(int(H * fy) + m.rng.randi_range(-r, r), 1, H - 2)
			var t := y * W + x
			if m.owner_map[t] == m.NEUTRAL and m._coastal(t):
				return t
	return -1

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
	var m = hs.m
	var nb: int = host.peers[2].nid
	var ta := _coast_spawn(m, 0.5, 0.3)
	var tb := _coast_spawn(m, 0.25, 0.35)
	ca.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": tb})
	m.state = "play"; m.deploy_t = 0.0; m.peace = 0.0
	m.begin_shields()
	hs.step(20)
	_ok(nb > 1 and nb != int(m.PLAYER), "Bob is not the first seat (nation %d)" % nb)
	var W: int = m.W
	var H: int = m.H
	for who in [[ca, 1], [cb, nb]]:
		var c = who[0]
		var id: int = who[1]
		var peak := 0
		for round in 14:
			m.nations[id].troops = 2000000.0
			var tile := -1
			for k in 20000:
				var i: int = m.rng.randi() % (W * H)
				var o: int = m.owner_map[i]
				if o > 0 and o != id and o != 1 and o != nb and m._coastal(i) and not m._shares_land_border(id, o):
					tile = i; break
			c.send_intent({"type": "boat", "tile": tile, "ratio": 0.05})
			hs.step(12)
			peak = maxi(peak, m.sim_naval.boats_of(id))
		_ok(m.sim_naval.max_boats(id) == SimRules.MAX_BOATS_PLAYER, "nation %d may have %d transports at sea" % [id, m.sim_naval.max_boats(id)])
		_ok(peak == SimRules.MAX_BOATS_PLAYER, "nation %d had %d transports at sea at once (cap %d)" % [id, peak, SimRules.MAX_BOATS_PLAYER])
	# the AI keeps its own limit; a bot player too (upstream: o_bot holds itself to the AI's limit)
	var ai := -1
	for id in range(2, m.nations.size()):
		if id != nb and not bool(m.nations[id].get("human", false)):
			ai = id
			break
	_ok(ai > 0 and m.sim_naval.max_boats(ai) == SimRules.MAX_BOATS_PER_OWNER, "an AI nation keeps %d (%d)" % [SimRules.MAX_BOATS_PER_OWNER, m.sim_naval.max_boats(ai)])
	m.nations[ai]["bot"] = true
	m.nations[ai]["human"] = true
	_ok(m.sim_naval.max_boats(ai) == SimRules.MAX_BOATS_PER_OWNER, "a bot player keeps the AI's limit")
	print("NET_BOAT_CAP_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	for h in [hs, ha, hb]:
		h.m.queue_free()
	quit(fails)
