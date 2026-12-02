# Boats to an island of a land neighbour (owner custom 2026-11-29, port of upstream's newer Roblox fix after c422466:
# "Boats can now go to countries you border by land but only want the island"). A nation we border by land also
# holds a small island: hovering the island offers a boat invasion (it went to a land attack along the frontier
# before), the radial menu still offers the land attack, and hovering the nation's land next to ours stays a land
# attack. An island where they hold more than 3000 tiles gets the boat too (2026-12-02: it went to a land attack).
#   godot --headless --path . -s res://tests/test_boat_island.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	await process_frame
	await process_frame
	m.map_tab = 0; m.map_i = 0
	m.rng.seed = 20261129; seed(20261129)
	m._start_game()
	for _f in 3: await process_frame
	var W: int = m.W
	var H: int = m.H
	var N: int = W * H
	var om: PackedInt32Array = m.owner_map
	# a coastal start in Europe / Africa, so a boat is on offer
	var spawn := -1
	for r in range(0, 300, 2):
		for k in 60:
			var x := clampi(int(W * 0.50) + m.rng.randi_range(-r, r), 1, W - 2)
			var y := clampi(int(H * 0.30) + m.rng.randi_range(-r, r), 1, H - 2)
			var t := y * W + x
			if om[t] == m.NEUTRAL and m._coastal(t):
				spawn = t; break
		if spawn >= 0: break
	_check(spawn >= 0, "found a coastal spawn tile")
	m._place_start(spawn)
	m.deploy_t = 0.0
	for _i in 30:
		await process_frame
		if m.state == "play": break
	var c = m.client
	_check(m.state == "play" and c.ctx.state.phase == Defs.PHASE_PLAYING, "match starts after the spawn timer")
	m.set_speed(0)
	m.nations[m.PLAYER].troops = maxf(m.nations[m.PLAYER].troops, 20000.0)
	await process_frame
	om = m.owner_map
	var me: int = m.PLAYER
	# the neighbour: some other living nation
	var nb := -1
	for id in range(1, m.nations.size()):
		if id != me and m.nations[id].alive and int(m.nations[id].land) > 0 and not m.allied(me, id):
			nb = id; break
	_check(nb > 0, "picked a nation to be our neighbour (%d)" % nb)
	# give it a strip of the unclaimed land next to ours: a land border
	var strip: Array[int] = []
	for t in m.border[me].keys():
		for d in [1, -1, W, -W]:
			var j: int = int(t) + d
			if j >= 0 and j < N and om[j] == 0 and strip.size() < 12 and not strip.has(j):
				strip.append(j)
	for t in strip: m._set_owner(t, nb)
	# and a small unclaimed island far from us, on a sea our coast touches
	var px: int = spawn % W
	var isl: Array[int] = []
	var seen := {}
	var rules = c.ctx.rules
	for t in range(0, N, 7):
		if om[t] != 0 or seen.has(t) or absi(t % W - px) < 150: continue
		var comp: Array[int] = [t]
		var inc := {t: true}
		seen[t] = true
		var ci := 0
		var clean := true
		while ci < comp.size() and comp.size() <= 400:
			var u: int = comp[ci]; ci += 1
			var ux := u % W
			for d in [1, -1, W, -W]:
				if (d == 1 and ux == W - 1) or (d == -1 and ux == 0): continue
				var j: int = u + d
				if j < 0 or j >= N or inc.has(j): continue
				if om[j] < 0: continue
				inc[j] = true
				seen[j] = true
				if om[j] != 0: clean = false
				comp.append(j)
		if clean and ci == comp.size() and comp.size() >= 6 and comp.size() <= 400 and rules.boat_landing(comp[0]) >= 0:
			isl = comp; break
	_check(not isl.is_empty(), "found a small island our coast can reach by sea (%d tiles)" % isl.size())
	for t in isl: m._set_owner(t, nb)
	c.ctx.state._bord_tick = 1 << 30  # (drop the per-10-ticks border cache; the sim is paused)
	var bd: RWBorders = c.ctx.borders
	_check(bd.borders_owner(nb), "we border the neighbour by land")
	if not isl.is_empty():
		var pk: int = isl[0]
		for t in isl:
			if c.ctx.state.map.is_coastal(t):
				pk = t; break
		_check(bd.region_touches_me(pk) == 0, "its island doesn't touch us")
		rules.invalidate()
		var a: Dictionary = rules.primary(pk)
		_check(str(a.type) == "boat" and a.ok and str(a.verb) == "Boat invasion", "hovering the island: boat invasion (type=%s ok=%s verb='%s' reason='%s')" % [a.type, a.ok, a.verb, a.reason])
		var it: Dictionary = rules.primary_intent(pk, a)
		_check(str(it.get("type", "")) == "boat" and int(it.get("tile", -1)) >= 0 and om[int(it.get("tile", -1))] == nb, "  ... and the order is a boat to the island (%s)" % str(it))
		var items: Array = rules.radial_items(pk)
		var atk := {}
		var boat := {}
		for x in items:
			if str(x.id) == "attack": atk = x
			if str(x.id) == "boat": boat = x
		_check(not atk.is_empty() and atk.ok, "the radial menu still offers the land attack (%s)" % str(atk))
		_check(not boat.is_empty() and boat.ok, "and the boat (%s)" % str(boat))
		var boats0: int = int(m.sim_naval.boats_of(me))
		var sent: bool = m.launch_boat(me, int(it.tile), 0.2)
		_check(sent and int(m.sim_naval.boats_of(me)) == boats0 + 1, "the sim launches the boat at a country we border (sent=%s, %d to %d at sea)" % [sent, boats0, int(m.sim_naval.boats_of(me))])
	# owner 2026-12-02 ("sometimes ... works sometime it doesn't"): an island where they hold more than 3000 tiles
	# (region_touches_me's cap) got the land attack. Hand them a big landmass far from us and hover its coast.
	var big: Array[int] = []
	var seen2 := {}
	for t in range(0, N, 13):
		if om[t] < 0 or om[t] == me or om[t] == nb or seen2.has(t) or absi(t % W - px) < 150: continue
		var comp2: Array[int] = [t]
		var inc2 := {t: true}
		seen2[t] = true
		var ci2 := 0
		var mine2 := false
		while ci2 < comp2.size() and comp2.size() <= 40000:
			var u2: int = comp2[ci2]; ci2 += 1
			var ux2 := u2 % W
			for d in [1, -1, W, -W]:
				if (d == 1 and ux2 == W - 1) or (d == -1 and ux2 == 0): continue
				var j2: int = u2 + d
				if j2 < 0 or j2 >= N or inc2.has(j2) or om[j2] < 0: continue
				inc2[j2] = true
				seen2[j2] = true
				if om[j2] == me or om[j2] == nb: mine2 = true
				comp2.append(j2)
		if not mine2 and ci2 == comp2.size() and comp2.size() >= 3500 and comp2.size() <= 40000:
			var cst := -1
			for u3 in comp2:
				if c.ctx.state.map.is_coastal(u3) and bd.can_reach_by_sea(u3):
					cst = u3; break
			if cst >= 0:
				big = comp2; break
	_check(not big.is_empty(), "found a landmass of 3500+ tiles our coast can reach by sea (%d tiles)" % big.size())
	if not big.is_empty():
		for t in big: m._set_owner(t, nb)
		c.ctx.state._bord_tick = 1 << 30
		bd._rt_key = ""
		om = m.owner_map
		var pk2: int = big[0]
		for t in big:
			if c.ctx.state.map.is_coastal(t) and bd.can_reach_by_sea(t):
				pk2 = t; break
		_check(bd.borders_owner(nb), "we still border the neighbour by land")
		_check(bd.region_touches_me(pk2) == -1, "the 3000-tile region check gives up on it (%d)" % bd.region_touches_me(pk2))
		_check(bd.nation_region_touches_me(pk2) == 0, "the island check without that cap: doesn't touch us")
		rules.invalidate()
		var a2: Dictionary = rules.primary(pk2)
		_check(str(a2.type) == "boat" and a2.ok, "hovering the big island: boat invasion (type=%s ok=%s reason='%s')" % [a2.type, a2.ok, a2.reason])
		var far := big[big.size() / 2]
		rules.invalidate()
		var a3: Dictionary = rules.primary(far)
		_check(str(a3.type) == "boat" or rules.boat_landing(far) < 0, "and inland on it too, where a boat can land (type=%s)" % a3.type)
	if not strip.is_empty():
		_check(bd.nation_region_touches_me(strip[0]) == 1, "the neighbour's land next to ours touches us")
		rules.invalidate()
		var b: Dictionary = rules.primary(strip[0])
		_check(str(b.type) == "attack" and b.ok, "hovering the neighbour's land next to ours stays a land attack (type=%s)" % b.type)
	print("BOAT_ISLAND_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails > 0 else 0)
