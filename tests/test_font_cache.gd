# Map text keeps a bounded font cache (iPad 10 OOM, owner report 2026-11-29: texture memory 62 to 270 MB in about
# 6 minutes on World). Each size a font draws at keeps its own glyph textures; map names, gold pops and structure
# levels followed zoom and land smoothly and filled the cache with every size. They are now rasterised at
# UITheme.RASTER_PX sizes and scaled. A World match runs while the camera pinches in and out; the label font's
# size caches must stay within the raster ladder (names, plus troop lines at 0.6 of each).
#   godot --headless --path . -s res://tests/test_font_cache.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _sizes(ff: FontFile, wght: int) -> Dictionary:
	var out := {}
	var tag := TextServerManager.get_primary_interface().name_to_tag("wght")
	for c in ff.get_cache_count():
		var co: Dictionary = ff.get_variation_coordinates(c)
		if int(co.get(tag, -1)) != wght:
			continue
		for sz: Vector2i in ff.get_size_cache_list(c):
			out[sz.x] = true
	return out


func _run() -> void:
	# the ladder
	var prev := 0
	var mono := true
	for px in range(1, 400):
		var r := UITheme.raster_px(float(px) * 0.5)
		if r < prev: mono = false
		prev = r
	_check(mono, "raster_px never goes down as px grows")
	_check(UITheme.raster_px(173.0) == 100 and UITheme.raster_px(100.0) == 100, "raster_px caps at 100 (upstream TextSize)")
	_check(UITheme.raster_px(12.4) == 12 and UITheme.raster_px(57.0) == 56, "raster_px picks the nearest ladder size")
	var worst := 0.0
	var small_ok := true
	for i in range(20, 2000):
		var px := float(i) * 0.05
		var r := float(UITheme.raster_px(px))
		if px < 19.5:
			if int(r) != maxi(1, int(round(px))): small_ok = false
		elif px <= 100.0:
			worst = maxf(worst, absf(log(px / r)))
	_check(small_ok, "below 20 px the raster size is the rounded size, as before")
	_check(worst < log(1.06), "from 20 to 100 px the scale stays within 6 percent (worst %.1f%%)" % ((exp(worst) - 1.0) * 100.0))
	# a match with the camera pinching in and out
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	var m = hs.m
	for f in 10:
		hs.step(2)
		await process_frame
	var ff = UITheme._base_font
	var before: Dictionary = _sizes(ff, 700) if ff is FontFile else {}
	var z0: float = m.cam.zoom.x
	for f in 600:
		var z := z0 * pow(2.0, 2.0 * sin(float(f) * 0.05))
		m.cam.zoom = Vector2(z, z)
		hs.step(2)
		await process_frame
	_check(ff is FontFile, "the UI font is a FontFile")
	if ff is FontFile:
		var allowed := {}
		for r: int in UITheme.RASTER_PX:
			allowed[r] = true
			allowed[maxi(1, int(round(float(r) * NameLayer.TROOP_SIZE_MULT)))] = true
		var got := _sizes(ff, 700)
		var odd := []
		for s: int in got:
			if not allowed.has(s) and not before.has(s): odd.append(s)  # (sizes the HUD drew before the sweep are fixed)
		odd.sort()
		print("  sizes at weight 700: %d before the zoom sweep, %d after; new off the ladder: %s" % [before.size(), got.size(), str(odd)])
		_check(got.size() > before.size(), "the sweep drew map labels at new sizes")
		_check(odd.is_empty(), "every size the sweep added is on the raster ladder")
		_check(got.size() <= before.size() + allowed.size(), "weight 700 sizes stay bounded (%d)" % got.size())
	print("FONT_CACHE_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
