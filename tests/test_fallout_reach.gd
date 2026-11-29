# Far fallout reachable by land (owner custom 2026-11-29; upstream bug): a player whose only unclaimed
# neighbours are fallout hovers a far tile of a fallout zone too big for BorderTracker's 3000-tile
# region check. The primary action is "Expand into fallout" (the sim's land attack on owner 0 takes
# fallout too), not a boat. A far fallout-free region the player doesn't touch and a small fallout
# island stay out of land reach.
#   godot --headless --path . -s res://tests/test_fallout_reach.gd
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
	var fo: PackedByteArray = m.fallout

	# fallout on the first 20000 unclaimed tiles out from our border (all of depth 1 first, so every
	# unclaimed neighbour of ours is fallout); remember the deepest
	var depth := {}
	var q: Array[int] = []
	for t in m.border[m.PLAYER].keys():
		for d in [1, -1, W, -W]:
			var j: int = int(t) + d
			if j >= 0 and j < N and om[j] == 0 and not depth.has(j):
				depth[j] = 1; q.append(j)
	var qi := 0
	var far := -1
	while qi < q.size() and qi < 20000:
		var t2: int = q[qi]; qi += 1
		fo[t2] = 1
		far = t2
		var x2 := t2 % W
		for d in [1, -1, W, -W]:
			if (d == 1 and x2 == W - 1) or (d == -1 and x2 == 0): continue
			var j: int = t2 + d
			if j >= 0 and j < N and om[j] == 0 and not depth.has(j):
				depth[j] = int(depth[t2]) + 1; q.append(j)
	m.fallout = fo
	var bd: RWBorders = c.ctx.borders
	_check(qi >= 5000, "fallout zone of %d tiles (more than the 3000-tile region check)" % qi)
	_check(not bd.touches_neutral() and bd.touches_fallout(), "we border fallout and no fallout-free unclaimed land")
	_check(bd.region_touches_me(far) == -1, "the far tile's region is too big to flood-fill (depth %d)" % int(depth.get(far, -1)))

	# --- hover the far fallout tile: expand into it, not a boat
	c.ctx.rules.invalidate()
	var a: Dictionary = c.ctx.rules.primary(far)
	_check(str(a.type) == "expand" and a.ok, "far fallout tile: primary is expand (type=%s ok=%s reason='%s')" % [a.type, a.ok, a.reason])
	_check(str(a.verb) == "Expand into fallout", "  ... verb '%s'" % a.verb)
	_check(str(a.type) != "boat", "  ... not a boat invasion")
	var it: Dictionary = c.ctx.rules.primary_intent(far, a)
	_check(str(it.get("type", "")) == "attack", "  ... and the order is a land attack (%s)" % str(it.get("type", "")))

	# --- far fallout-free unclaimed land in a big region we don't touch: not land
	var px: int = spawn % W
	var free_t := -1
	for t in range(0, N, 37):
		if om[t] != 0 or fo[t] != 0 or absi(t % W - px) < 600: continue
		if bd.region_touches_me(t) == -1:
			free_t = t; break
	_check(free_t >= 0, "found far fallout-free unclaimed land in a big region")
	if free_t >= 0:
		c.ctx.rules.invalidate()
		var b: Dictionary = c.ctx.rules.primary(free_t)
		_check(str(b.type) != "expand", "far fallout-free land is not a land expansion (type=%s verb='%s')" % [b.type, b.verb])

	# --- a small unclaimed island made fallout, away from us: not land
	var isl: Array[int] = []
	var seen := {}
	for t in range(0, N, 11):
		if om[t] != 0 or seen.has(t) or absi(t % W - px) < 300: continue
		var comp: Array[int] = [t]
		var mine := {t: true}
		seen[t] = true
		var ci := 0
		var clean := true
		while ci < comp.size() and comp.size() <= 400:
			var u: int = comp[ci]; ci += 1
			var ux := u % W
			for d in [1, -1, W, -W]:
				if (d == 1 and ux == W - 1) or (d == -1 and ux == 0): continue
				var j: int = u + d
				if j < 0 or j >= N or mine.has(j): continue
				if om[j] < 0: continue
				mine[j] = true
				seen[j] = true
				if om[j] != 0: clean = false
				comp.append(j)
		if clean and ci == comp.size() and comp.size() >= 4 and comp.size() <= 400:
			isl = comp; break
	_check(not isl.is_empty(), "found a small unclaimed island (%d tiles)" % isl.size())
	if not isl.is_empty():
		for t in isl: fo[t] = 1
		m.fallout = fo
		var pk: int = isl[0]
		_check(bd.region_touches_me(pk) == 0, "the island's region is fully explored without touching us")
		c.ctx.rules.invalidate()
		var p: Dictionary = c.ctx.rules.primary(pk)
		_check(str(p.type) != "expand", "small fallout island is not a land expansion (type=%s verb='%s' reason='%s')" % [p.type, p.verb, p.reason])

	print("FALLOUT_REACH_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails > 0 else 0)
