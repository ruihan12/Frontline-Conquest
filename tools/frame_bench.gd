# Frame stats of a real World match (seed 5516) at a game speed: warm up `--warm` ticks, then let real frames
# run for `--secs` and print the main thread's ms per frame (process, sim, sim_wait, paint, ...), frame time and
# the ticks the sim managed. Compare the sim on a worker with `-- --nosimthread`, the CPU map with `--cpumap`.
#   xvfb-run -a -s "-screen 0 1280x720x24" godot --path . --rendering-driver opengl3 -s tools/frame_bench.gd -- [--warm=3000] [--secs=30] [--speed=5]
extends SceneTree

var m


func _initialize() -> void:
	var warm := 3000
	var secs := 30.0
	var speed := 5.0
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--warm="): warm = int(a.substr(7))
		elif a.begins_with("--secs="): secs = float(a.substr(7))
		elif a.begins_with("--speed="): speed = float(a.substr(8))
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	m = hs.m
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 40, 5e8)
	m.nations[m.PLAYER].troops = 1.0e7
	m._redraw_all()
	hs.step(warm)
	m._flush_paint()
	m._redraw_all()
	m.call("_focus_player", 1.0)
	m.spectating = true  # (the player may be gone by now: the match goes on, no end card)
	m.sim_paused = false
	m.set_speed_x(speed)
	for _i in 30: await process_frame
	m._pf.clear()
	var t0 := Time.get_ticks_msec()
	var tick0: int = m.sim_tick()
	while Time.get_ticks_msec() - t0 < int(secs * 1000.0):
		await process_frame
	var st = m.sim_thread
	var el := (Time.get_ticks_msec() - t0) / 1000.0
	print("FRAME_BENCH thread=%s gpu_map=%s speed=%.1f ticks/s=%.1f %s" % [str(st != null and st.active()), str(m._gpu_on()),
		speed, (m.sim_tick() - tick0) / el, m._pf_line()])
	quit(0)
