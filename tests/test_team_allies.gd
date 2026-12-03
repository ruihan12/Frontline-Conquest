# Teammates are not allies (owner report 2026-12-02, "wrong wording / team game"; upstream SimState.allied /
# has_alliance / same_team, SimNukes.launch_nuke and _break_nuked_alliances, UIRules radial): a teammate has
# no alliance to betray, a bomb aimed at their land says "teammate", a launch never ends a team, and the aim
# card refuses an ally's or teammate's land (the blast may still reach them). Host plus viewers over pipes.
#   godot --headless --path . -s res://tests/test_team_allies.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _has_note(m, part: String) -> bool:
	for n in m.notes:
		if str(n.text).contains(part):
			return true
	return false

func _texts(m) -> String:
	var out: Array[String] = []
	for n in m.notes:
		out.append(str(n.text))
	return " | ".join(out)

func _tile_of(m, id: int) -> int:
	for t in m.owner_map.size():
		if int(m.owner_map[t]) == id:
			return t
	return -1

func _ids(items: Array) -> Array:
	var out := []
	for it in items:
		out.append(str(it.id))
	return out

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var vs := []
	for i in 4:
		vs.append(load("res://sim/headless_sim.gd").new(self))
	await hs.ready_async()
	for v in vs: await v.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.max_humans = 4
	host.team_game = true
	host.team_expected = 4
	host.team_force = "Duos"
	host.start_match(0, 0, 0, 1)
	var cl := []
	for i in 4:
		var c := Client.new(vs[i].m, func(pkt: PackedByteArray) -> void: host.on_message(i + 1, pkt))
		clients[i + 1] = c
		cl.append(c)
	for i in 4:
		cl[i].join("P%d" % i)
	var g = hs.m
	_ok(host.teams_ready and g.team_mode, "team game made (%s)" % host.team_config)
	var a: int = host.peers[1].nid
	var mate := -1
	var foe := -1
	for p in host.peers.values():
		if p.nid == a: continue
		if g.same_team(a, p.nid): mate = p.nid
		elif foe < 0: foe = p.nid
	_ok(mate > 0 and foe > 0, "Duos: a teammate and an opponent")
	# spawn everybody apart
	var spots := [Vector2(0.30, 0.35), Vector2(0.36, 0.35), Vector2(0.60, 0.45), Vector2(0.66, 0.45)]
	var k := 0
	for pk in host.peers:
		var nid: int = host.peers[pk].nid
		var at: Vector2 = spots[0 if nid == a else (1 if nid == mate else (2 if nid == foe else 3))]
		var t: int = g._find_spawn_tile(int(g.W * at.x), int(g.H * at.y))
		clients[pk].send_intent({"type": "spawn", "tile": t})
		k += 1
	g.state = "play"; g.deploy_t = 0.0; g.peace = 0.0
	g.begin_shields()
	hs.step(10)
	for id in [a, mate, foe]:
		g._claim_blob(id, _tile_of(g, id), 25)
	g.form_alliance(a, foe)  # a real alliance across the teams, to compare
	hs.step(5)

	# --- the sim (host)
	_ok(g.allied(a, mate) and not g.has_alliance(a, mate), "a teammate is friendly but has no alliance")
	_ok(g.allied(a, foe) and g.has_alliance(a, foe), "an ally has an alliance")
	var mt := _tile_of(g, mate)
	var ft := _tile_of(g, foe)
	g.nations[a].gold = 1.0e9
	host.peers[1].note_budget = 6.0
	vs[0].m.notes.clear()
	_ok(not g.launch_nuke(a, 7, mt), "no bomb on a teammate's land")
	hs.step(1)
	_ok(_has_note(vs[0].m, "You can't nuke a teammate") and not _has_note(vs[0].m, "You can't nuke an ally"), "the refusal says teammate (%s)" % _texts(vs[0].m))
	host.peers[1].note_budget = 6.0
	vs[0].m.notes.clear()
	_ok(not g.launch_nuke(a, 7, ft), "no bomb on an ally's land")
	hs.step(1)
	_ok(_has_note(vs[0].m, "You can't nuke an ally"), "the refusal says ally (%s)" % _texts(vs[0].m))
	# a blast over a teammate's land never ends the team; over an ally's it ends the alliance (upstream)
	var r: float = 40.0
	var broke: Array = g.sim_ars.break_nuked_alliances(a, g._tc(mt, g.W), r, SimRules.N_HYDROGEN)
	_ok(not broke.has(mate) and g.allied(a, mate), "a blast over a teammate ends nothing (%s)" % str(broke))
	host.peers[1].note_budget = 6.0
	host.peers[3 if host.peers[3].nid == foe else (2 if host.peers[2].nid == foe else 4)].note_budget = 6.0
	vs[0].m.notes.clear()
	broke = g.sim_ars.break_nuked_alliances(a, g._tc(ft, g.W), r, SimRules.N_HYDROGEN)
	hs.step(1)
	_ok(broke.has(foe) and not g.has_alliance(a, foe), "a blast over an ally ends the alliance (%s)" % str(broke))
	_ok(not _has_note(vs[0].m, "launch ended the alliance"), "no port-only launch note (%s)" % _texts(vs[0].m))
	g.form_alliance(a, foe)
	hs.step(3)

	# --- the viewer of `a` (its own nation is 1)
	for _f in 3: await process_frame  # (the HUD's process sets the match mode)
	var vm = vs[0].m
	var ctx = vm.client.ctx
	var s = ctx.state
	var vmate := -1
	var vfoe := -1
	for id in range(2, vm.nations.size()):
		if s.same_team(1, id) and int(vm.nations[id].land) > 0: vmate = id
		elif s.are_allies(1, id) and int(vm.nations[id].land) > 0: vfoe = id
	_ok(ctx.alive_player() and not ctx.needs_spawn(), "viewer is playing")
	_ok(vmate > 0 and vfoe > 0, "viewer sees its teammate and its ally (%d, %d)" % [vmate, vfoe])
	_ok(not s.has_alliance(1, vmate) and s.alliance_info(1, vmate) == null, "viewer: no alliance with the teammate")
	_ok(s.has_alliance(1, vfoe), "viewer: an alliance with the ally")
	var vmt := _tile_of(vm, vmate)
	var vft := _tile_of(vm, vfoe)
	var ids_m := _ids(ctx.rules.radial_items(vmt))
	var ids_f := _ids(ctx.rules.radial_items(vft))
	_ok(not ids_m.has("ally_break"), "radial: no Betray on a teammate (%s)" % str(ids_m))
	_ok(ids_f.has("ally_break"), "radial: Betray on an ally (%s)" % str(ids_f))
	for kind in ["atom", "hydrogen", "mirv"]:
		var pm: Dictionary = ctx.rules._placement_exact(kind, vmt)
		_ok(not pm.ok and pm.reason == "That is your teammate's land" and str(pm.warn).find("alliance") < 0, "%s on a teammate: %s / %s" % [kind, pm.reason, pm.warn])
		var pf: Dictionary = ctx.rules._placement_exact(kind, vft)
		_ok(not pf.ok and pf.reason == "That is your ally's land", "%s on an ally: %s" % [kind, pf.reason])
	print("TEAM_ALLIES_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(fails)
