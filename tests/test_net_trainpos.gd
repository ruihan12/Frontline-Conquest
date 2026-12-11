# Train positions for viewers that ask for them (C_JOIN "caps": ["trainpos"], net/mp_host.gd _send_trainpos): no client
# drew trains online before (main.trains holds sim records with structure references, which never travel), so a viewer
# may now opt in to S_LISTS {"trainpos": [{o, p}]}: the engine, 5 cars and the tail engine on the rails, map tiles.
# Railroads ("rails" cap, _send_rails): the corner tiles of each railroad, sent when the set changes.
# Checks: the C_JOIN caps are kept (unknown caps dropped), a train between two of the player's stations is sent with
# 7 points on the map near the rail, an opted-out peer gets nothing, and an empty list goes out once, then stays quiet.
#   godot --headless --path . -s res://tests/test_net_trainpos.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
var fails := 0
var got: Array = []  # [peer, packet]


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _near(m, x: int, y: int, o: int) -> int:
	for r in 12:
		for dy in range(-r, r + 1):
			for dx in range(-r, r + 1):
				var tx := x + dx; var ty := y + dy
				if tx < 0 or ty < 0 or tx >= m.W or ty >= m.H: continue
				var t: int = ty * m.W + tx
				if m.owner_map[t] == o and not m.struct_at.has(t): return t
	return -1


func _lists(pkt: PackedByteArray):
	if pkt.is_empty() or pkt[0] != Host.S_LISTS:
		return null
	return bytes_to_var(pkt.slice(1).decompress_dynamic(64 * 1024 * 1024, FileAccess.COMPRESSION_DEFLATE))


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	var st: int = hs.start(0, 0, Vector2(0.5, 0.38), 60, 5e8)
	var P: int = m.PLAYER
	var W: int = m.W
	var host := Host.new(m, func(peer: int, pkt: PackedByteArray) -> void: got.append([peer, pkt]))
	# C_JOIN caps: kept per peer, unknown names dropped
	host.on_message(7, Host._pack(Host.C_JOIN, {"name": "Web", "caps": ["trainpos", "bogus"], "build": "webnative"}))
	_ok(host.peer_caps.has(7) and host.peer_caps[7].has("trainpos") and not host.peer_caps[7].has("bogus"), "C_JOIN caps kept: %s" % str(host.peer_caps.get(7, {})))
	host.on_message(8, Host._pack(Host.C_JOIN, {"name": "Old", "build": "dev"}))
	_ok(not host.peer_caps.has(8), "a join without caps asks for nothing")
	# a factory and a city of the player, linked by rail, and one train between them
	var cx: int = st % W; var cy: int = st / W
	var fac_t := _near(m, cx, cy, P)
	var city_t := _near(m, cx - 30, cy, P)
	_ok(fac_t >= 0 and city_t >= 0, "room for a factory and a city")
	if fac_t < 0 or city_t < 0:
		quit(fails); return
	m._struct_add(2, fac_t, P)
	m._struct_add(0, city_t, P)
	for t in [fac_t, city_t]: m.struct_at[t].bt = 0.0
	m._rail_sv += 1
	m._rail_calc_left = 1000; m._rail_bfs_left = 1000
	var fac = m.struct_at[fac_t]
	m._rail_neighbors(fac)  # builds the link and its curve now
	var made := false
	for _i in 20:
		m.trains.clear(); fac.trucks = 0
		if m.spawn_train_from(fac): made = true; break
	_ok(made and m.trains.size() == 1, "a train runs from the factory (%d)" % m.trains.size())
	if not made:
		quit(fails); return
	m.trains[0].t = float(m.trains[0].dur) * 0.6
	host.peers[7] = {"nid": P}
	host.peers[8] = {"nid": P}
	got.clear()
	host._send_trainpos(7, P)
	var L = _lists(got[0][1]) if got.size() == 1 else null
	_ok(L is Dictionary and L.has("trainpos"), "the opted-in peer gets S_LISTS trainpos")
	if L is Dictionary and L.has("trainpos"):
		var arr: Array = L.trainpos
		_ok(arr.size() == 1 and int(arr[0].o) == 1, "one train, owner 1 in the receiver's space (%d)" % arr.size())
		if arr.size() == 1:
			var p: PackedFloat32Array = arr[0].p
			_ok(p.size() == 14, "engine, 5 cars and the tail engine: 7 points (%d floats)" % p.size())
			var a := Vector2(fac_t % W + 0.5, fac_t / W + 0.5)
			var b := Vector2(city_t % W + 0.5, city_t / W + 0.5)
			var lo := Vector2(minf(a.x, b.x), minf(a.y, b.y)) - Vector2(8, 8)
			var hi := Vector2(maxf(a.x, b.x), maxf(a.y, b.y)) + Vector2(8, 8)
			var inside := true
			for i in range(0, p.size(), 2):
				if p[i] < lo.x or p[i] > hi.x or p[i + 1] < lo.y or p[i + 1] > hi.y: inside = false
			_ok(inside, "every point lies between the two stations (engine %.1f, %.1f)" % [p[0], p[1]])
	# an opted-out peer is never sent the list by the tick path (the host only calls it for caps peers)
	_ok(not (host.peer_caps.has(8)), "the old client stays without trainpos")
	# empty: one packet with an empty list, then quiet
	m.trains.clear()
	got.clear()
	host._send_trainpos(7, P)
	host._send_trainpos(7, P)
	var L2 = _lists(got[0][1]) if got.size() >= 1 else null
	_ok(got.size() == 1 and L2 is Dictionary and (L2.trainpos as Array).is_empty(), "no trains: one empty list, then nothing (%d packets)" % got.size())
	# railroads ("rails" cap): the factory-city link as its corner tiles, once, then quiet while it is unchanged
	got.clear()
	host._send_rails(7, true)
	var R = _lists(got[0][1]) if got.size() == 1 else null
	_ok(R is Dictionary and R.has("rails") and (R.rails as Array).size() >= 1, "S_LISTS rails (%s railroads)" % (str((R.rails as Array).size()) if R is Dictionary and R.has("rails") else "none"))
	if R is Dictionary and R.has("rails"):
		var found := false
		for pts: PackedInt32Array in R.rails:
			var ends := [pts[0], pts[pts.size() - 1]]
			if pts.size() >= 2 and fac_t in ends and city_t in ends: found = true
		_ok(found, "the factory-city railroad runs from station to station")
	got.clear()
	host._send_rails(7, false)
	_ok(got.is_empty(), "unchanged railroads: nothing more (%d packets)" % got.size())
	host.leave(7)
	_ok(not host.peer_caps.has(7), "leaving drops the caps")
	print("NET_TRAINPOS_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	m.queue_free()
	quit(fails)
