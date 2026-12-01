class_name SimThread
extends RefCounted
## Runs the sim's ticks (main.gd _sim_ticks_run: attacks, AI, economy, arsenal, ships, trains, Luau sync) on a
## worker thread while the main thread draws the frame, so the two overlap instead of adding up.
##   _process: tick_acc grows as before, then request(budget) instead of running the ticks;
##   RenderingServer.frame_pre_draw (main thread, the frame's draw starts): the worker starts;
##   the next physics_frame / process_frame / window input (main thread): join() waits for it first.
## So nothing else touches the sim while the worker runs: input, physics, _process, timers, tweens and _draw
## all come after a join, and the sim runs the same ticks in the same order as on the main thread (same
## results, tests/sim_hash.gd). What the sim does to nodes from the worker (sounds, effects, labels) has to go
## through call_deferred; the engine's thread guards print an error for any that doesn't.
## Off: headless, one core, online (a host replicates every tick, a viewer has no sim), --nosimthread or
## ?simthread=0 on the web.

var g  # main.gd
var enabled := false
var _want := false
var _budget := 0
var _task := -1
var _t_kick := 0
## how long the main thread stays away (frame_pre_draw to the next join), smoothed: the worker's budget
var _window_ema := 0.0
## worker runs started (profiling / tests)
var runs := 0
## µs the main thread waited in join() (profiling)
var wait_us := 0


## True on the sim's worker thread (or any thread but the main one): node work has to be deferred there.
static func off_main() -> bool:
	return OS.get_thread_caller_id() != OS.get_main_thread_id()


func _init(main) -> void:
	g = main
	enabled = _decide()
	if not enabled:
		print("Sim thread: off")
		return
	print("Sim thread: on (%d cores)" % OS.get_processor_count())
	RenderingServer.frame_pre_draw.connect(_kick)
	var tree: SceneTree = g.get_tree()
	tree.physics_frame.connect(join)
	tree.process_frame.connect(join)
	tree.root.window_input.connect(func(_e: InputEvent) -> void: join())
	g.tree_exiting.connect(join)


func _decide() -> bool:
	if DisplayServer.get_name() == "headless": return false
	if OS.get_processor_count() < 2: return false
	if "--nosimthread" in OS.get_cmdline_user_args(): return false
	if OS.has_environment("NO_SIM_THREAD"): return false
	if OS.has_feature("web"):
		var q := str(JavaScriptBridge.eval("new URLSearchParams(location.search).get('simthread')||''", true))
		if q == "0": return false
	return true


## True when this frame's ticks should go to the worker.
func active() -> bool:
	return enabled and g.net_host == null and not g.net_remote and not g.net_dedicated


## The ticks of this frame, to run when the draw starts. `budget_us` is the main-thread budget
## (game/map.gd _sim_frame_budget_us); on the worker the sim may also use most of the time the main thread is
## busy drawing anyway, so at a high game speed it keeps up instead of being held to 40% of the frame.
func request(budget_us: int) -> void:
	_want = true
	var cap := 16000 if OS.has_feature("web") else 30000
	_budget = maxi(budget_us, mini(int(_window_ema * 0.85), cap))


func _kick() -> void:
	if not _want or _task >= 0:
		return
	_want = false
	runs += 1
	_t_kick = Time.get_ticks_usec()
	g.ally_card_vis = g.ally_card != null and g.ally_card.visible  # (sim/ai.gd reads it on the worker)
	_task = WorkerThreadPool.add_task(_run, true, "sim ticks")


func _run() -> void:
	g._sim_ticks_run(_budget)


## Waits for the worker (main thread). Safe to call any time.
func join() -> void:
	if _task < 0:
		return
	var t0 := Time.get_ticks_usec()
	_window_ema = lerpf(_window_ema, float(clampi(t0 - _t_kick, 0, 100000)), 0.1)
	WorkerThreadPool.wait_for_task_completion(_task)
	_task = -1
	wait_us += Time.get_ticks_usec() - t0
	g._pf_add("sim_wait", Time.get_ticks_usec() - t0)
