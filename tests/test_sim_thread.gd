# The sim's ticks on a worker thread (game/sim_thread.gd) give the same match as on the main thread:
# main.gd _sim_ticks_run runs on WorkerThreadPool a few ticks per frame, the main thread waits between frames
# (as SimThread.join does), and the owner hash after 6000 ticks must be tests/sim_hash.gd's baseline.
#   godot --headless --path . -s tests/test_sim_thread.gd -- [--ticks=6000] [--expect=1645364235]
extends SceneTree

var fails := 0


func _initialize() -> void:
	_run()


func _check(ok: bool, what: String) -> void:
	if ok: print("  ok   ", what)
	else:
		fails += 1
		print("  FAIL ", what)


func _run() -> void:
	var ticks := 6000
	var expect := 1645364235  # v1.2.3.4: a fallen capital's structures go to the conqueror (owner 2026-12-19), was 2865149703; v1.2 + fixes (owner approved 2026-12-08; outposts 4.5, bunker levels, level ranges, capital immunity); v1.2 was 2964059465, capitals v1.1 2201680604
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--ticks="): ticks = int(a.substr(8))
		if a.begins_with("--expect="): expect = int(a.substr(9))
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	m.peace = 0.0
	var on_worker := [false]
	var probe := func() -> void: on_worker[0] = SimThread.off_main()
	WorkerThreadPool.wait_for_task_completion(WorkerThreadPool.add_task(probe))
	_check(on_worker[0], "SimThread.off_main() is true on a worker")
	_check(not SimThread.off_main(), "and false on the main thread")
	var t0 := Time.get_ticks_usec()
	var frames := 0
	# 0.7 s of game time per frame (7 ticks) with a 3 ms budget: ticks split across frames like the real loop
	while m.sim_tick() < ticks:
		var left: int = ticks - m.sim_tick()
		m.tick_acc += 0.1 * mini(7, left) + 0.0001
		var budget := 3000
		var task := WorkerThreadPool.add_task(func() -> void: m._sim_ticks_run(budget))
		WorkerThreadPool.wait_for_task_completion(task)
		frames += 1
		while m._tick_stage != 0:  # finish a tick a slice left open before counting
			task = WorkerThreadPool.add_task(func() -> void: m._sim_ticks_run(budget))
			WorkerThreadPool.wait_for_task_completion(task)
		m.tick_acc = 0.0
		if frames % 100 == 0: await process_frame
	var h: int = hash(m.owner_map)
	print("SIM_THREAD ticks=%d frames=%d owner=%d ms=%.0f" % [m.sim_tick(), frames, h, (Time.get_ticks_usec() - t0) / 1000.0])
	_check(m.sim_tick() == ticks, "ran %d ticks" % ticks)
	_check(h == expect, "owner hash %d == %d" % [h, expect])
	print("SIM_THREAD fails=", fails)
	quit(0 if fails == 0 else 1)
