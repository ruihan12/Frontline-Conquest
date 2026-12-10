## Performance log (owner request 2026-12-09, for the slow-machine project: "make it auto download the logs after 3 mins of playing").
## Off unless the page has ?perflog=1 (or the game runs with --perflog). It counts the time a match is being played (not the title
## screen's demo, not while paused); once per second it writes down the frame times, ticks per second, where the frame's time went
## (the same sums as ?webprof), draw calls, memory and the game's size; after PLAY_SECS of play it adds a summary and downloads
## the whole thing as frontline-perf-<version>-<time>.json (a web page) or writes it to user://perflog/. One log per page load.
## Fed by main.gd _process (PerfLog.frame). Reads the game, never changes it.
extends RefCounted

const PLAY_SECS := 180.0
const BuildInfoC = preload("res://net/build_info.gd")
const FRAME_KEYS := ["process", "sim", "sim_wait", "atk", "ai", "eco", "missiles", "fx", "boats", "paint", "draw", "wfx", "hud", "names", "names_place", "fronts", "fxl", "ranges", "fallout", "uploads", "cam_paint", "alliances", "client_proc", "anim_ui", "hud_proc"]
static var _en := -1
static var _done := false
static var _play_s := 0.0
static var _acc := 0.0
static var _dts := PackedFloat64Array()
static var _all := PackedFloat64Array()
static var _samples: Array = []
static var _head := {}
static var _last_tick := -1
static var _last_pf := {}


static func enabled() -> bool:
	if _en < 0:
		var on: bool = "--perflog" in OS.get_cmdline_user_args() or OS.get_environment("FRONTLINE_PERFLOG") == "1"
		if not on and OS.has_feature("web"):
			on = bool(JavaScriptBridge.eval("String(window.location.search||'').indexOf('perflog=1')>=0", true))
		_en = 1 if on else 0
	return _en == 1


static func _js(expr: String, fallback = null):
	if not OS.has_feature("web"):
		return fallback
	var v = JavaScriptBridge.eval("(function(){try{return " + expr + "}catch(e){return null}})()", true)
	return fallback if v == null else v


static func _header(g) -> Dictionary:
	var hd := {
		"v": 1, "game": "frontline-conquest", "build": BuildInfoC.VERSION, "started": Time.get_datetime_string_from_system(true) + "Z",
		"web": OS.has_feature("web"), "threads": OS.has_feature("threads"), "cores": OS.get_processor_count(),
		"gpu": RenderingServer.get_video_adapter_name(), "gpu_vendor": RenderingServer.get_video_adapter_vendor(),
		"renderer": str(ProjectSettings.get_setting("rendering/renderer/rendering_method", "")),
		"window": [DisplayServer.window_get_size().x, DisplayServer.window_get_size().y],
		"sim_luau": g.sim_atk != null and g.sim_atk._L(), "sim_thread": g.sim_thread != null and g.sim_thread.active(),
		"online": bool(g.net_remote), "map": str(g.MAPS[g.map_i][0]) if g.map_i >= 0 and g.map_i < g.MAPS.size() else "",
		"auto_quality": g.gov != null,
		"ua": _js("navigator.userAgent", ""), "hw_threads": _js("navigator.hardwareConcurrency", 0),
		"device_memory_gb": _js("navigator.deviceMemory||0", 0), "dpr": _js("window.devicePixelRatio", 1.0),
		"inner": _js("[window.innerWidth,window.innerHeight]", []), "query": _js("String(window.location.search||'')", ""),
		"gl": _js("(function(){var c=document.createElement('canvas'),x=c.getContext('webgl2');if(!x)return '';var e=x.getExtension('WEBGL_debug_renderer_info');return e?x.getParameter(e.UNMASKED_RENDERER_WEBGL):x.getParameter(x.RENDERER)})()", ""),
	}
	return hd


## Called every frame from main.gd _process with that frame's real dt.
static func frame(g, dt: float) -> void:
	if _done or not enabled():
		return
	if g.state != "play" or g.sim_paused or (g.has_method("_attract_active") and g._attract_active()) or g._loading:
		return
	if _head.is_empty():
		_head = _header(g)
		_last_tick = int(g.sim_atk.tick) if g.sim_atk != null else 0
		_last_pf = g._pf.duplicate()
		print("[perflog] recording ", int(PLAY_SECS), " s of play")
		g.notify("Perf log recording: play for 3 minutes and it downloads itself", "info")
	_play_s += dt
	_acc += dt
	_dts.append(dt)
	_all.append(dt)
	if _acc >= 1.0:
		_sample(g)
	if _play_s >= PLAY_SECS:
		_finish(g)


static func _sample(g) -> void:
	var n := _dts.size()
	var sorted := _dts.duplicate()
	sorted.sort()
	var sum := 0.0
	for d in _dts:
		sum += d
	var s := {"t": snappedf(_play_s, 0.01), "frames": n, "fps": Engine.get_frames_per_second(),
		"ms_avg": snappedf(sum / maxf(1.0, n) * 1000.0, 0.1), "ms_p95": snappedf(sorted[mini(n - 1, int(n * 0.95))] * 1000.0, 0.1) if n > 0 else 0.0, "ms_max": snappedf(sorted[n - 1] * 1000.0, 0.1) if n > 0 else 0.0}
	var tick: int = int(g.sim_atk.tick) if g.sim_atk != null else 0
	s["tick"] = tick
	s["tps"] = snappedf(float(tick - _last_tick) / maxf(0.001, _acc), 0.1)
	_last_tick = tick
	var cur: Dictionary = g._pf
	if float(cur.get("frames", 0.0)) < float(_last_pf.get("frames", 0.0)):
		_last_pf = {}  # ?webprof printed and cleared the sums
	var df: float = maxf(1.0, float(cur.get("frames", 0.0)) - float(_last_pf.get("frames", 0.0)))
	var parts := {}
	for k in FRAME_KEYS:
		if cur.has(k):
			parts[k] = snappedf((float(cur[k]) - float(_last_pf.get(k, 0.0))) / df / 1000.0, 0.01)
	s["parts_ms"] = parts
	_last_pf = cur.duplicate()
	s["draw_calls"] = int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME))
	s["objects_drawn"] = int(Performance.get_monitor(Performance.RENDER_TOTAL_OBJECTS_IN_FRAME))
	s["vram_mb"] = snappedf(float(Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED)) / 1048576.0, 0.1)
	s["mem_mb"] = snappedf(float(OS.get_static_memory_usage()) / 1048576.0, 0.1)
	s["nodes"] = int(Performance.get_monitor(Performance.OBJECT_NODE_COUNT))
	s["js_heap_mb"] = snappedf(float(_js("performance.memory?performance.memory.usedJSHeapSize/1048576:0", 0.0)), 0.1)
	s["speed"] = float(g.sim_speed)
	s["zoom"] = snappedf(float(g.cam.zoom.x), 0.001) if g.cam != null else 0.0
	s["gov_level"] = int(g.gov.level) if g.gov != null else -1
	s["alive"] = int(g.nations.filter(func(nn): return nn is Dictionary and nn.get("alive", false)).size()) if g.nations != null else 0
	s["structs"] = g.structs.size()
	s["missiles"] = g.missiles.size()
	s["boats"] = g.boats.size()
	_samples.append(s)
	_dts.clear()
	_acc = 0.0


static func _pct(sorted: PackedFloat64Array, p: float) -> float:
	return sorted[mini(sorted.size() - 1, int(sorted.size() * p))] * 1000.0 if sorted.size() > 0 else 0.0


static func _finish(g) -> void:
	_done = true
	var sorted := _all.duplicate()
	sorted.sort()
	var sum := 0.0
	var over := [0, 0, 0]
	for d in _all:
		sum += d
		if d > 0.0167: over[0] += 1
		if d > 0.0333: over[1] += 1
		if d > 0.05: over[2] += 1
	var tps := 0.0
	var parts := {}
	for s in _samples:
		tps += float(s.tps)
		for k in s.parts_ms:
			parts[k] = float(parts.get(k, 0.0)) + float(s.parts_ms[k])
	var n_s := maxf(1.0, _samples.size())
	for k in parts:
		parts[k] = snappedf(float(parts[k]) / n_s, 0.01)
	var n := maxf(1.0, _all.size())
	var summary := {"play_secs": snappedf(_play_s, 0.1), "frames": _all.size(), "fps_avg": snappedf(n / maxf(0.001, sum), 0.1),
		"ms_avg": snappedf(sum / n * 1000.0, 0.1), "ms_p50": snappedf(_pct(sorted, 0.5), 0.1), "ms_p95": snappedf(_pct(sorted, 0.95), 0.1),
		"ms_p99": snappedf(_pct(sorted, 0.99), 0.1), "ms_max": snappedf(_pct(sorted, 0.9999), 0.1),
		"frames_over_16_7ms_pct": snappedf(over[0] * 100.0 / n, 0.1), "frames_over_33ms_pct": snappedf(over[1] * 100.0 / n, 0.1),
		"frames_over_50ms_pct": snappedf(over[2] * 100.0 / n, 0.1), "ticks_per_sec_avg": snappedf(tps / n_s, 0.1), "parts_ms_avg": parts}
	_head["ended"] = Time.get_datetime_string_from_system(true) + "Z"
	var text := JSON.stringify({"header": _head, "summary": summary, "samples": _samples}, "\t")
	var stamp: String = str(_head.started).replace(":", "-")
	var name := "frontline-perf-%s-%s.json" % [BuildInfoC.VERSION, stamp]
	if OS.has_feature("web"):
		var js := "(function(t,n){try{var b=new Blob([t],{type:'application/json'}),u=URL.createObjectURL(b),l=document.createElement('a');l.href=u;l.download=n;document.body.appendChild(l);l.click();l.remove();}catch(e){}console.log('[perflog] saved '+n);})(%s,%s)" % [JSON.stringify(text), JSON.stringify(name)]
		JavaScriptBridge.eval(js, true)
	else:
		DirAccess.make_dir_recursive_absolute("user://perflog")
		var f := FileAccess.open("user://perflog/" + name, FileAccess.WRITE)
		if f != null:
			f.store_string(text)
			f.close()
	print("[perflog] saved ", name, " fps_avg=", summary.fps_avg, " p95=", summary.ms_p95, " tps=", summary.ticks_per_sec_avg)
	g.notify("Perf log saved: %s" % name, "good")
