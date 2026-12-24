extends SceneTree
# A nuke's blast destroys the ruins (a fallen nation's unclaimed structures) in its outer radius, and only those
# (owner 2026-12-24, "unclaimed abandoned structures cannot be destroyed by nukes"). game/economy.gd _blast_ruins.
var fails := 0
func _check(ok: bool, what: String) -> void:
	if not ok: fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)
func _initialize() -> void:
	call_deferred("_run")
func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	var home: int = hs.start(0, 0, Vector2(0.30, 0.38), 40, 5e12)
	hs.step(20)
	var c := Vector2(m.W * 0.5 + 0.5, m.H * 0.5 + 0.5)
	var ct: int = int(c.y) * int(m.W) + int(c.x)
	var inT: int = ct + 3
	var outT: int = ct + 100
	m.ruins[inT] = [0, 1]
	m.ruins[outT] = [0, 1]
	m.detonate(m.PLAYER, c, 30.0 / m.sim_rules.k_lin, 1.0, SimRules.N_ATOM)
	_check(not m.ruins.has(inT), "the ruin 3 tiles from the blast is gone")
	_check(m.ruins.has(outT), "the ruin 100 tiles away stays")
	print("RUIN_BLAST %s (%d failures)" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(fails)
