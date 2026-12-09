# ?perflog=1 (client/perf_log.gd): three minutes of play are sampled once a second and written out as a JSON log.
#   godot --headless --path . -s res://tests/test_perf_log.gd
extends SceneTree

var fails := 0

func _check(ok: bool, what: String) -> void:
	if not ok: fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)

func _initialize() -> void:
	_run()

func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	var PL = load("res://client/perf_log.gd")
	_check(not PL.enabled(), "off without ?perflog=1 / --perflog")
	PL._en = 1
	m.state = "play"
	m.sim_paused = false
	DirAccess.make_dir_recursive_absolute("user://perflog")
	var before := DirAccess.get_files_at("user://perflog").size()
	for i in 600:
		hs.step(1)
		for j in 18:
			PL.frame(m, 1.0 / 60.0)
	var after := DirAccess.get_files_at("user://perflog")
	_check(after.size() == before + 1, "one log file written after 180 s of play (%d -> %d)" % [before, after.size()])
	var newest := ""
	for f in after:
		if f > newest: newest = f
	var j = JSON.parse_string(FileAccess.get_file_as_string("user://perflog/" + newest))
	_check(j is Dictionary and j.has("header") and j.has("summary") and j.has("samples"), "it has header, summary and samples")
	_check(j.samples.size() >= 170, "about one sample a second (%d)" % j.samples.size())
	_check(float(j.summary.play_secs) >= 180.0 and int(j.summary.frames) >= 10000, "the summary counts the frames (%s)" % str(j.summary.frames))
	_check(j.samples[10].has("parts_ms") and j.samples[10].has("tps") and j.samples[10].has("draw_calls"), "a sample has parts, ticks per second and draw calls")
	var n := int(j.summary.frames)
	for i in 100: PL.frame(m, 1.0 / 60.0)
	_check(DirAccess.get_files_at("user://perflog").size() == after.size(), "only one log per page load")
	print("PERF_LOG_TEST " + ("PASS" if fails == 0 else "FAIL") + " fails=%d" % fails)
	quit(1 if fails > 0 else 0)
