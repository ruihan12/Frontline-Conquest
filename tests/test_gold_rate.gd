# The gold rate label, as upstream (owner request 2026-11-28 "Match upstream"): Sim._economy_tick keeps
# o_bonus_rate = o_bonus_rate * 0.9 + (trade ship and train gold of the last second) * 0.1, once a second, and the
# HUD shows trunc(passive income + o_bonus_rate). Display only: gold itself is paid as before. Runs once with the
# Luau sim and once with NO_LUAU_SIM (the GDScript fallback).
#   godot --headless --path . -s res://tests/test_gold_rate.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


# runs _economy up to and through the next whole second (ticks_done % 10 == 0 after the tick)
func _to_second(m) -> void:
	m.ticks_done += 1
	m._economy(0.1)
	while m.ticks_done % 10 != 0:
		m.ticks_done += 1
		m._economy(0.1)


func _run() -> void:
	var fallback := OS.has_environment("NO_LUAU_SIM")
	var tag := "gdscript" if fallback else "luau"
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	await process_frame
	hs.step(20)
	var P: int = m.PLAYER
	var R: SimRules = m.sim_rules
	var passive: float = R.gold_per_tick(m.kind_of(P)) * 10.0 if m.nations[P].land > 0 else 0.0
	m.bonus_acc.clear(); m.bonus_rate.clear()
	_check(m.gold_rate(P) == floorf(passive), "%s: with no trade the rate is the passive income, truncated (%.2f)" % [tag, m.gold_rate(P)])
	# 1000 gold from a ship in one second: the rate is 100 after that second, then 90, 81
	var g0: float = m.nations[P].gold
	m.note_bonus(P, 1000.0)
	_check(m.nations[P].gold == g0, "%s: noting bonus gold doesn't pay it again" % tag)
	_to_second(m)
	_check(absf(float(m.bonus_rate.get(P, 0.0)) - 100.0) < 0.001, "%s: one second later the bonus rate is 100 (%.3f)" % [tag, float(m.bonus_rate.get(P, 0.0))])
	_check(m.gold_rate(P) == floorf(passive + 100.0), "%s: the label shows passive + bonus (%.2f)" % [tag, m.gold_rate(P)])
	_check(float(m.bonus_acc.get(P, 0.0)) == 0.0, "%s: the second's sum starts over" % tag)
	_to_second(m)
	_check(absf(float(m.bonus_rate.get(P, 0.0)) - 90.0) < 0.001, "%s: a quiet second takes it to 90 (%.3f)" % [tag, float(m.bonus_rate.get(P, 0.0))])
	_to_second(m)
	_check(absf(float(m.bonus_rate.get(P, 0.0)) - 81.0) < 0.001, "%s: and then 81" % tag)
	# a multiplayer client runs no sim: the host sends the rate with the nation numbers
	var pkt: PackedByteArray = NetRep.encode_nations(m, 1)
	m.bonus_rate.clear()
	NetRep.apply_nations(m, pkt)
	_check(absf(float(m.bonus_rate.get(P, 0.0)) - 81.0) < 0.001, "%s: the nation packet carries the bonus rate to a client" % tag)
	# a trade ship that arrives at an unowned port: its owner is paid once and that counts once
	var owner_ship: int = P
	m.bonus_acc.clear()
	var o0: float = m.nations[owner_ship].gold
	m.traders.append({"o": owner_ship, "d": 0.0, "cum": PackedFloat32Array([0.0, 0.0001]), "dst": {"tile": 0, "o": 0, "k": 1}, "gold": 250.0})
	m._tick_trade(0.1)
	_check(absf(m.nations[owner_ship].gold - (o0 + 250.0)) < 0.001, "%s: the arriving ship paid 250 (%.2f)" % [tag, m.nations[owner_ship].gold - o0])
	_check(absf(float(m.bonus_acc.get(owner_ship, 0.0)) - 250.0) < 0.001, "%s: and the 250 counts toward the bonus rate" % tag)
	# a real run: trade and trains feed the rate somewhere on the map
	m.bonus_acc.clear(); m.bonus_rate.clear()
	hs.step(1500)
	var any := false
	for id in range(1, m.nations.size()):
		if float(m.bonus_rate.get(id, 0.0)) > 0.0:
			any = true
	_check(any, "%s: after 150 s of play some nation has a bonus rate" % tag)
	if not fallback:
		_check(m.luau_link != null and m.luau_link.on, "luau: the Luau sim was on")
	_finish(fallback)


func _finish(fallback: bool) -> void:
	if not fallback:
		OS.set_environment("NO_LUAU_SIM", "1")
		var out := []
		var rc := OS.execute(OS.get_executable_path(), ["--headless", "--path", ProjectSettings.globalize_path("res://"), "-s", "res://tests/test_gold_rate.gd"], out, true)
		var text := "\n".join(out)
		for line in text.split("\n"):
			if line.begins_with("  ok") or line.begins_with("  FAIL"):
				print(line)
		_check(rc == 0 and text.find("GOLD_RATE_TEST PASS") >= 0, "the GDScript fallback run passes (rc %d)" % rc)
	print("GOLD_RATE_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
