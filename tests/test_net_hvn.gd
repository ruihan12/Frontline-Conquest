# Humans Vs Nations over in-process pipes: every person on Humans, the map's nations (as many as the people's places)
# on Nations, the Nations team wins when the last person is out; a ranked room never gets it.
#   godot --headless --path . -s res://tests/test_net_hvn.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const TeamsC = preload("res://net/teams.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var vs := []
	for i in 3:
		vs.append(load("res://sim/headless_sim.gd").new(self))
	await hs.ready_async()
	for v in vs: await v.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.max_humans = 8
	host.team_game = true
	host.team_players = 6
	host.team_force = TeamsC.HVN
	host.start_match(0, 0, 40, 1)
	_ok(host.team_config == TeamsC.HVN and host.team_expected == 3, "HvN with 6 places: 3 people (%s, %d)" % [host.team_config, host.team_expected])
	var nats := 0
	for n in hs.m.nations:
		if n.get("prot", false) and not n.get("human", false): nats += 1
	_ok(nats == 3, "as many nations as people's places: %d" % nats)
	_ok(hs.m.nation_limit == -1, "the nation limit is used once")
	var cl := []
	for i in 3:
		var c := Client.new(vs[i].m, func(pkt: PackedByteArray) -> void: host.on_message(i + 1, pkt))
		clients[i + 1] = c
		cl.append(c)
	for i in 3:
		cl[i].join("P%d" % i)
	_ok(host.teams_ready and hs.m.team_names == ["Humans", "Nations"], "teams made: %s" % str(hs.m.team_names))
	var humans_ok := true
	for p in host.peers.values():
		if int(hs.m.nations[p.nid].team) != 1: humans_ok = false
	_ok(humans_ok, "every person is on Humans")
	var nat_ids := []
	for id in range(1, hs.m.nations.size()):
		var n: Dictionary = hs.m.nations[id]
		if n.get("prot", false) and not n.get("human", false):
			nat_ids.append(id)
			if int(n.get("team", 0)) != 2: humans_ok = false
	_ok(humans_ok and nat_ids.size() == 3, "every nation is on Nations")
	var tribes := 0
	for n in hs.m.nations:
		if n.get("tribe", false) and int(n.get("team", 0)) != 0: tribes += 1
	_ok(tribes == 0, "tribes are on no team")
	var a: int = host.peers[1].nid
	_ok(hs.m.allied(a, host.peers[2].nid) and hs.m.allied(nat_ids[0], nat_ids[1]) and not hs.m.allied(a, nat_ids[0]), "people with people, nations with nations")
	_ok(hs.m.nations[nat_ids[0]].color != hs.m.nations[nat_ids[1]].color, "nations have shades of the Nations colour")
	_ok(vs[0].m.team_names == ["Humans", "Nations"], "viewer got the teams")
	var vnat := 0
	for n in vs[0].m.nations:
		if int(n.get("team", 0)) == 2: vnat += 1
	_ok(vnat == 3, "viewer knows the Nations team: %d" % vnat)
	# the last person out: the Nations win
	hs.m.state = "play"; hs.m.ticks_done = 200
	for p in host.peers.values():
		hs.m.nations[p.nid].land = 0
	hs.m.nations[nat_ids[0]].land = 50; hs.m.nations[nat_ids[0]].alive = true
	host.check_end()
	_ok(host.ended and hs.m.winner_team == 2, "people all out: Nations win (team %d)" % hs.m.winner_team)
	# a lobby card shows it, and a ranked room never draws it
	var d: Dictionary = host._lobby_dict(1)
	_ok(str(d.teams) == TeamsC.HVN, "the waiting room says Humans Vs Nations")
	var h2 := Host.new(hs.m, func(_p: int, _k: PackedByteArray) -> void: pass)
	h2.lobby_enabled = false
	h2.team_game = true
	h2.ranked = true
	h2.team_players = 6
	h2.team_force = TeamsC.HVN
	h2.pick_team_config()
	_ok(h2.team_config != TeamsC.HVN and h2.team_config != "", "a ranked room redraws Humans Vs Nations: %s" % h2.team_config)
	print("NET_HVN_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(fails)
