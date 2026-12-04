# Structure timers online (owner report 2026-12-02, "frozem", screenshot of a SAM and two silos with stuck bars): the
# structs list only travels when main._sv changes, so a viewer never saw a building's construction count down or finish
# (grey plate, bar frozen where the build packet left it) nor a silo's launch start its reload. The host now sends
# S_STIMERS each tick with the structures whose bt / hp / shots changed (net/rep.gd encode_struct_timers).
#   godot --headless --path . -s res://tests/test_net_struct_timers.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0
var _client = null
var _bytes := 0
var _pkts := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _view(ha, tile: int) -> Dictionary:
	var st = ha.m.struct_at.get(tile)
	return st if st is Dictionary else {}

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async()
	var host := Host.new(hs.m, func(_peer: int, pkt: PackedByteArray) -> void:
		if pkt.size() > 0 and pkt[0] == Host.S_STIMERS:
			_bytes += pkt.size(); _pkts += 1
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
	hs.step(20)
	m.nations[1].gold = 1.0e12
	# The free capital occupies the spawn, and the starting claim is too small for
	# a second structure. Give Alice room and aim at a valid tile outside that spacing.
	var radius: int = ceili(m.sim_rules.struct_min_dist) * 3
	m._claim_blob(1, ta, radius)
	var capital: Dictionary = m.sim_cap.caps[1]
	var width: int = m.W
	var center := Vector2i(int(capital.tile) % width, int(capital.tile) / width)
	var site := -1
	for y in range(maxi(0, center.y - radius), mini(m.H, center.y + radius + 1)):
		for x in range(maxi(0, center.x - radius), mini(width, center.x + radius + 1)):
			var candidate := y * width + x
			if m.owner_map[candidate] == 1 and Vector2i(x, y).distance_to(center) >= m.sim_rules.struct_min_dist and m.build_req(5, candidate) == "":
				site = candidate
				break
		if site >= 0:
			break
	_ok(site >= 0, "Alice has a valid silo site away from her capital")
	if site < 0:
		quit(fails)
		return
	ca.send_intent({"type": "build", "kind": "silo", "tile": site})
	var silo := {}
	for st in m.structs:
		if int(st.o) == 1 and int(st.k) == 5:
			silo = st
	_ok(not silo.is_empty(), "Alice built a silo")
	if silo.is_empty():
		quit(fails)
		return
	var tile := int(silo.tile)
	hs.step(1)
	var v := _view(ha, tile)
	_ok(not v.is_empty() and float(v.get("bt", 0.0)) > 0.0, "the viewer holds the silo under construction (bt %.1f)" % float(v.get("bt", 0.0)))
	var bt0 := float(v.get("bt", 0.0))
	hs.step(10)
	v = _view(ha, tile)
	_ok(absf(float(v.get("bt", 0.0)) - float(silo.bt)) < 0.001, "construction counts down on the viewer (%.1f, host %.1f)" % [float(v.get("bt", 0.0)), float(silo.bt)])
	_ok(float(v.get("bt", 0.0)) < bt0, "the viewer's bar moved (%.1f to %.1f)" % [bt0, float(v.get("bt", 0.0))])
	var n := 0
	while float(silo.get("bt", 0.0)) > 0.0 and n < 2000:
		hs.step(1); n += 1
	hs.step(1)
	v = _view(ha, tile)
	_ok(float(v.get("bt", 1.0)) <= 0.0, "the viewer sees the silo finished (bt %.2f)" % float(v.get("bt", 1.0)))
	# a launch: the silo's reload stamp reaches the viewer and its bar shows the reload, then fills
	var target := -1
	var best := -1.0
	for t in range(0, m.W * m.H, 97):
		if m.owner_map[t] == 0:
			var d := Vector2(t % m.W, t / m.W).distance_to(Vector2(ta % m.W, ta / m.W))
			if d > best:
				best = d; target = t
	ca.send_intent({"type": "nuke", "kind": "atom", "tile": target, "amount": 1, "icbm": false})
	hs.step(1)
	var hs_shots: Array = silo.get("shots", [])
	v = _view(ha, tile)
	var vs: Array = v.get("shots", [])
	_ok(hs_shots.size() == 1 and vs.size() == 1 and int(vs[0]) == int(hs_shots[0]), "the launch's reload stamp reached the viewer (%s, host %s)" % [str(vs), str(hs_shots)])
	hs.step(5)  # (the viewer's tick comes with S_STATE, every 5 ticks)
	var lay = load("res://client/map/structure_layer.gd").new(ha.m)
	var pr: float = lay.progress(_view(ha, tile), int(ha.m.sim_atk.tick))
	_ok(pr >= 0.0 and pr < 1.0, "the viewer's silo bar shows the reload (%.2f)" % pr)
	_ok(ha.m.sim_ars.ready_missiles(_view(ha, tile)) == 0, "the viewer knows the silo is empty")
	hs.step(95)
	_ok(ha.m.sim_ars.ready_missiles(_view(ha, tile)) == 1, "the viewer sees it reloaded after 9 s")
	pr = lay.progress(_view(ha, tile), int(ha.m.sim_atk.tick))
	_ok(pr < 0.0, "the bar is gone once loaded (%.2f)" % pr)
	print("  (S_STIMERS: %d packets, %d bytes over %d ticks)" % [_pkts, _bytes, m.sim_atk.tick])
	print("NET_STRUCT_TIMERS_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	for h in [hs, ha]:
		h.m.queue_free()
	quit(fails)
