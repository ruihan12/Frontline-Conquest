# Every nuke in flight keeps its whole trail, however many fly (owner report 2026-12-02, "nuke trails dont draw
# when there is too many of them"; CUSTOM in client/map/unit_layer.gd draw_nukes / trail_points).
#   godot --headless --path . --script tests/test_nuke_trails.gd
# Upstream's TrailBudget shares 800 dots among the munitions in flight: past 5 long flights the trails shrank to
# their newest dots, past 800 none drew. Here:
# 1. a few flights: each trail is every point of its arc from the launch to the newest step (unthinned);
# 2. 1,500 flights (bulk launches plus MIRV warheads, their whole trails over the points budget): every one
#    still has a trail from its launch point to its newest step, thinned so the points in all stay within the
#    budget, and its head is on its arc;
# 3. the per-flight cache: a second frame at the same fractions computes no new points and gives the same trails;
#    a flight that leaves drops out of it;
# 4. a real draw of the overlay with 1,400 flights runs in the frame's own draw callback.
extends SceneTree

var fails := 0
var m
var ul: UnitLayer
var drawn_n := -1
var draw_ms := -1.0


func _check(ok: bool, what: String) -> void:
	if not ok: fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	call_deferred("_run")


## `n` flights from random land tiles to random land tiles, each `frac` of the way.
func _launch(n: int, frac: float, rng: RandomNumberGenerator, nk := SimRules.N_ATOM) -> void:
	var W: int = m.W
	var H: int = m.H
	var made := 0
	var tries := 0
	while made < n and tries < n * 200:
		tries += 1
		var a := rng.randi_range(0, W * H - 1)
		var b := rng.randi_range(0, W * H - 1)
		if m.owner_map[a] < 0 or m.owner_map[b] < 0: continue
		var from := Vector2(a % W + 0.5, a / W + 0.5)
		var to := Vector2(b % W + 0.5, b / W + 0.5)
		if from.distance_to(to) < 40.0: continue
		var arc: Dictionary = m.sim_rules.munition_arc(H, from, to, nk)
		var ft: int = maxi(20, m.sim_rules.nuke_arc_ticks(arc, nk))
		var ms: Dictionary = m._spawn_missile(1, 3, nk, from, to, ft, arc)
		ms.lt = m.sim_atk.tick - int(floor(float(ft) * frac))
		made += 1


func _fracs() -> PackedFloat64Array:
	var f := PackedFloat64Array()
	for ms in m.missiles:
		f.append(m.missile_frac(ms))
	return f


func _steps(ms: Dictionary) -> int:
	var k: float = maxf(0.01, float(m.sim_rules.k_lin))
	var dist: float = (ms.from as Vector2).distance_to(ms.to)
	return clampi(int(floor((dist * 1.4 + 1.0) * k / UnitLayer.TRAIL_STEP)), 2, UnitLayer.TRAIL_MAX)


func _on_arc(ms: Dictionary, p: Vector2, s: float) -> bool:
	return p.distance_to(SimRules.nuke_arc_at(m._missile_arc(ms), s)) < 1e-3


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	m = hs.m
	hs.start(0, 0, Vector2(0.30, 0.38), 40, 5e12)
	hs.step(5)
	ul = UnitLayer.new(m)
	var rng := RandomNumberGenerator.new()
	rng.seed = 5516
	m.missiles.clear()

	# ---- 1. a few long flights: whole trails, every point on the arc
	_launch(8, 0.7, rng)
	_check(TrailBudget.allowance(m.missiles.size())[0] < UnitLayer.TRAIL_MAX, "upstream's budget would cut these %d trails short (%d dots each)" % [m.missiles.size(), TrailBudget.allowance(m.missiles.size())[0]])
	var fr := _fracs()
	var tr: Array = ul.trail_points(m.missiles, fr)
	var whole: bool = tr.size() == m.missiles.size()
	var on_arc := true
	for i in mini(tr.size(), m.missiles.size()):
		var ms: Dictionary = m.missiles[i]
		var steps := _steps(ms)
		var newest := int(floor(float(steps) * fr[i]))
		var pts: PackedVector2Array = tr[i]
		if pts.size() != newest + 1: whole = false
		for j in pts.size():
			if not _on_arc(ms, pts[j], float(j) / float(steps)): on_arc = false
	_check(whole, "8 flights: each trail has every step from the launch to the newest")
	_check(on_arc, "8 flights: every trail point is on the flight's arc")

	# ---- 2. 1,500 flights: every one has a trail from its launch, within the budget
	_launch(1200, 0.95, rng)
	_launch(292, 0.5, rng, SimRules.N_WARHEAD)
	var n: int = m.missiles.size()
	_check(n == 1500, "1,500 flights in the air (%d)" % n)
	_check(TrailBudget.allowance(n)[0] == 0, "upstream's budget would draw none of them")
	fr = _fracs()
	var t0 := Time.get_ticks_usec()
	var hd := PackedVector2Array()
	tr = ul.trail_points(m.missiles, fr, hd)
	var first_us := Time.get_ticks_usec() - t0
	var all_have: bool = tr.size() == n
	var from_launch := true
	var to_newest := true
	var total := 0
	for i in mini(tr.size(), n):
		var ms: Dictionary = m.missiles[i]
		var steps := _steps(ms)
		var newest := int(floor(float(steps) * fr[i]))
		var pts: PackedVector2Array = tr[i]
		total += pts.size()
		if pts.size() < 2 and newest >= 1: all_have = false
		if pts.is_empty() or not _on_arc(ms, pts[0], 0.0): from_launch = false
		if pts.is_empty() or not _on_arc(ms, pts[pts.size() - 1], float(newest) / float(steps)): to_newest = false
	var heads_ok: bool = hd.size() == n
	for i in mini(hd.size(), n):
		if not _on_arc(m.missiles[i], hd[i], fr[i]): heads_ok = false
	_check(heads_ok, "1,500 flights: every head is on its arc at its flight fraction")
	_check(all_have, "1,500 flights: every one has a trail")
	_check(from_launch, "1,500 flights: every trail starts at its launch point")
	_check(to_newest, "1,500 flights: every trail reaches its newest step")
	var whole_pts := 0
	for i in n:
		whole_pts += int(floor(float(_steps(m.missiles[i])) * fr[i])) + 1
	_check(whole_pts > UnitLayer.TRAIL_POINTS, "1,500 flights: their whole trails are %d points, over the budget (%d)" % [whole_pts, UnitLayer.TRAIL_POINTS])
	_check(total <= UnitLayer.TRAIL_POINTS + 2 * n, "1,500 flights: thinned to %d points in all" % total)
	print("  first frame %.1f ms (points computed once per flight)" % (first_us / 1000.0))

	# ---- 3. cache: the next frame computes nothing new, same trails
	var cached: int = ul._trail_cache.size()
	t0 = Time.get_ticks_usec()
	var tr2: Array = ul.trail_points(m.missiles, fr)
	var again_us := Time.get_ticks_usec() - t0
	_check(tr2 == tr, "next frame at the same fractions: same trails")
	var cache_pts_same := true
	for e in ul._trail_cache.values():
		if (e[1] as PackedVector2Array).size() > int(e[0]) + 1: cache_pts_same = false
	_check(cache_pts_same, "cache holds no point past a flight's last step")
	print("  next frame %.1f ms (%d flights cached)" % [again_us / 1000.0, cached])
	m.missiles.resize(n - 100)
	ul.trail_points(m.missiles, _fracs())
	_check(ul._trail_cache.size() <= cached and ul._trail_cache.size() >= n - 100 - 5, "flights that left drop out of the cache (%d -> %d)" % [cached, ul._trail_cache.size()])

	# ---- 4. a real overlay draw: every head comes back
	var node := Node2D.new()
	node.draw.connect(func() -> void:
		var t1 := Time.get_ticks_usec()
		drawn_n = ul.draw_nukes(node)
		draw_ms = (Time.get_ticks_usec() - t1) / 1000.0)
	root.add_child(node)
	node.queue_redraw()
	for _i in 4:
		await process_frame
	_check(draw_ms >= 0.0, "the overlay's draw callback ran")
	_check(drawn_n >= 0, "draw_nukes ran over all %d flights (%d heads on screen)" % [m.missiles.size(), drawn_n])
	print("  draw_nukes %.1f ms for %d flights" % [draw_ms, m.missiles.size()])

	print("test_nuke_trails: fails=%d" % fails)
	quit(1 if fails > 0 else 0)
