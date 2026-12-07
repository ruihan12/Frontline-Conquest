# ?singlelog=1 / --singlelog / FRONTLINE_SINGLELOG=1: a solo game is written down (start, orders with ticks, result).
#   FRONTLINE_SINGLELOG=1 godot --headless --path . -s res://tests/test_solo_log.gd
extends SceneTree

const SoloLog = preload("res://client/solo_log.gd")
var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _init() -> void:
	OS.set_environment("NO_CAPITALS", "1")
	for f in DirAccess.get_files_at("user://singlelog") if DirAccess.dir_exists_absolute("user://singlelog") else PackedStringArray():
		DirAccess.remove_absolute("user://singlelog/" + f)
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	OS.set_environment("FRONTLINE_SINGLELOG", "0")
	SoloLog.intent(m, {"type": "spawn", "tile": 5})
	_ok(not SoloLog.active(), "off by default: nothing is logged")
	OS.set_environment("FRONTLINE_SINGLELOG", "1")
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	SoloLog.intent(m, {"type": "spawn", "tile": 5})
	_ok(SoloLog.active(), "on with the flag: the first order opens the log")
	hs.step(30)
	SoloLog.intent(m, {"type": "attack", "tile": 9, "ratio": 0.3})
	_ok(int(SoloLog._log.events.size()) == 2 and int(SoloLog._log.events[1].tick) > int(SoloLog._log.events[0].tick), "orders are kept with their ticks")
	SoloLog.finish(m, true)
	_ok(not SoloLog.active(), "the log closes at the end")
	var files := DirAccess.get_files_at("user://singlelog")
	_ok(files.size() == 1, "one file kept (%s)" % str(files))
	if files.size() == 1:
		var d = JSON.parse_string(FileAccess.get_file_as_string("user://singlelog/" + files[0]))
		_ok(d is Dictionary and d.events.size() == 2 and d.result.win == true and d.has("rng_state") and d.has("map_i"), "it holds the start, the orders and the result")
		_ok(int(d.events[1].intent.tile) == 9, "with the order's content")
	print("SOLO_LOG ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails else 0)
