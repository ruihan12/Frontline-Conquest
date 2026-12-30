# Casual, Ranked and team game modes on the title (port's own, owner request 2026-12-02: "make multiplayer have
# ranked and casual and team game modes based on the roworld gui"):
#  - a FRONTLINE_RANKED=pick server (net/mp_node.gd ranked_pick) lists its open room as casual and as ranked kinds
#    (S_LOBBIES ranked_kinds, lobby "ranked"); the first join picks casual or ranked (C_JOIN "ranked"), a join of the
#    other kind is refused with mode_unavailable; no ranked rooms without the account service (INTERNAL_KEY)
#  - a guest asking for a ranked room is refused with account_required (_gate_join)
#  - Quick Play kinds "ranked" / "ranked_team" (net/quick_play.gd mode_of, join_args)
#  - the title's Casual / Ranked switch (client/ui/title_screen.gd): hidden without ranked rooms; Ranked shows
#    RANKED MATCH / RANKED TEAM GAME, LOG IN while signed out (opens the Account window), JOIN signed in
#  - the waiting room says RANKED (client/ui/waiting_room.gd, S_LOBBY "ranked")
#   godot --headless --path . -s res://tests/test_ranked_modes.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Node_ = preload("res://net/mp_node.gd")

var fails := 0


class FakeHub extends RefCounted:
	signal lobbies_changed
	var lobbies = null
	var kinds = null
	var ranked_kinds: Array = []
	var lobbies_msec := 0

	func in_party() -> bool:
		return false

	func is_leader() -> bool:
		return true

	func is_online() -> bool:
		return true

	func hub_status() -> String:
		return "connected"

	func put(list: Array, k, rk: Array) -> void:
		lobbies = list
		kinds = k
		ranked_kinds = rk
		lobbies_msec = Time.get_ticks_msec()
		lobbies_changed.emit()


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _initialize() -> void:
	create_timer(120).timeout.connect(func() -> void:
		print("RANKED_MODES_TEST FAIL timeout")
		quit(1))
	_run.call_deferred()


func _room(mode: String, players: int, ranked: bool) -> Dictionary:
	var d := {"id": "m1", "map": "europe", "map_name": "Europe", "max": 8, "players": players, "starts_in": 50.0,
		"joinable": true, "mode": mode, "live": false, "waiting": false}
	if ranked:
		d["ranked"] = true
	return d


func _run() -> void:
	# --- the server ---
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var rejects: Array = []
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void:
		if pkt.size() > 1 and pkt[0] == Host.S_REJECT:
			rejects.append([peer, str(bytes_to_var(pkt.slice(1)).get("reason", ""))]))
	host.start_match(0, 1, 8, 1)  # (Europe)
	var node = Node_.new()
	node.g = hs.m
	node.host = host
	node._last_args = [0, 1, 8]
	node.ranked_pick = true
	var ll: Dictionary = node.lobby_list()
	_ok(not ll.has("ranked_kinds") and ll.lobbies.size() == 2, "pick without the account service: casual rooms only")
	node.internal_key = "test"
	ll = node.lobby_list()
	_ok(ll.kinds == ["ffa", "world"] and ll.get("ranked_kinds") == ["ffa", "world"], "pick: casual kinds plus ranked free-for-all and World (%s)" % str(ll.get("ranked_kinds")))
	var rk_rows: Array = (ll.lobbies as Array).filter(func(e) -> bool: return bool(e.get("ranked", false)))
	_ok(rk_rows.size() == 2 and str(rk_rows[0].mode) == "ffa" and str(rk_rows[0].map) == "europe", "the open room is listed as ranked ffa on Europe ...")
	_ok(str(rk_rows[1].mode) == "world" and str(rk_rows[1].map) == "world" and bool(rk_rows[1].get("ranked", false)), "... and as ranked World (World's map)")
	_ok(QuickPlay.mode_of(rk_rows[1]) == "ranked_world" and QuickPlay.join_args("ranked_world") == ["world", true], "Quick Play kind ranked_world joins a ranked World room")
	node.mixed_modes = true
	ll = node.lobby_list()
	rk_rows = (ll.lobbies as Array).filter(func(e) -> bool: return bool(e.get("ranked", false)))
	_ok(ll.get("ranked_kinds") == ["ffa", "world", "team"] and rk_rows.size() == 3, "mixed: ranked free-for-all, World and teams")
	node.mixed_modes = false
	# a guest asking for ranked: refused before the room is touched
	node._gate_join(5, {"name": "Guest", "token": "", "ranked": true})
	_ok(rejects.size() == 1 and rejects[0] == [5, "account_required"] and not node.ranked, "a guest's ranked join: account_required")
	# the first join picks ranked
	node._join_match(7, {"mode": "ffa", "ranked": true, "name": "Ann"}, "Ann", 11)
	_ok(node.ranked and host.ranked and host.human_count() == 1, "the first ranked join makes the room ranked")
	node.elo_of[11] = 400
	node.online_override = 12
	_ok(node._elo_fits(450) and node._elo_fits(650) and not node._elo_fits(700), "ranked rooms match similar players: within 250 of the room's rating")
	node.online_override = 8
	_ok(node._elo_fits(2000), "no band while 8 or fewer players are online")
	node.online_override = 9
	_ok(not node._elo_fits(2000), "the band applies from 9 players online")
	node.elo_of[12] = 600
	_ok(node._elo_fits(500), "(the mean of the ranked players in the room is the centre)")
	ll = node.lobby_list()
	_ok(ll.lobbies.size() == 1 and bool(ll.lobbies[0].get("ranked", false)), "picked: only the ranked room is listed")
	_ok(bool(host._lobby_dict(7).get("ranked", false)), "the waiting room packet says ranked")
	node._join_match(8, {"mode": "ffa", "name": "Bo"}, "Bo")
	_ok(rejects.size() == 2 and rejects[1] == [8, "mode_unavailable"] and host.human_count() == 1, "a casual join into the ranked room: mode_unavailable")
	node._join_match(9, {"mode": "ffa", "ranked": true, "name": "Cy"}, "Cy", 12)
	_ok(host.human_count() == 2, "a second ranked join takes a seat")
	node.free()

	# a fresh room: casual first, then a ranked join is refused; ranked teams on a mixed server
	host = Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void:
		if pkt.size() > 1 and pkt[0] == Host.S_REJECT:
			rejects.append([peer, str(bytes_to_var(pkt.slice(1)).get("reason", ""))]))
	host.start_match(0, 1, 8, 1)
	node = Node_.new()
	node.g = hs.m
	node.host = host
	node._last_args = [0, 1, 8]
	node.ranked_pick = true
	node.internal_key = "test"
	node._join_match(7, {"mode": "ffa", "name": "Ann"}, "Ann")
	_ok(not node.ranked and host.human_count() == 1, "a casual first join keeps the room casual")
	rejects.clear()
	node._join_match(8, {"mode": "ffa", "ranked": true, "name": "Bo"}, "Bo", 13)
	_ok(rejects == [[8, "mode_unavailable"]], "a ranked join into the casual room: mode_unavailable")
	node.free()
	# ranked World: the first join asking for World and ranked makes a ranked room on World's map
	host = Host.new(hs.m, func(_peer: int, _pkt: PackedByteArray) -> void: pass)
	host.start_match(0, 1, 8, 1)
	node = Node_.new()
	node.g = hs.m
	node.host = host
	node._last_args = [0, 1, 8]
	node.ranked_pick = true
	node.internal_key = "test"
	node._join_match(7, {"mode": "world", "ranked": true, "name": "Ann"}, "Ann", 11)
	_ok(node.ranked and host.ranked and host.human_count() == 1 and node.room_kind() == "world", "a ranked World join makes a ranked room on World")
	node.free()
	host = Host.new(hs.m, func(_peer: int, _pkt: PackedByteArray) -> void: pass)
	host.start_match(0, 1, 8, 1)
	node = Node_.new()
	node.g = hs.m
	node.host = host
	node._last_args = [0, 1, 8]
	node.ranked_pick = true
	node.internal_key = "test"
	node.mixed_modes = true
	# the team cards show the team list the room will get (upstream: a team lobby's teams from the start)
	node._next_teams = {false: "Humans Vs Nations", true: "Trios"}
	ll = node.lobby_list()
	var cteam: Dictionary = {}
	var rtm: Dictionary = {}
	for e in ll.lobbies:
		if str(e.mode) == "team":
			if bool(e.get("ranked", false)): rtm = e
			else: cteam = e
	_ok(str(cteam.get("teams", "")) == "Humans Vs Nations" and int(cteam.max) == 6, "casual team card: Humans Vs Nations, 6 people (upstream 1.5 x the 8 seats = 12 places, half of them people) (%s)" % str(cteam))
	_ok(str(rtm.get("teams", "")) == "Trios" and int(rtm.max) == 8, "ranked team card: Trios, the room's 8 seats (12 places) (%s)" % str(rtm))
	node._join_match(7, {"mode": "teams", "ranked": true, "name": "Ann"}, "Ann", 11)
	_ok(node.ranked and host.team_game and node.room_kind() == "team", "mixed: a ranked teams join makes a ranked team game")
	_ok(host.team_config == "Trios" and host.team_expected == 12, "the ranked room got the card's Trios (%s)" % host.team_config)
	node.free()
	# a casual Humans Vs Nations room: a ranked join while it is still open starts it over without it
	host = Host.new(hs.m, func(_peer: int, _pkt: PackedByteArray) -> void: pass)
	host.team_game = true
	host.team_players = 6
	host.team_force = "Humans Vs Nations"
	host.start_match(0, 1, 8, 1)
	node = Node_.new()
	node.g = hs.m
	node.host = host
	node._last_args = [0, 1, 8]
	node.ranked_pick = true
	node.internal_key = "test"
	node.mixed_modes = true
	node._next_teams = {true: "4"}
	ll = node.lobby_list()
	var listed := []
	for e in ll.lobbies:
		if str(e.mode) == "team": listed.append([bool(e.get("ranked", false)), e.get("teams")])
	_ok([false, "Humans Vs Nations"] in listed and [true, 4] in listed, "an HvN room is listed as itself, ranked as 4 Teams (%s)" % str(listed))
	node._join_match(7, {"mode": "teams", "ranked": true, "name": "Ann"}, "Ann", 11)
	_ok(node.ranked and host.team_config == "3" and host.human_count() == 1, "ranked: 4 Teams on 6 places is 3 Teams (%s)" % host.team_config)
	node.free()

	# --- Quick Play kinds ---
	_ok(QuickPlay.mode_of(_room("ffa", 1, true)) == "ranked" and QuickPlay.mode_of(_room("team", 1, true)) == "ranked_team" \
		and QuickPlay.mode_of(_room("team", 1, false)) == "team", "Quick Play reads ranked rooms as their own kinds")
	_ok(QuickPlay.join_args("ranked") == ["ffa", true] and QuickPlay.join_args("ranked_team") == ["teams", true] \
		and QuickPlay.join_args("world") == ["world", false], "and joins them as ranked")
	var hub0 := FakeHub.new()
	var joins: Array = []
	var qp0 := QuickPlay.new(hub0, func(mode: String) -> void: joins.append(mode))
	hub0.put([_room("ffa", 1, false)], ["ffa"], ["ffa"])
	qp0.join("ranked")
	_ok(str(qp0.st.state) == "line" and joins.is_empty(), "RANKED doesn't take a casual room: in line")
	qp0.leave_line()
	hub0.put([_room("ffa", 1, true)], ["ffa"], ["ffa"])
	qp0.join("ranked")
	_ok(str(qp0.st.state) == "going" and joins == ["ranked"], "a ranked room open: RANKED joins it")

	# --- the title ---
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	await process_frame
	await process_frame
	var c = m.client
	var title: TitleScreen = c.title
	var th := FakeHub.new()
	var tq := QuickPlay.new(th, func(_mode: String) -> void: pass)
	title.hub = th
	title.quick = tq
	title.set_ranked_view(false)
	var team := _room("team", 2, false)
	team["teams"] = "Duos"
	th.put([_room("ffa", 3, false), team], ["ffa", "world", "team"], [])
	title.refresh_mp()
	_ok(not title._mode_row.visible, "no ranked rooms: no Casual / Ranked switch")
	var c0: Dictionary = title._cards[0]
	var c1: Dictionary = title._cards[1]
	var c2: Dictionary = title._cards[2]
	_ok((c0.title as Label).text == "PUBLIC MATCH" and (c2.status as Label).text.begins_with("Duos"), "casual: upstream's cards")
	var rteam := _room("team", 1, true)
	rteam["teams"] = "Trios"
	th.put([_room("ffa", 3, false), team, _room("ffa", 2, true), rteam], ["ffa", "world", "team"], ["ffa", "team"])
	title.refresh_mp()
	_ok(title._mode_row.visible and title._mode_chips[0].button_pressed and not title._mode_chips[1].button_pressed, "ranked rooms: the switch shows, Casual picked")
	_ok((c0.title as Label).text == "PUBLIC MATCH" and (c1.title as Label).text == "WORLD" and (c2.btn as Button).visible, "Casual: PUBLIC MATCH, WORLD, TEAM GAME")
	m.save.settings.erase("session_token")
	title._mode_chips[1].pressed.emit()
	_ok(title.ranked_view and bool(m.client.ctx.setting("mp_ranked", false)), "the Ranked chip switches and is remembered")
	_ok((c0.btn as Button).visible and (c1.btn as Button).visible and not (c2.btn as Button).visible, "Ranked: two cards")
	_ok((c0.title as Label).text == "RANKED MATCH" and (c1.title as Label).text == "RANKED TEAM GAME", "RANKED MATCH and RANKED TEAM GAME (%s / %s)" % [(c0.title as Label).text, (c1.title as Label).text])
	_ok((c0.pill_l as Label).text == "LOG IN" and (c0.status as Label).text == "Log in to play ranked" and not (c0.btn as Button).disabled, "signed out: LOG IN (%s)" % (c0.status as Label).text)
	var opened := [0]
	var picked: Array = []
	title.open_account.connect(func() -> void: opened[0] += 1)
	title.join_public.connect(func(mode: String) -> void: picked.append(mode))
	(c0.btn as Button).pressed.emit()
	_ok(opened[0] == 1 and picked.is_empty(), "LOG IN opens the Account window, joins nothing")
	m.save.settings["session_token"] = "tok"
	m.save.settings.erase("guest_session")
	title.refresh_mp()
	_ok((c0.pill_l as Label).text == "JOIN" and (c0.status as Label).text.contains("2 / 8 players"), "signed in: JOIN with the room's players (%s)" % (c0.status as Label).text)
	_ok((c1.pill_l as Label).text == "JOIN TEAMS" and (c1.status as Label).text.begins_with("Trios"), "ranked teams: Trios, JOIN TEAMS (%s)" % (c1.status as Label).text)
	(c1.btn as Button).pressed.emit()
	_ok(picked == ["ranked_team"], "JOIN on RANKED TEAM GAME asks for a ranked team seat")
	title._mode_chips[0].pressed.emit()
	_ok(not title.ranked_view and (c0.title as Label).text == "PUBLIC MATCH" and (c2.title as Label).text != "", "back to Casual")
	th.put([_room("ffa", 3, false)], ["ffa", "world"], [])
	title.set_ranked_view(true)
	_ok(not title._mode_row.visible and (c0.title as Label).text == "PUBLIC MATCH", "Ranked picked but no ranked rooms: casual cards")
	title.set_ranked_view(false)
	m.save.settings.erase("session_token")

	# --- the waiting room ---
	var wr: WaitingRoom = c.waiting
	m.net_lobby = {"on": true, "players": 2, "max": 8, "names": ["Ann", "Cy"], "left": 40.0, "waiting": false, "votes": 0, "need": 2, "vote_min": 2, "voted": false, "ranked": true}
	wr.refresh()
	_ok(wr._title.text.begins_with("RANKED MATCH  ·  "), "the waiting room says RANKED MATCH (%s)" % wr._title.text)
	m.net_lobby = {"on": true, "players": 2, "max": 8, "names": [], "left": 40.0, "waiting": false, "votes": 0, "need": 2, "vote_min": 2, "voted": false, "ranked": true, "team": true, "teams": "Duos"}
	wr.refresh()
	_ok(wr._title.text.begins_with("RANKED TEAM GAME  ·  DUOS  ·  "), "and RANKED TEAM GAME · DUOS (%s)" % wr._title.text)
	m.net_lobby = {"on": true, "players": 2, "max": 8, "names": [], "left": 40.0, "waiting": false, "votes": 0, "need": 2, "vote_min": 2, "voted": false, "team": true, "teams": 3}
	wr.refresh()
	_ok(wr._title.text.begins_with("TEAM GAME  ·  3 TEAMS  ·  "), "a number of teams: TEAM GAME · 3 TEAMS (%s)" % wr._title.text)
	m.net_lobby = {"on": true, "players": 2, "max": 8, "names": [], "left": 40.0, "waiting": false, "votes": 0, "need": 2, "vote_min": 2, "voted": false, "team": true, "teams": "Humans Vs Nations"}
	wr.refresh()
	_ok(wr._title.text.begins_with("TEAM GAME  ·  HUMANS VS NATIONS  ·  "), "TEAM GAME · HUMANS VS NATIONS (%s)" % wr._title.text)
	m.net_lobby = {}

	print("RANKED_MODES_TEST ", "PASS" if fails == 0 else "FAIL %d" % fails)
	quit(1 if fails > 0 else 0)
