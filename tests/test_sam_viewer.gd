# SAM shots online (owner report 2026-12-02, "ally SAMs don't have animations"): upstream sends Ev.SAM_LAUNCH and the
# intercept's BOOM (radius 0) to every client, so everyone sees a SAM's missile fly and burst. The host sent the
# shot to nobody (no list for sim_ars.sam_shots) and the burst only to the SAM's and the nuke's owners (the "sam"
# event), so an ally of the SAM's owner saw nothing. Now NetRep sends "samshots" to every viewer: each draws the
# SAM missile from the SAM to the intercept point and plays the burst once when the shot hits.
# Three people over in-process pipes: A nukes B's land next to B's SAM; C is B's ally and only watches.
#   godot --headless --path . -s res://tests/test_sam_viewer.gd
#   NO_LUAU_SIM=1 godot --headless --path . -s res://tests/test_sam_viewer.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const NetRep = preload("res://net/rep.gd")

var fails := 0
var ul: UnitLayer


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _spawn_near(m, x0: int, y0: int) -> int:
	for r in range(0, 600, 2):
		for k in 80:
			var x := clampi(x0 + m.rng.randi_range(-r, r), 1, m.W - 2)
			var y := clampi(y0 + m.rng.randi_range(-r, r), 1, m.H - 2)
			var t: int = y * m.W + x
			if m.owner_map[t] == m.NEUTRAL:
				return t
	return -1


func _own_tile(m, o: int, near: int) -> int:
	var best := -1
	var bd := 1e18
	var p := Vector2(near % m.W, near / m.W)
	for i in m.owner_map.size():
		if m.owner_map[i] != o or m.struct_at.has(i):
			continue
		var d := p.distance_squared_to(Vector2(i % m.W, i / m.W))
		if d < bd:
			bd = d
			best = i
	return best


func _swap(id: int, my: int) -> int:
	if my <= 1 or id <= 0: return id
	if id == 1: return my
	if id == my: return 1
	return id


func _draw_once(m) -> bool:
	var done := [false]
	var node := Node2D.new()
	node.draw.connect(func() -> void:
		ul.g = m
		ul.draw(node)
		done[0] = true)
	root.add_child(node)
	node.queue_redraw()
	for _i in 3:
		await process_frame
	node.queue_free()
	return done[0]


func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var vs := []
	for i in 3: vs.append(load("res://sim/headless_sim.gd").new(self))
	await hs.ready_async()
	for v in vs: await v.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.max_humans = 3
	host.start_match(0, 0, 8, 1)
	var cl := []
	for i in 3:
		var c := Client.new(vs[i].m, func(pkt: PackedByteArray) -> void: host.on_message(i + 1, pkt))
		clients[i + 1] = c
		cl.append(c)
	for i in 3: cl[i].join("P%d" % i)
	var m = hs.m
	var a: int = host.peers[1].nid
	var b: int = host.peers[2].nid
	var c: int = host.peers[3].nid
	var ta := _spawn_near(m, int(m.W * 0.5), int(m.H * 0.3))
	cl[0].send_intent({"type": "spawn", "tile": ta})
	cl[1].send_intent({"type": "spawn", "tile": _spawn_near(m, ta % m.W + 45, ta / m.W)})
	cl[2].send_intent({"type": "spawn", "tile": _spawn_near(m, ta % m.W + 75, ta / m.W)})
	m.state = "play"; m.deploy_t = 0.0; m.peace = 0.0
	m.begin_shields()
	hs.step(40)
	# C asks B for an alliance, B says yes (each answers their own request)
	cl[2].send_intent({"type": "ally_request", "target": _swap(b, c)})
	hs.step(2)
	cl[1].send_intent({"type": "ally_reply", "target": _swap(c, b), "accept": true})
	hs.step(2)
	_ok(m.allied(b, c) and not m.allied(a, b), "B and C are allies, A is not friendly to B")
	# A's silo, B's SAM, A's atom bomb on B's land next to the SAM
	var silo_t := _own_tile(m, a, ta)
	m._struct_add(5, silo_t, a); m.struct_at[silo_t].bt = 0.0
	var sam_t := _own_tile(m, b, ta)
	m._struct_add(4, sam_t, b); m.struct_at[sam_t].bt = 0.0
	hs.step(40)
	m.nations[a].gold = 1e9
	var tgt := _own_tile(m, b, sam_t)
	var fired0: int = int(m.sim_ars.stats.sam_fired)
	var hits0: int = int(m.sim_ars.stats.sam_hits)
	var bursts0: int = NetRep.sam_bursts
	_ok(m.launch_nuke(a, 7, tgt), "A launches an atom bomb at B")
	var seen := [{}, {}, {}]  # per viewer: shots seen, by fire tick
	var host_to := Vector2.INF
	var cv = vs[2].m
	var drawn := -1
	for s in 400:
		hs.step(1)
		for sh in m.sim_ars.sam_shots:
			if sh.has("_to"): host_to = sh._to
		for i in 3:
			for r in vs[i].m.samshots:
				seen[i][int(r.t0)] = r
		if drawn < 0 and not cv.samshots.is_empty():
			var r0: Dictionary = cv.samshots[0]
			var mid: Vector2 = (r0.from as Vector2).lerp(r0.to, 0.5)
			cv.cam.position = mid * cv.TS
			cv.cam.zoom = Vector2(2, 2)
			cv.cam.force_update_scroll()
			ul = UnitLayer.new(cv)
			_ok(await _draw_once(cv), "C's unit layer draws")
			drawn = ul.sams_drawn
		if m.missiles.is_empty() and m.sim_ars.sam_shots.is_empty():
			break
	var fired: int = int(m.sim_ars.stats.sam_fired) - fired0
	var hits: int = int(m.sim_ars.stats.sam_hits) - hits0
	_ok(fired >= 1 and hits >= 1, "B's SAM fires at the bomb and shoots it down (fired %d, hits %d)" % [fired, hits])
	var names := ["A (the bomb's owner)", "B (the SAM's owner)", "C (B's ally, only watching)"]
	for i in 3:
		var my: int = [a, b, c][i]
		var got: Array = seen[i].values()
		_ok(got.size() == fired, "%s gets every SAM shot (%d of %d)" % [names[i], got.size(), fired])
		if got.is_empty():
			continue
		var r: Dictionary = got[0]
		_ok(int(r.o) == _swap(b, my), "%s: the shot is B's (%d)" % [names[i], int(r.o)])
		_ok((r.from as Vector2).distance_to(Vector2(sam_t % m.W, sam_t / m.W)) < 1.5, "%s: it starts at the SAM" % names[i])
		_ok(host_to != Vector2.INF and (r.to as Vector2).distance_to(host_to) < 0.01, "%s: it ends where the host meets the bomb" % names[i])
		_ok(r.has("t"), "%s: it carries its ticks flown" % names[i])
	_ok(drawn >= 1, "C sees the SAM missile fly (%d drawn)" % drawn)
	_ok(NetRep.sam_bursts - bursts0 == 3 * hits, "every viewer plays the intercept burst once per hit (%d bursts, %d hits)" % [NetRep.sam_bursts - bursts0, hits])
	for i in 3:
		_ok(vs[i].m.samshots.is_empty(), "%s: no SAM shot left once it is over" % names[i])
	print("SAM_VIEWER_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	for h in [hs] + vs:
		h.m.queue_free()
	quit(fails)
