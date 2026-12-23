# Nuke flight is a function of sim time only (upstream SimNukes / Rules.nuke_arc).
#   godot --headless --path . --script tests/test_nuke_flight.gd
# 1. The same atom bomb is launched three times, at min / mid / max camera zoom, each driven through the
#    real frame loop (main._process_inner) at a different frame rate and game speed. Its map position on
#    every sim tick of the flight must be identical in the three runs, and it must land on the tick
#    launch + Rules.nuke_arc_ticks (ceil(arc length x k_lin / 10)).
# 2. What is drawn is that map position through the camera: the screen head maps back to the arc point at
#    the drawn flight fraction, and that fraction stays inside the current sim tick.
# 3. Flight ticks of every kind match upstream's formula; the MIRV bus splits two-thirds into its flight (owner
#    custom 2026-11-29; upstream: on arrival) into warheads that follow SimNukes._split_mirv's targets and draws,
#    flown from the split point; the MRV bus splits like a MIRV (SimArsenal split_mrv).
# 4. SAMs of the MIRV's target engage its warheads in flight (the bus itself can't be intercepted).
extends SceneTree

var fails := 0
var m

func _check(ok: bool, what: String) -> void:
	if not ok: fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)

func _initialize() -> void:
	call_deferred("_run")

func _clear_sams() -> void:
	for st in m.structs.duplicate():
		if st.k == 4 and st.o != m.PLAYER: m._struct_remove(st)

func _arc_len(a: Vector2, b: Vector2) -> float:
	return float(m.sim_rules.nuke_arc(m.H, a, b).length)

# SimNukes._split_mirv's pick (targets around the aim, 55 full-size tiles apart, the same RNG draws in the same
# order), with each warhead's flight from `from` (CUSTOM: the split point): [[to, ft], ...]
func _ref_split(bus, from: Vector2) -> Array:
	var W: int = m.W
	var to: Vector2 = bus.to
	var to_tile := int(to.y) * W + int(to.x)
	var tg: int = int(bus.tgt_o)
	var spread: float = float(m.sim_rules.mirv_spread())
	var gap := int(ceil(55.0 / m.sim_rules.k_lin))
	var targets := [to_tile]
	var land: PackedInt32Array = m._mirv_land_list()
	var nlt := land.size()
	for _i in 8000:
		if targets.size() >= SimRules.MIRV_WARHEADS or nlt == 0: break
		var c: int = land[m.rng.randi() % nlt]
		if m.owner_map[c] != tg or tg <= 0: continue
		var dx: int = c % W - to_tile % W
		var dy: int = c / W - to_tile / W
		if float(dx * dx + dy * dy) > spread * spread: continue
		var near := false
		for t2: int in targets:
			if absi(t2 % W - c % W) + absi(t2 / W - c / W) < gap: near = true; break
		if near: continue
		targets.append(c)
	var out := []
	for t: int in targets:
		var dp := Vector2(t % W + 0.5, t / W + 0.5)
		var arc: Dictionary = m.sim_rules.nuke_arc(m.H, from, dp)
		out.append([dp, m.flight_ticks(m.sim_rules.nuke_arc_ticks(arc, SimRules.N_WARHEAD), bool(bus.get("icbm", false))) + m.rng.randi_range(0, 15)])
	return out

func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	m = hs.m
	var home: int = hs.start(0, 0, Vector2(0.30, 0.38), 40, 5e12)
	var P: int = m.PLAYER
	m.peace = 1e12
	m.no_cd = true
	m.icbm_mode = false
	hs.step(20)
	var silo_t: int = m._pt_free_land_near(P, home, 30)
	m._struct_add(5, silo_t, P)
	m.struct_at[silo_t].bt = 0.0
	# a target far east on someone else's land
	var tgt := -1
	var best := 0.0
	for id in range(2, m.nations.size()):
		if not m.nations[id].alive or m.nations[id].land < 50: continue
		var c: int = m._pt_center(id)
		if c < 0: continue
		var d := Vector2(c % m.W, c / m.W).distance_to(Vector2(silo_t % m.W, silo_t / m.W))
		if d > best and d < m.W * 0.45: best = d; tgt = c
	_check(tgt >= 0, "found a far target (%.0f tiles from the silo)" % best)
	if tgt < 0:
		quit(1); return
	var from := Vector2(silo_t % m.W + 0.5, silo_t / m.W + 0.5)
	var to := Vector2(tgt % m.W + 0.5, tgt / m.W + 0.5)
	var k_lin: float = m.sim_rules.k_lin
	# (the owner's 0.9x nuke speed custom: game/nukes.gd flight_ticks)
	var want_ft: int = m.flight_ticks(maxi(1, int(ceil(_arc_len(from, to) * k_lin / 10.0))), false)
	print("  k_lin=%.4f silo=%s target=%s arc=%.1f tiles want_ft=%d" % [k_lin, str(from), str(to), _arc_len(from, to), want_ft])

	# ---- 1. three runs: zoom, frame dt and game speed differ
	var runs := [[0.12, 1.0 / 30.0, 1.0], [2.0, 1.0 / 144.0, 3.0], [24.0, 1.0 / 60.0, 10.0]]
	var logs := []
	var render_ok := true
	var render_worst := 0.0
	for ri in runs.size():
		var zoom: float = runs[ri][0]
		var fdt: float = runs[ri][1]
		m.sim_speed = runs[ri][2]
		m.cam.zoom = Vector2(zoom, zoom)
		m.cam.position = (from + to) * 0.5 * m.TS
		_clear_sams()
		m._pt_rearm()
		var n0: int = m.missiles.size()
		var ok: bool = m.launch_nuke(P, 7, tgt)
		_check(ok and m.missiles.size() == n0 + 1, "run %d: launch (zoom %.2f, %.0f fps, %.1fx)" % [ri, zoom, 1.0 / fdt, runs[ri][2]])
		if not ok: continue
		var ms = m.missiles[m.missiles.size() - 1]
		var lt: int = ms.lt
		var ft: int = ms.ft
		_check(ft == want_ft, "run %d: flight %d ticks = ceil(ceil(arc x k_lin / 10) / 0.9) = %d" % [ri, ft, want_ft])
		var lg := {}
		var last_tick := -1
		var landed := -1
		var frames := 0
		while frames < 200000:
			m._process_inner(fdt)
			frames += 1
			_clear_sams()
			var t: int = m.sim_atk.tick
			if not m.missiles.has(ms):
				# the sim tick it detonated on (ms.t is stamped by _tick_missiles on that tick; a new tick may
				# already have begun in the same frame)
				landed = lt + int(round(float(ms.t) / SimArsenal.DT_TICK))
				break
			if t != last_tick:
				last_tick = t
				lg[t - lt] = m._missile_world_pos(ms, float(t - lt) / float(ft))
			# render: the drawn fraction is inside the current tick, and the screen head maps back to the arc
			var f: float = m.missile_frac(ms)
			var k0 := float(t - lt) / float(ft)
			var k1 := float(t - lt + 1) / float(ft)
			if f < k0 - 1e-6 or f > minf(1.0, k1) + 1e-6: render_ok = false
			var wp: Vector2 = m._missile_world_pos(ms, f)
			var back: Vector2 = m.get_canvas_transform().affine_inverse() * m._missile_screen_pos(ms, f)
			render_worst = maxf(render_worst, back.distance_to(wp))
		_check(landed == lt + ft, "run %d: detonated on tick %d = launch %d + flight %d (%d frames)" % [ri, landed, lt, ft, frames])
		logs.append(lg)
	_check(render_ok, "drawn flight fraction always lies inside the current sim tick")
	_check(render_worst < 1e-3, "screen head = camera transform of the map position (worst %.6f px)" % render_worst)
	if logs.size() == 3:
		var same := true
		var n := 0
		for kk in logs[0]:
			for j in [1, 2]:
				if logs[j].has(kk):
					n += 1
					if logs[j][kk] != logs[0][kk]: same = false
		var per_tick: int = logs[0].size()
		_check(same and n > per_tick, "map positions identical per tick at min / mid / max zoom (%d ticks compared)" % n)
		print("  sample  k=%d %s / %s / %s" % [want_ft / 2, str(logs[0].get(want_ft / 2)), str(logs[1].get(want_ft / 2)), str(logs[2].get(want_ft / 2))])
	m.sim_speed = 1.0

	# ---- 3. per-kind flight ticks, MIRV split, mrv
	var kinds := {9: [SimRules.N_MIRV, 15.0], 7: [SimRules.N_ATOM, 10.0], 8: [SimRules.N_HYDROGEN, 10.0], 11: [SimRules.N_MEGA, 10.0], 12: [SimRules.N_MRV, 10.0]}
	# the biggest other nation (the MIRV goes first, onto live land)
	var foe := -1
	for id in range(2, m.nations.size()):
		if m.nations[id].alive and (foe < 0 or m.nations[id].land > m.nations[foe].land): foe = id
	var aim: int = m._pt_center(foe)
	m._claim_blob(foe, aim, 150)  # a big country, so the MIRV has room for many warheads 55 full-size tiles apart
	var aim_v := Vector2(aim % m.W + 0.5, aim / m.W + 0.5)
	for bk in kinds:
		_clear_sams(); m._pt_rearm()
		var n0: int = m.missiles.size()
		if not m.launch_nuke(P, bk, aim):
			_check(false, "launch %s" % m.build_data[bk][1]); continue
		var ms = m.missiles[n0]
		var spd: float = kinds[bk][1]
		var wft: int = m.flight_ticks(maxi(1, int(ceil(_arc_len(from, aim_v) * k_lin / spd))), false)
		_check(int(ms.nk) == kinds[bk][0] and int(ms.ft) == wft, "%s: flight %d ticks = ceil(ceil(arc x k_lin / %.0f) / 0.9) = %d" % [m.build_data[bk][1], int(ms.ft), spd, wft])
		var r_want: float = m.sim_rules.nuke_radii(SimRules.N_WARHEAD if bk == 9 else int(ms.nk)).y
		_check(bk == 9 or absf(float(ms.r) - r_want) < 1e-4, "%s: outer radius %.2f = upstream %.2f" % [m.build_data[bk][1], float(ms.r), r_want])
		if bk == 12:
			# CUSTOM (owner 2026-12-23): an MRV is a bus: no warheads at launch, it splits two-thirds in
			_check(m.missiles.size() == n0 + 1 and bool(ms.mirv_bus), "MRV: one bus in the air at launch, no warheads yet")
			var lt12: int = ms.lt
			var ft12: int = ms.ft
			var sk12: int = SimRules.mirv_split_k(ft12)
			var split_at12 := -1
			for _i in ft12 + 2:
				hs.step(1)
				if not m.missiles.has(ms): split_at12 = m.sim_atk.tick; break
			_check(split_at12 == lt12 + sk12, "MRV bus splits two-thirds into its flight (%d = %d + %d of %d)" % [split_at12, lt12, sk12, ft12])
			var sp12: Vector2 = SimRules.nuke_arc_at(m._missile_arc(ms), float(sk12) / float(ft12))
			var split_pt12 := Vector2(clampf(floorf(sp12.x), 0.0, m.W - 1) + 0.5, clampf(floorf(sp12.y), 0.0, m.H - 1) + 0.5)
			var whs := []
			for w in m.missiles:
				if int(w.nk) == SimRules.N_WARHEAD and int(w.lt) == split_at12 and w.mirv: whs.append(w)
			var ok_sc := whs.size() >= 1 and whs.size() <= SimRules.MRV_MAX and (whs[0].to as Vector2) == aim_v
			for i in whs.size():
				var w = whs[i]
				var d: float = (w.to as Vector2).distance_to(aim_v)
				var wl: int = m.flight_ticks(m.sim_rules.nuke_arc_ticks(m.sim_rules.nuke_arc(m.H, split_pt12, w.to), SimRules.N_WARHEAD), false) + i * 2
				if (w.from as Vector2) != split_pt12 or int(w.ft) != wl or absf(float(w.r) - m.sim_rules.mrv_warhead()) > 1e-4: ok_sc = false
				if i > 0 and (d < m.sim_rules.mrv_near() - 1.5 or d > m.sim_rules.mrv_far() + 1.5): ok_sc = false
			_check(ok_sc, "MRV: %d warheads from the split point, the first on the aim, the rest %.0f-%.0f tiles round it, each 2 ticks after the last, %.0f tile blasts" % [whs.size(), m.sim_rules.mrv_near(), m.sim_rules.mrv_far(), m.sim_rules.mrv_warhead()])
		if bk == 9:
			var lt: int = ms.lt
			var ft: int = ms.ft
			# CUSTOM (owner 2026-11-29): the bus splits at round(flight x 2/3), from its own arc at that tick
			var sk: int = SimRules.mirv_split_k(ft)
			_check(sk == int(roundf(float(ft) * 2.0 / 3.0)) and sk < ft, "MIRV split tick into the flight = round(%d x 2/3) = %d" % [ft, sk])
			var sp_raw: Vector2 = SimRules.nuke_arc_at(m._missile_arc(ms), float(sk) / float(ft))
			var split_pt := Vector2(clampf(floorf(sp_raw.x), 0.0, m.W - 1) + 0.5, clampf(floorf(sp_raw.y), 0.0, m.H - 1) + 0.5)
			_check(split_pt.distance_to(aim_v) > 2.0, "MIRV split point %s is on the bus's arc short of the aim %s" % [str(split_pt), str(aim_v)])
			# the same split from the same RNG state: the warheads match upstream's target pick (the old rule's
			# targets, count and draw order), only their start moved to the split point
			var rs0: int = m.rng.state
			var n_p: int = m.missiles.size()
			m._split_mirv(ms.duplicate())
			var probe: Array = m.missiles.slice(n_p)
			m.missiles.resize(n_p)
			var rs1: int = m.rng.state
			m.rng.state = rs0
			var ref := _ref_split(ms, split_pt)
			var same: bool = probe.size() == ref.size() and m.rng.state == rs1
			for i in mini(probe.size(), ref.size()):
				var w = probe[i]
				if (w.to as Vector2) != ref[i][0] or int(w.ft) != int(ref[i][1]) or (w.from as Vector2) != split_pt: same = false
			m.rng.state = rs0
			_check(same and probe.size() >= 1, "MIRV split from the same RNG state: %d warheads, the same targets, count and draws as upstream's pick (ref %d), flown from the split point" % [probe.size(), ref.size()])
			var split_at := -1
			for _i in ft + 2:
				hs.step(1)
				if not m.missiles.has(ms): split_at = m.sim_atk.tick; break
			_check(split_at == lt + sk, "MIRV bus splits two-thirds into its flight (%d = %d + %d of %d), not on arrival" % [split_at, lt, sk, ft])
			_check(not m.missiles.has(ms), "the MIRV bus vanishes at the split")
			var whs := []
			for w in m.missiles:
				if int(w.nk) == SimRules.N_WARHEAD and int(w.lt) == split_at and w.mirv: whs.append(w)
			var gap := int(ceil(55.0 / k_lin))
			var spread: float = float(m.sim_rules.mirv_spread())
			var ok_w := whs.size() >= 1 and whs.size() <= SimRules.MIRV_WARHEADS
			var ok_from := ok_w
			var tgo: int = int(ms.tgt_o)
			for i in whs.size():
				var w = whs[i]
				var wt: int = int(w.to.y) * m.W + int(w.to.x)
				var base: int = m.flight_ticks(m.sim_rules.nuke_arc_ticks(m.sim_rules.nuke_arc(m.H, split_pt, w.to), SimRules.N_WARHEAD), false)
				if int(w.ft) < base or int(w.ft) > base + 15: ok_w = false
				if (w.from as Vector2) != split_pt: ok_from = false
				if (w.to as Vector2).distance_to(aim_v) > spread + 1e-3: ok_w = false
				if i == 0 and (w.to as Vector2) != aim_v: ok_w = false
				if i > 0 and m.owner_map[wt] != tgo: ok_w = false
				for j in i:
					var o2 = whs[j]
					if absi(int(o2.to.x) - int(w.to.x)) + absi(int(o2.to.y) - int(w.to.y)) < gap: ok_w = false
			_check(ok_from, "MIRV: all %d warheads start at the split point %s" % [whs.size(), str(split_pt)])
			_check(ok_w, "MIRV: %d warheads around the aim, on the target's land, >= %d tiles apart, flight = warhead arc from the split point + 0..15" % [whs.size(), gap])
		# let them all land
		var guard := 0
		while not m.missiles.is_empty() and guard < 4000:
			hs.step(1); guard += 1
	_check(m.missiles.is_empty(), "every munition landed")

	# ---- 4. SAMs engage MIRV warheads in flight (the bus can't be intercepted; its warheads can)
	var foe2 := -1
	for id in range(2, m.nations.size()):
		if id != foe and m.nations[id].alive and (foe2 < 0 or m.nations[id].land > m.nations[foe2].land): foe2 = id
	var aim2: int = m._pt_center(foe2)
	m._claim_blob(foe2, aim2, 150)
	aim2 = m._pt_center(foe2)
	var n_sam := 0
	for r_s in [0, 12, 24, 36]:
		var t_s: int = m._pt_free_land_near(foe2, aim2, 20 + r_s)
		if t_s >= 0 and not m.struct_at.has(t_s):
			m._struct_add(4, t_s, foe2); m.struct_at[t_s].bt = 0.0; n_sam += 1
	m._pt_rearm()
	var fired0: int = m.sim_ars.stats.sam_fired
	var hits0: int = m.sim_ars.stats.sam_hits
	var n1: int = m.missiles.size()
	var okb: bool = m.launch_nuke(P, 9, aim2)
	_check(okb and n_sam >= 2, "MIRV launched at a nation with %d SAMs around the aim" % n_sam)
	if okb:
		var bus = m.missiles[n1]
		var bus_fired := 0
		var guard2 := 0
		while m.missiles.has(bus) and guard2 < 4000:
			hs.step(1); guard2 += 1
			if m.missiles.has(bus): bus_fired = m.sim_ars.stats.sam_fired - fired0
		var n_wh := 0
		for w in m.missiles:
			if int(w.nk) == SimRules.N_WARHEAD and w.mirv: n_wh += 1
		guard2 = 0
		while not m.missiles.is_empty() and guard2 < 4000:
			hs.step(1); guard2 += 1
		var fired: int = m.sim_ars.stats.sam_fired - fired0
		var hits: int = m.sim_ars.stats.sam_hits - hits0
		_check(bus_fired == 0, "no SAM fires at the MIRV bus (%d shots while it flew)" % bus_fired)
		_check(n_wh >= 1 and fired >= 1 and hits >= 1, "SAMs engage the MIRV's warheads in flight: %d warheads, %d SAM shots, %d shot down" % [n_wh, fired, hits])
		print("  MIRV_SAM warheads=%d sam_fired=%d sam_hits=%d" % [n_wh, fired, hits])
	print("NUKE_FLIGHT %s (%d failures)" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(0 if fails == 0 else 1)
