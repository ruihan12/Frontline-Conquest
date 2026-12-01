# Auto quality (game/quality_governor.gd, main.gd _gov_*): the level logic with a fake frame-time feed, the knobs a
# level sets, and the render-size switch round trip (stretch mode viewport and back, same logical click mapping).
#   godot --headless --path . -s tests/test_quality_governor.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


## Feed `secs` of frames of `ft` seconds each; returns how many level changes happened.
func _run_frames(g: QualityGovernor, ft: float, secs: float) -> int:
	var n := 0
	var t := 0.0
	while t < secs:
		if g.feed(ft):
			n += 1
		t += ft
	return n


func _initialize() -> void:
	_run()


func _run() -> void:
	# a machine that holds its frame rate never changes
	var g := QualityGovernor.new()
	_check(_run_frames(g, 1.0 / 144.0, 120.0) == 0 and g.level == 0, "144 fps: stays at level 0")
	g = QualityGovernor.new()
	_check(_run_frames(g, 1.0 / 60.0, 120.0) == 0 and g.level == 0, "60 fps: stays at level 0")
	g = QualityGovernor.new()
	_check(_run_frames(g, 0.0215, 120.0) == 0 and g.level == 0, "46 fps (between the thresholds): no change")
	# a slow one steps down after the hold, one level at a time, and stops at the floor
	g = QualityGovernor.new()
	_run_frames(g, 0.040, 2.5)
	_check(g.level == 0, "slow for under the hold: still level 0")
	_run_frames(g, 0.040, 2.0)
	_check(g.level == 0, "the first %d s are a settle time: no change yet" % int(QualityGovernor.COOLDOWN_S))
	_run_frames(g, 0.040, 3.0)
	_check(g.level == 1, "25 fps for a few seconds: level 1 (%d)" % g.level)
	_run_frames(g, 0.040, 3.0)
	_check(g.level == 1, "cooldown: no second step right after the first")
	_run_frames(g, 0.040, 60.0)
	_check(g.level == QualityGovernor.MAX_LEVEL, "stays slow: reaches the floor (%d)" % g.level)
	_run_frames(g, 0.040, 60.0)
	_check(g.level == QualityGovernor.MAX_LEVEL, "never below the floor")
	# recovery is slow and stepwise
	var before := g.changes
	_run_frames(g, 1.0 / 60.0, 20.0)
	_check(g.level == QualityGovernor.MAX_LEVEL - 1 and g.changes == before + 1, "fast again: one step up after the hold (%d)" % g.level)
	_run_frames(g, 1.0 / 60.0, 120.0)
	_check(g.level == 0, "fast for long enough: back to level 0")
	# no flapping: alternating slow and fast stretches shorter than the holds change nothing
	g = QualityGovernor.new()
	var ch := 0
	for i in 20:
		ch += _run_frames(g, 0.040, 1.5)
		ch += _run_frames(g, 1.0 / 144.0, 1.5)
	_check(ch == 0 and g.level == 0, "short slow bursts do not step down (%d changes)" % ch)
	# lone spikes (tab hidden, map load) are ignored, even many of them with normal frames between
	g = QualityGovernor.new()
	for i in 200:
		g.feed(1.0)
		g.feed(1.0 / 60.0)
	_check(g.level == 0, "lone 1 s frames are ignored")
	# a machine that draws at 0.5 fps (every frame 2 s: the Chromebook at 0.02 TPS) goes to the floor fast
	g = QualityGovernor.new()
	var n := 0
	while g.level < QualityGovernor.MAX_LEVEL and n < 10:
		g.feed(2.0)
		n += 1
	_check(g.level == QualityGovernor.MAX_LEVEL and n <= 6, "2 s frames reach the floor in %d frames" % n)
	g = QualityGovernor.new()
	n = 0
	while g.level < QualityGovernor.MAX_LEVEL and n < 60:
		g.feed(0.3)
		n += 1
	_check(g.level == QualityGovernor.MAX_LEVEL, "0.3 s frames reach the floor (%d frames)" % n)
	# the sim's slice grows with very slow frames (normal frames keep the cap)
	_check(QualityGovernor.slow_frame_budget_us(0.016, 8000) == 8000, "normal frame: budget is the cap")
	_check(QualityGovernor.slow_frame_budget_us(0.1, 8000) == 8000, "100 ms frame: still the cap")
	_check(QualityGovernor.slow_frame_budget_us(2.0, 8000) == 600000, "2 s frame: capped at 600 ms")
	_check(QualityGovernor.slow_frame_budget_us(0.4, 8000) == 200000, "0.4 s frame: half of it")
	# the 30 fps cap holds the floor
	g = QualityGovernor.new()
	_run_frames(g, 0.040, 90.0)
	g.hold_floor = true
	_run_frames(g, 1.0 / 60.0, 120.0)
	_check(g.level == QualityGovernor.MAX_LEVEL, "hold_floor: no step up while capped")
	# off: level 0, and no reaction
	g = QualityGovernor.new()
	_run_frames(g, 0.040, 30.0)
	_check(g.level >= 1, "slow: down a level before turning it off")
	_check(g.set_enabled(false) and g.level == 0, "turning it off returns to level 0")
	_run_frames(g, 0.040, 60.0)
	_check(g.level == 0, "off: stays at level 0")
	_check(g.set_enabled(true) == false, "turning it on again changes nothing by itself")
	# the knobs: level 0 is the owner's cadence and full effects; higher levels only reduce
	_check(QualityGovernor.qual_cap(0) == 3 and QualityGovernor.qual_cap(1) == 2 and QualityGovernor.qual_cap(3) == 0, "effect cap 3,2,1,0")
	_check(is_equal_approx(QualityGovernor.names_place_s(0), 0.1) and is_equal_approx(QualityGovernor.names_redraw_s(0), 0.05), "level 0 keeps the 0.1 s plate cadence and 20 Hz redraw")
	var prev_p := 0.0
	var prev_r := 0.0
	var mono := true
	for l in 4:
		var p := QualityGovernor.names_place_s(l)
		var r := QualityGovernor.names_redraw_s(l)
		mono = mono and p >= prev_p and r >= prev_r
		prev_p = p
		prev_r = r
	_check(mono, "plate cadence only gets slower with the level")
	# main.gd: _q() follows the cap, never above the saved quality
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.save.settings["qual_i"] = 3
	m.qual_cap = 3
	_check(m._q() == 3, "_q() is the saved quality at cap 3")
	m.qual_cap = 1
	_check(m._q() == 1, "_q() follows a lower cap")
	m.save.settings["qual_i"] = 0
	_check(m._q() == 0, "_q() never rises above the saved quality")
	m.save.settings["qual_i"] = 3
	m._gov_apply(2)
	_check(m.qual_cap == 1, "_gov_apply(2) sets the cap (%d)" % m.qual_cap)
	m._gov_apply(0)
	_check(m.qual_cap == 3 and m._q() == 3, "_gov_apply(0) restores it")
	_check(int(m.save.settings["qual_i"]) == 3, "the saved quality is untouched")
	# a new match starts at full quality (a slow lobby's floor is not carried over)
	m.gov = QualityGovernor.new()
	m.gov.level = 3
	m.gov.hold_floor = true
	m._gov_apply(3)
	_check(m.qual_cap == 0, "floor cap before the reset (%d)" % m.qual_cap)
	m.gov_reset()
	_check(m.gov.level == 0 and not m.gov.hold_floor and m.qual_cap == 3, "gov_reset() returns to level 0 and full cap")
	m.gov.feed(0.5); m.gov.feed(0.5)
	_check(m.gov.level == 0, "the first frames after a reset are not judged on stale state")
	_check(bool(m.save.settings.get("quality_auto", false)), "quality_auto defaults on")
	# the Auto quality switch (main.gd gov_set_auto, client/ui/pause_menu.gd): off drops to level 0 and saves
	m._gov_forced = 0
	m.gov = QualityGovernor.new()
	_run_frames(m.gov, 0.040, 30.0)
	m._gov_apply(m.gov.level)
	_check(m.gov.level >= 1 and m.qual_cap < 3, "slow: below full quality before the switch (level %d)" % m.gov.level)
	m.gov_set_auto(false)
	_check(not m.gov.enabled and m.gov.level == 0 and m.qual_cap == 3, "switch off: governor off, full quality")
	_check(m.save.settings["quality_auto"] == false and not m._gov_wanted(), "switch off: saved")
	m.gov_set_auto(true)
	_check(m.gov.enabled and m.save.settings["quality_auto"] == true and m._gov_wanted(), "switch on: governor on, saved")
	# ?autoq=0 / --noautoq: the governor stays off whatever the switch says
	m._gov_forced = 1
	m.gov_set_auto(false)
	m.gov_set_auto(true)
	_check(not m.gov.enabled and not m._gov_wanted() and m.gov_auto_saved(), "forced off: switch saved on, governor stays off")
	# the pause menu's settings page shows the switch and drives main.gd through client_hud.gd
	var pm = m.client.pause if m.client != null else null
	_check(pm != null and pm.auto_quality_state.is_valid(), "pause menu has the Auto quality hook")
	if pm != null and pm.auto_quality_state.is_valid():
		_check(str(pm.auto_quality_state.call()) == "forced", "state forced while ?autoq=0 / --noautoq")
		pm.open(true, "settings")
		_check(pm._auto_sw.visible and pm._auto_sw.disabled and not pm._auto_sw.on, "forced: the switch shows off and greyed out")
		pm.close()
		m._gov_forced = 0
		pm.open(true, "settings")
		_check(pm._auto_sw.is_visible_in_tree() and not pm._auto_sw.disabled and pm._auto_sw.on, "settings page: Auto quality on")
		pm._auto_sw.pressed.emit()
		_check(not pm._auto_sw.on and not m.gov.enabled and m.save.settings["quality_auto"] == false, "pressing it turns the governor off and saves")
		pm._auto_sw.pressed.emit()
		_check(pm._auto_sw.on and m.gov.enabled and m.save.settings["quality_auto"] == true, "pressing it again turns it back on")
		pm.close()
		pm.open(true, "menu")
		_check(not pm._auto_sw.is_visible_in_tree(), "game menu page: the switch is on the settings page only")
		pm.close()
	m._gov_forced = -1
	# render size round trip: viewport stretch mode, same click mapping, then back
	var w: Window = root
	var mode0 := w.content_scale_mode
	var size0 := w.content_scale_size
	var fac0 := w.content_scale_factor
	w.size = Vector2i(1920, 1080)
	await process_frame
	var vr0 := w.get_visible_rect().size
	m._gov_res(true, true)
	await process_frame
	var vr1 := w.get_visible_rect().size
	_check(w.content_scale_mode == Window.CONTENT_SCALE_MODE_VIEWPORT, "floor: stretch mode viewport")
	_check(vr1.x < vr0.x and absf(vr1.x / vr1.y - vr0.x / vr0.y) < 0.02, "render size smaller, same aspect (%s -> %s)" % [vr0, vr1])
	var k := Vector2(w.size) / vr1
	_check(absf(k.x - k.y) < 0.01, "uniform scale to the window, so a click maps with one factor (%s)" % k)
	var tr := w.get_final_transform()
	var pt := Vector2(960, 540)
	_check((tr * (tr.affine_inverse() * pt)).distance_to(pt) < 0.01, "screen to canvas to screen round trip")
	m._gov_res(false, true)
	await process_frame
	_check(w.content_scale_mode == mode0 and w.content_scale_size == size0 and is_equal_approx(w.content_scale_factor, fac0), "reverted: mode, size and factor as before")
	_check(w.get_visible_rect().size.distance_to(vr0) < 1.0, "reverted: logical size as before (%s)" % w.get_visible_rect().size)
	print("QUALITY_GOVERNOR fails=", fails)
	quit(0 if fails == 0 else 1)
