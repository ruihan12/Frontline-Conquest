# A nuke's drawn position never runs ahead and snaps back (owner report 2026-12-09, jitter in solo): sim_atk.tick counts a tick
# that has begun, so a tick in progress must not add its whole tick again (game/nukes.gd missile_frac, unit_layer.gd nuke_fracs).
#   godot --headless --path . -s res://tests/test_nuke_smooth.gd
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
	var ms := {"lt": 100, "ft": 1000}
	var seq := [[200, 0, 0.060], [200, 0, 0.098], [201, 1, 0.002], [201, 1, 0.040], [201, 0, 0.050], [201, 0, 0.090], [202, 1, 0.001]]
	var last := -1.0
	var worst := 0.0
	for s in seq:
		m.sim_atk.tick = s[0]; m._tick_stage = s[1]; m.tick_acc = s[2]
		var f: float = m.missile_frac(ms) * 1000.0
		print("  tick %d stage %d acc %.3f -> %.3f ticks flown" % [s[0], s[1], s[2], f])
		if last >= 0.0:
			worst = maxf(worst, absf(f - last))
			_check(f >= last - 1e-6, "never backwards (%.3f -> %.3f)" % [last, f])
		last = f
	_check(worst < 0.6, "no jump of a whole tick (worst step %.3f)" % worst)
	print("NUKE_SMOOTH_TEST " + ("PASS" if fails == 0 else "FAIL") + " fails=%d" % fails)
	quit(1 if fails > 0 else 0)
