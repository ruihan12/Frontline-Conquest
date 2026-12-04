# The game server starts its next match with _start_game (net/mp_host.gd start_match): nothing of the last match's
# capitals may be left in the spawn phase (owner report 2026-12-04: crowns on the "choose your start" screen).
#   godot --headless --path . -s res://tests/test_capital_next_match.gd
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
	hs.start(0, 0, Vector2(0.5, 0.38), 40, 5e7)
	_ok(m.capital_markers().size() > 1, "a match in play has crowns (%d)" % m.capital_markers().size())
	m.capital_knockouts[m.PLAYER] = true
	m._start_game()  # the next match: its spawn phase
	_ok(m.state == "pick", "the next match is choosing starts")
	_ok(m.capital_markers().is_empty(), "no crowns from the last match (%d)" % m.capital_markers().size())
	_ok(m.capital_knockouts.is_empty(), "nobody carries 'your capital fell' into it")
	print("CAPITAL_NEXT_MATCH ", "PASS" if fails == 0 else "FAIL", " fails=%d" % fails)
	quit(0 if fails == 0 else 1)
