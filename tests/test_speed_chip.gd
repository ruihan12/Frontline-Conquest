# The GAME SPEED chip is for solo play: online the server sets the speed, so it is hidden.
#   godot --headless --path . -s res://tests/test_speed_chip.gd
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
	_ok(m.hud != null and m.speed_panel != null, "the HUD has a speed chip")
	if m.hud != null and m.speed_panel != null:
		m.hud.process(0.1)
		_ok(m.speed_panel.visible, "solo: shown")
		m.net_remote = true
		m.hud.process(0.1)
		_ok(not m.speed_panel.visible, "online viewer: hidden")
		m.net_remote = false
		m.hud.process(0.1)
		_ok(m.speed_panel.visible, "back to solo: shown again")
	print("SPEED_CHIP_TEST ", "PASS" if fails == 0 else "FAIL", " fails=%d" % fails)
	quit(0 if fails == 0 else 1)
