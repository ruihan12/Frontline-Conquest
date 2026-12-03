# End screen in a team game (owner request 2026-12-01 "Port team copy now"): upstream GameOver._copy (c422466) has a
# team branch, "the team won, together", that the port lacked, so a team win read as one nation's win. Checks the
# victory / defeat / spectator ("MATCH OVER") copy, the time-limit kicker, that ELIMINATED keeps its own copy, that a
# free-for-all match is unchanged, and that a new match clears the winning team.
#   godot --headless --path . -s res://tests/test_team_end_copy.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	await process_frame
	await process_frame
	m.map_tab = 0; m.map_i = 0
	m.rng.seed = 20261201; seed(20261201)
	m._start_game()
	for _f in 3: await process_frame
	var spawn: int = m._find_spawn_tile(m.W / 2, m.H / 3)
	m._place_start(spawn)
	m.deploy_t = 0.0
	for _i in 30:
		await process_frame
		if m.state == "play": break
	m.set_speed(0)
	var c = m.client
	var over = c.over
	_check(over != null, "the end screen exists")
	# free-for-all first: no team copy
	var ffa: Dictionary = over._copy("result", 2, 0, Defs.OVER_DOMINATION, 600.0)
	_check(not str(ffa.sub).contains("team") and not str(ffa.sub).begins_with("The "), "free-for-all copy unchanged ('%s')" % ffa.sub)
	# make it a two-team game: the player and the even ids on Red, the rest on Blue; Red won
	m.team_mode = true
	m.team_names = ["Red", "Blue"]
	for id in range(1, m.nations.size()):
		m.nations[id]["team"] = 1 if (id == m.PLAYER or id % 2 == 0) else 2
	m.winner_team = 1
	var share: String = UITheme.fmt_pct(c.ctx.team_share(1))
	var v: Dictionary = over._copy("victory", m.PLAYER, 0, Defs.OVER_DOMINATION, 600.0)
	_check(v.title == "VICTORY" and v.sub == "Your team won with %s of the land." % share, "victory: '%s' / '%s'" % [v.title, v.sub])
	var vt: Dictionary = over._copy("victory", m.PLAYER, 0, Defs.OVER_TIME, 600.0)
	_check(vt.kicker == "TIME LIMIT REACHED" and vt.sub == "Time! Your team holds the most land with %s." % share, "victory on time: '%s' / '%s'" % [vt.kicker, vt.sub])
	m.winner_team = 2
	var share2: String = UITheme.fmt_pct(c.ctx.team_share(2))
	var d: Dictionary = over._copy("defeat", 3, 0, Defs.OVER_DOMINATION, 600.0)
	_check(d.title == "DEFEAT" and d.sub == "The Blue team won with %s of the land." % share2, "defeat: '%s' / '%s'" % [d.title, d.sub])
	var r: Dictionary = over._copy("result", 3, 0, Defs.OVER_DOMINATION, 600.0)
	_check(r.title == "MATCH OVER" and r.sub == "The Blue team won with %s of the land." % share2, "spectator: '%s' / '%s'" % [r.title, r.sub])
	var rt: Dictionary = over._copy("result", 3, 0, Defs.OVER_TIME, 600.0)
	_check(rt.kicker == "TIME LIMIT REACHED" and rt.title == "MATCH OVER" and rt.sub == "Time! The Blue team holds the most land with %s." % share2, "spectator on time: '%s' / '%s' / '%s'" % [rt.kicker, rt.title, rt.sub])
	m.team_names = ["Team 1", "Team 2"]
	var n: Dictionary = over._copy("defeat", 3, 0, Defs.OVER_DOMINATION, 600.0)
	_check(n.sub.begins_with("Team 2 won with "), "a numbered team has no 'The' ('%s')" % n.sub)
	var e: Dictionary = over._copy("eliminated", 3, 3, Defs.OVER_DOMINATION, 300.0)
	_check(e.title == "ELIMINATED", "eliminated keeps its own copy ('%s')" % e.title)
	m.team_mode = false
	m._start_game()
	_check(int(m.winner_team) == 0 and int(c.ctx.state.winner_team) == 0, "a new match clears the winning team")
	print("TEAM_END_COPY_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails > 0 else 0)
