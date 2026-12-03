# CUSTOM (owner request 2026-12-02): defense posts, artillery, airfields and railguns level up; the level cap is 9999.
# Plays the seeded World match, builds one of each for the player and checks what a level does:
#   - a click on the own structure upgrades it (no new build) at the next build price;
#   - airfield / railgun: one more loaded shot per level (the new one starts reloading);
#   - artillery: the gap between shells is the level-1 gap / level;
#   - defense post: the protection radius grows on the SAM curve (SimRules.defense_range_mult);
#   - every level is one more HP bar (a level-2 post survives a full-HP hit);
#   - level 9999 is the top: no upgrade past it, and a level-9999 port and factory tick quickly.
# Prints UPG_HASH at the end: run it once as is and once with NO_LUAU_SIM=1, the two must print the same hash.
#   godot --headless --path . -s res://tests/test_upgrade_customs.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	OS.set_environment("NO_CAPITALS", "1")  # written before capitals; tests/test_capitals.gd covers them
	_run()


func _mine(m, k: int) -> Array:
	var out := []
	for st in m.structs:
		if st.o == m.PLAYER and st.k == k: out.append(st)
	return out


func _free_land(m, o: int, c: int, r: int) -> int:
	return m._pt_free_land_near(o, c, r)


func _run() -> void:
	# pure rules first
	_check(SimRules.LEVEL_CAP == 9999, "level cap 9999")
	for k in [0, 1, 2, 3, 4, 5, 10, 14, 15]:
		_check(k in SimRules.UPGRADABLE_K, "kind %d is upgradable" % k)
	_check(SimRules.UPGRADABLE_UPSTREAM == [0, 1, 2, 4, 5], "the AI keeps upstream's list")
	_check(SimRules.defense_range_mult(1) == 1.0 and SimRules.defense_range_mult(0) == 1.0, "post level 1 radius unchanged")
	_check(SimRules.defense_range_mult(2) > 1.15 and SimRules.defense_range_mult(9999) < 150.0 / 70.0 + 1e-9, "post radius grows and stays under 150/70")
	_check(SimRules.artillery_gap(55, 1) == 55 and SimRules.artillery_gap(55, 2) == 28 and SimRules.artillery_gap(55, 9999) == 1, "artillery gap / level")
	_check(SimRules.roll_tail_p(150, 0) == 0.0 and SimRules.roll_tail_p(1, 5) == 1.0, "roll tail edges")

	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	var home: int = hs.start(0, 0, Vector2(0.5, 0.38), 60, 1e12)
	m.peace = 0.0
	for id in ["art", "air", "rail"]:
		if not (id in m.save.unlocked): m.save.unlocked.append(id)
	var luau := not OS.has_environment("NO_LUAU_SIM") and LuauVM.available()
	print("path: ", "Luau" if luau else "GDScript")
	m.sim_step(20)
	var P: int = m.PLAYER
	for k in [3, 10, 14, 15, 2, 1]:
		var t := _free_land(m, P, home, 80)
		if k == 1:  # (a port only where the player has coast)
			t = -1
			for i in range(0, m.W * m.H, 3):
				if m.owner_map[i] == P and m._coastal(i) and not m.struct_at.has(i): t = i; break
			if t < 0 or m.build_req(1, t, P) != "":
				print("  skip port: no free coast")
				continue
		var why: String = m.build_req(k, t, P) if t >= 0 else "no free land"
		_check(t >= 0 and m.try_build(k, t), "built kind %d (%s)" % [k, why])
	m.sim_step(160)
	for k in [3, 10, 14, 15]:
		if _mine(m, k).is_empty():
			_done()
			return
	var post = _mine(m, 3)[0]
	var art = _mine(m, 10)[0]
	var air = _mine(m, 14)[0]
	var rg = _mine(m, 15)[0]
	for st in [post, art, air, rg]:
		_check(float(st.bt) <= 0.0, "kind %d finished" % st.k)

	# ---- a click on the own structure upgrades it at the next build price
	for st in [post, art, air, rg]:
		var n0: int = _mine(m, st.k).size()
		var cost: float = m.build_cost(P, st.k)
		var g0: float = m.nations[P].gold
		var ok: bool = m.try_build(st.k, st.tile)
		_check(ok and int(st.level) == 2 and _mine(m, st.k).size() == n0 and absf(g0 - m.nations[P].gold - cost) < 0.5,
			"kind %d: upgrade to Lv2, no new build, paid %.0f (%.0f)" % [st.k, g0 - m.nations[P].gold, cost])

	# ---- airfield / railgun: one more shot per level, the new one reloading
	_check(m.sim_ars.ready_missiles(air) == 1 and m.sim_ars.ready_missiles(rg) == 1, "airfield / railgun: new slot reloading")
	m.sim_step(310)
	_check(m.sim_ars.ready_missiles(air) == 2, "Lv2 airfield holds 2 strikes (%d)" % m.sim_ars.ready_missiles(air))
	_check(m.sim_ars.ready_missiles(rg) == 2, "Lv2 railgun holds 2 shots (%d)" % m.sim_ars.ready_missiles(rg))
	var foe_t := -1
	var best := INF
	for i in range(0, m.W * m.H, 7):
		var o: int = m.owner_map[i]
		if o > 0 and o != P:
			var d: float = Vector2(i % m.W - air.tile % m.W, i / m.W - air.tile / m.W).length()
			if d < m.sim_rules.airfield_range() - 5 and d < best: best = d; foe_t = i
	if foe_t >= 0:
		var s1: bool = m.try_build(14, foe_t)
		var s2: bool = m.try_build(14, foe_t)
		var s3: bool = m.try_build(14, foe_t)
		_check(s1 and s2 and not s3, "Lv2 airfield flies two strikes back to back, then rearms (%s %s %s)" % [s1, s2, s3])
	else:
		print("  skip airstrike salvo: no enemy land in reach")

	# ---- artillery: gap / level (next_fire set from the level's gap)
	art.level = 5
	var shells0: int = m.sim_ars.stats.shells
	m.sim_step(300)
	var shells5: int = m.sim_ars.stats.shells - shells0
	print("  artillery Lv5 fired %d shells in 300 ticks" % shells5)

	# ---- defense post radius
	var r: float = m.sim_rules.defense_range
	var px: int = post.tile % m.W
	var py: int = post.tile / m.W
	var probe := -1
	for dx in range(int(r) + 1, int(r * 1.25)):
		for cand in [py * m.W + px + dx, py * m.W + px - dx]:
			if cand >= 0 and cand < m.W * m.H and m.owner_map[cand] == P:
				var dd := Vector2(cand % m.W - px, cand / m.W - py).length()
				if dd > r and dd <= r * SimRules.defense_range_mult(2): probe = cand; break
		if probe >= 0: break
	post.level = 1
	m._rebuild_def_posts()
	var only_post := true
	for st in m.structs:
		if st.o == P and st.k == 3 and st != post: only_post = false
	if probe >= 0 and only_post:
		_check(not m.defended(probe, P), "Lv1 post: a tile just past its radius is not covered")
		post.level = 2
		m._rebuild_def_posts()
		_check(m.defended(probe, P), "Lv2 post covers it")
		_check((m.def_lv[P] as PackedInt32Array)[0] == 2, "post levels go to the Luau attacks")
	else:
		print("  skip post radius probe (probe %d, one post %s)" % [probe, only_post])
	post.level = 2
	m._rebuild_def_posts()

	# ---- every level is one more HP bar
	var full: int = m.sim_ars.struct_hp_full(post)
	m.sim_ars.damage_struct(post, full, 0)
	_check(m.struct_at.get(post.tile) == post and int(post.level) == 1, "a full-HP hit takes the Lv2 post down to Lv1")

	# ---- level cap 9999
	rg.level = SimRules.LEVEL_CAP
	var gcap: float = m.nations[P].gold
	_check(m.build_req(15, rg.tile, P) != "" and not m.try_build(15, rg.tile) and int(rg.level) == SimRules.LEVEL_CAP and m.nations[P].gold == gcap,
		"no upgrade past Lv9999, nothing paid (%s)" % m.build_req(15, rg.tile, P))
	rg.level = SimRules.LEVEL_CAP - 1
	_check(m.try_build(15, rg.tile) and int(rg.level) == SimRules.LEVEL_CAP, "the last upgrade reaches Lv9999")
	m.sim_step(260)
	_check(m.sim_ars.ready_missiles(rg) == SimRules.LEVEL_CAP, "a Lv9999 railgun holds 9999 shots (%d)" % m.sim_ars.ready_missiles(rg))
	var port = null
	var fac = null
	for st in m.structs:  # (any nation's: the player may have no coast or roads)
		if st.k == 1 and port == null and float(st.bt) <= 0.0: port = st
		if st.k == 2 and float(st.bt) <= 0.0 and (fac == null or st.o != P): fac = st
	if port != null: port.level = SimRules.LEVEL_CAP
	if fac != null: fac.level = SimRules.LEVEL_CAP
	art.level = SimRules.LEVEL_CAP
	post.level = SimRules.LEVEL_CAP
	m._sv += 1
	var t0 := Time.get_ticks_usec()
	m.sim_step(100)
	var ms := (Time.get_ticks_usec() - t0) / 1000.0
	_check(ms < 60000.0, "100 ticks with Lv9999 port, factory, artillery, post, railgun: %.0f ms" % ms)
	var shells_before: int = m.sim_ars.stats.shells
	m.sim_step(20)
	print("  Lv9999 artillery: %d shells in 20 ticks" % (m.sim_ars.stats.shells - shells_before))

	# a hash of the scenario's end (same on both paths)
	var h := 0
	for st in m.structs:
		h = hash([h, int(st.k), int(st.tile), int(st.o), int(st.get("level", 1))])
	h = hash([h, hash(m.owner_map), m.sim_ars.stats.shells, m.traders.size(), m.trains.size()])
	print("  Lv9999 port %s, factory %s" % [port != null, fac != null])
	print("UPG_HASH %d shells=%d traders=%d trains=%d" % [h, m.sim_ars.stats.shells, m.traders.size(), m.trains.size()])
	_done()


func _done() -> void:
	print("test_upgrade_customs: %s (%d fails)" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails > 0 else 0)
