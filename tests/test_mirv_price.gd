# CUSTOM (owner 2026-12-04): a MIRV raises only its buyer's next MIRV price (upstream: everyone's), and an online
# viewer sees its own price go up.   godot --headless --path . -s res://tests/test_mirv_price.gd
extends SceneTree

var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	var R = load("res://sim/rules.gd")
	var st: int = hs.start(0, 0, Vector2(0.5, 0.38), 40, 1e12)
	var me: int = m.PLAYER
	var other := me + 1
	var K := 9  # Kind: MIRV (SimRules.NUKE_KIND_OF)
	var base: float = R.NUKE_COST[R.N_MIRV]
	_ok(m.nuke_cost(K, me) == base and m.nuke_cost(K, other) == base, "both start at the base price")
	m.count_mirv(me)
	_ok(m.nuke_cost(K, me) == base + R.MIRV_COST_STEP, "my next MIRV costs one step more")
	_ok(m.nuke_cost(K) == base + R.MIRV_COST_STEP, "the HUD's price (no buyer named) is mine")
	_ok(m.nuke_cost(K, other) == base, "nobody else's price moved")
	_ok(m.mirvs_launched == 1, "the aim card counts my own launches")
	m.count_mirv(other); m.count_mirv(other)
	_ok(m.mirvs_of(other) == 2 and m.mirvs_of(me) == 1, "counted per buyer")
	m._start_game()
	_ok(m.mirvs_of(me) == 0, "a new match starts at the base price")
	print("MIRV_PRICE_TEST ", "PASS" if fails == 0 else "FAIL", " fails=%d" % fails)
	quit(0 if fails == 0 else 1)
