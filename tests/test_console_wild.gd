# Console wildcards, kill and the new two-tab screen.   godot --headless --path . -s res://tests/test_console_wild.gd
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
	hs.start(0, 0, Vector2(0.5, 0.38), 30, 1000.0)
	var me: int = m.PLAYER
	var all: Array = m.console_targets(me, "*")
	var others: Array = m.console_targets(me, "@others")
	var tribes: Array = m.console_targets(me, "@tribes")
	var ai: Array = m.console_targets(me, "@ai")
	_ok(all.size() == others.size() + 1 and me in all and not me in others, "* and @others (%d / %d)" % [all.size(), others.size()])
	_ok(tribes.size() > 0 and ai.size() > 0 and m.console_targets(me, "@humans") == [me], "@tribes %d, @ai %d, @humans" % [tribes.size(), ai.size()])
	var mine: float = m.nations[me].gold
	var a: int = ai[0]
	var was: float = m.nations[a].gold
	var out: String = m.console_run(me, "gold +5000 @ai".split(" "), -1)
	_ok(is_equal_approx(m.nations[a].gold, was + 5000.0) and m.nations[me].gold == mine, "gold +5000 @ai: %s" % out)
	m.console_run(me, ("gold 777 #%d" % a).split(" "), -1)
	_ok(m.nations[a].gold == 777.0, "#id targets one nation")
	m.console_run(me, "god *".split(" "), -1)
	_ok(m.con_on(a, "god"), "god *")
	_ok(m.console_run(me, "kill".split(" "), -1).begins_with("Usage"), "kill alone explains itself")
	m.console_run(me, "kill @tribes".split(" "), -1)
	hs.step(2)
	var left := 0
	for id in tribes:
		if int(m.nations[id].land) > 0: left += 1
	_ok(left == 0 and m.nations[me].alive, "kill @tribes leaves no tribe land (%d left)" % left)
	# the screen: both tabs, and the buttons run commands
	var log: RichTextLabel = m.console_log
	_ok(log != null and m.console_players != null and m.console_in != null, "terminal and players tabs exist")
	m.console_players.refresh()
	was = m.nations[a].gold
	m.console_players._select("#%d" % a)
	m.console_players._gold.text = "100"
	m.console_players._run("gold +%s %s" % [m.console_players._gold.text, m.console_players.target])
	_ok(is_equal_approx(m.nations[a].gold, was + 100.0), "the Players tab edits the picked nation")
	m.progress_sync = null
	m.run_console_cmd("stars +5 *")
	_ok(log.get_parsed_text().contains("Not signed in: saved accounts"), "account wildcards need a signed-in owner")
	m.console_in.text = "ki"
	m._console_complete()
	_ok(m.console_in.text == "kill ", "Tab completes a command")
	print("CONSOLE_WILD_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails > 0 else 0)
