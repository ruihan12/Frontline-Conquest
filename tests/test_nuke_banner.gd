# The incoming-nuke banner's countdown (owner request 2026-11-29 "Fix the banner time"): a MIRV bus splits at
# two-thirds of its flight (his custom), so the banner's first impact is the warheads' arrival after the split, not
# the bus's own aim time. Before the split it counts to the aim warhead at warhead speed from the split point
# (game/nukes.gd first_impact_tick); after it, to the earliest warhead. Other nukes are unchanged (launch + flight).
#   godot --headless --path . -s res://tests/test_nuke_banner.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	call_deferred("_run")


func _secs(text: String) -> int:
	var i := text.find("in ")
	if i < 0:
		return -1
	return int(text.substr(i + 3).to_int())


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	var home: int = hs.start(0, 0, Vector2(0.30, 0.38), 40, 5e12)
	var P: int = m.PLAYER
	m.peace = 1e12
	m.no_cd = true
	m.icbm_mode = false
	hs.step(20)
	var silo_t: int = m._pt_free_land_near(P, home, 30)
	m._struct_add(5, silo_t, P)
	m.struct_at[silo_t].bt = 0.0
	# the farthest big nation in reach, no SAMs, so every warhead lands
	var foe := -1
	var best := 0.0
	for id in range(2, m.nations.size()):
		if not m.nations[id].alive or m.nations[id].land < 200: continue
		var c: int = m._pt_center(id)
		if c < 0: continue
		var d := Vector2(c % m.W, c / m.W).distance_to(Vector2(silo_t % m.W, silo_t / m.W))
		if d > best and d < m.W * 0.45: best = d; foe = id
	_check(foe > 0, "found a far target nation (%.0f tiles)" % best)
	if foe <= 0:
		quit(1); return
	for st in m.structs.duplicate():
		if st.k == 4: m._struct_remove(st)
	var aim: int = m._pt_center(foe)
	var state := RWGameState.new(m)
	state.local_owner = foe
	var ctx := UICtx.new()
	ctx.state = state
	var banner := AlertBanner.new(ctx)
	root.add_child(banner)
	m._pt_rearm()
	var n0: int = m.missiles.size()
	_check(m.launch_nuke(P, 9, aim) and m.missiles.size() == n0 + 1, "MIRV launched at %s" % m.nations[foe].name)
	var bus = m.missiles[n0]
	var lt: int = int(bus.lt)
	var ft: int = int(bus.ft)
	var sk: int = SimRules.mirv_split_k(ft)
	var nk: Dictionary = state.nukes()
	var uid: int = int(bus.cuid)
	var est: int = int(nk[uid].impact_tick)
	_check(banner.track(uid)[0], "the banner tracks it for the target")
	banner._refresh()
	var shown: int = _secs(banner._detail.text)
	var want_s: int = maxi(0, int(ceil((est - ctx.render_tick()) / Defs.TICK_RATE)))
	var sp: Vector2 = m.mirv_split_point(bus.arc, ft, m.W, m.H)
	var want_k: int = sk + m.flight_ticks(m.sim_rules.nuke_arc_ticks(m.sim_rules.nuke_arc(m.H, sp, bus.to), SimRules.N_WARHEAD), false)
	_check(est == lt + want_k, "before the split the estimate is split + the aim warhead's flight from the split point (%d = %d + %d)" % [est, lt, want_k])
	_check(shown == want_s, "the banner shows it: %ds (%s; the bus's own aim time would be %ds)" % [shown, banner._detail.text, int(ceil((lt + ft - ctx.render_tick()) / Defs.TICK_RATE))])
	_check(est > lt + sk, "and after the split tick (%d > %d)" % [est, lt + sk])
	# fly to the split: the warheads' real landings
	var guard := 0
	while m.missiles.has(bus) and guard < ft + 5:
		hs.step(1); guard += 1
	var first := 1 << 30
	var aim_land := -1
	var aim_v: Vector2 = bus.to
	for w in m.missiles:
		if int(w.nk) == SimRules.N_WARHEAD and w.mirv:
			first = mini(first, int(w.lt) + int(w.ft))
			if (w.to as Vector2) == aim_v: aim_land = int(w.lt) + int(w.ft)
	_check(aim_land >= est and aim_land <= est + 15, "the aim warhead lands %d ticks after the estimate (its 0..15 stagger)" % (aim_land - est))
	_check(first <= est + 15, "the earliest warhead lands %+d ticks (%.1f s) off the estimate, never later than its stagger" % [first - est, (first - est) / float(Defs.TICK_RATE)])
	print("  MIRV_BANNER est=%d first=%d aim=%d bus_old=%d split=%d" % [est, first, aim_land, lt + ft, lt + sk])
	# after the split the banner lists the warheads and counts to the earliest
	nk = state.nukes()
	_check(not nk.has(uid), "the split bus leaves the list")
	banner.resolve(uid)
	for u in nk:
		banner.track(int(u))
	banner._refresh()
	var after_s: int = _secs(banner._detail.text)
	var want2: int = maxi(0, int(ceil((first - ctx.render_tick()) / Defs.TICK_RATE)))
	_check(after_s == want2, "after the split: %ds to the earliest warhead (%s)" % [after_s, banner._detail.text])
	# an atom bomb still counts launch + flight
	guard = 0
	while not m.missiles.is_empty() and guard < 4000:
		hs.step(1); guard += 1
	m._pt_rearm()
	var n1: int = m.missiles.size()
	m.launch_nuke(P, 7, aim)
	var atom = m.missiles[n1]
	var na: Dictionary = state.nukes()
	_check(int(na[int(atom.cuid)].impact_tick) == int(atom.lt) + int(atom.ft), "an atom bomb's impact is still launch + flight")
	var src: String = load("res://client/ui/alert_banner.gd").source_code
	_check(src.find("n.impact_tick - ctx.render_tick()") >= 0, "the banner counts to impact_tick")
	banner.queue_free()
	print("NUKE_BANNER_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
