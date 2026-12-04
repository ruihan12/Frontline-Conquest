# The upstream multiplayer GUI (TitleScreen's public-match cards, Quick Play, the queue card, NEXT MATCH's ONLINE):
#  - the server's public-match list (net/mp_node.gd lobby_list) for the party hub's S_LOBBIES
#  - Quick Play (net/quick_play.gd): JOIN with a room open connects at once, with none it waits in line and takes
#    the next room; a "not now" refusal keeps the place in line, any other ends it; CANCEL leaves the line
#  - the title's cards (client/ui/title_screen.gd) from a hub list, as the owner's screenshot of RoWorld's dock
#    (2026-12-01): PUBLIC MATCH / WORLD / TEAM GAME, offline / connecting, "3 / 8 players  ·  starts in", the
#    CUSTOM "waiting for players", teams, in line, LEADER for a party follower
#  - a WORLD join starts a casual server's open room over on World (net/mp_node.gd _join_match)
#  - the waiting room's queue card (client/ui/waiting_room.gd) from an S_LOBBY dict
#  - NEXT MATCH shows its ONLINE card
#   godot --headless --path . -s res://tests/test_quick_play.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Node_ = preload("res://net/mp_node.gd")

var fails := 0


class FakeHub extends RefCounted:
	signal lobbies_changed
	var lobbies = null
	var kinds = null
	var lobbies_msec := 0
	var status := "connected"
	var party := false
	var leader := true

	func in_party() -> bool:
		return party

	func is_leader() -> bool:
		return leader

	func is_online() -> bool:
		return status == "connected"

	func hub_status() -> String:
		return status

	func put(list: Array, k = null) -> void:
		lobbies = list
		kinds = k
		lobbies_msec = Time.get_ticks_msec()
		lobbies_changed.emit()


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _initialize() -> void:
	create_timer(120).timeout.connect(func() -> void:
		print("QUICK_PLAY_TEST FAIL timeout")
		quit(1))
	_run.call_deferred()


func _room(mode: String, players: int, starts_in: float, waiting := false, live := false) -> Dictionary:
	return {"id": "m1", "map": "world", "map_name": "World", "max": 8, "players": players, "starts_in": starts_in,
		"joinable": not live, "mode": mode, "live": live, "waiting": waiting}


func _run() -> void:
	# --- the server's list ---
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var host := Host.new(hs.m, func(_peer: int, _pkt: PackedByteArray) -> void: pass)
	host.start_match(0, 1, 8, 1)  # (Europe)
	var node = Node_.new()
	node.g = hs.m
	node.host = host
	node._last_args = [0, 1, 8]
	var ll: Dictionary = node.lobby_list()
	var lbs: Array = ll.lobbies
	_ok(ll.kinds == ["ffa", "world"], "a casual server offers PUBLIC MATCH and WORLD (%s)" % str(ll.kinds))
	_ok(lbs.size() == 2 and str(lbs[0].mode) == "ffa" and int(lbs[0].max) == 8 and int(lbs[0].players) == 0, "it lists its open room (ffa, 0 / 8)")
	_ok(bool(lbs[0].joinable) and not bool(lbs[0].live) and bool(lbs[0].waiting), "joinable, not live, waiting for players")
	_ok(str(lbs[0].map) == "europe" and str(lbs[1].mode) == "world" and str(lbs[1].map) == "world" and str(lbs[1].map_name) == "World", "and the same room as World's, until a join picks")
	node.mixed_modes = true
	ll = node.lobby_list()
	_ok(ll.kinds == ["ffa", "world", "team"] and ll.lobbies.size() == 3 and str(ll.lobbies[2].mode) == "team", "a mixed server offers all three kinds")
	node.mixed_modes = false
	node._join_match(7, {"mode": "world", "name": "Ann"}, "Ann")
	_ok(node.room_kind() == "world" and str(hs.m.UpstreamMaps.id_at(int(hs.m.map_i))) == "world" and host.human_count() == 1, "a WORLD join starts the room over on World")
	ll = node.lobby_list()
	_ok(ll.lobbies.size() == 1 and str(ll.lobbies[0].mode) == "world", "picked: only World's room is listed")
	node._join_match(8, {"mode": "ffa", "name": "Bo"}, "Bo")
	_ok(host.human_count() == 2 and node.room_kind() == "world", "PUBLIC MATCH takes World's seats too")
	host.lobby = false
	ll = node.lobby_list()
	_ok(bool(ll.lobbies[0].live) and not bool(ll.lobbies[0].joinable), "a match under way is live, not joinable")
	node.free()

	# --- Quick Play ---
	var hub := FakeHub.new()
	var joins: Array = []
	var qp := QuickPlay.new(hub, func(mode: String) -> void: joins.append(mode))
	hub.put([_room("ffa", 1, 40.0)], ["ffa", "team"])
	qp.join("ffa")
	_ok(str(qp.st.state) == "going" and joins == ["ffa"] and str(qp.st.info.map_name) == "World", "JOIN with a room open connects at once")
	_ok(qp.refused("match_full") and str(qp.st.state) == "line", "a full room puts the player in line")
	hub.put([_room("ffa", 0, 60.0)])
	_ok(str(qp.st.state) == "line" and joins.size() == 1, "right after a refusal the line waits a moment")
	qp._refused_at -= 2000
	hub.put([_room("ffa", 0, 60.0)])
	_ok(str(qp.st.state) == "going" and joins.size() == 2, "the next room: the line joins it")
	qp.entered()
	_ok(str(qp.st.state) == "idle", "in the match: done")
	hub.put([_room("ffa", 3, 0.0, false, true)])
	qp.join("team")
	_ok(str(qp.st.state) == "line" and str(qp.st.mode) == "team" and joins.size() == 2, "no team room open: in line for one")
	qp.leave_line()
	_ok(str(qp.st.state) == "idle", "CANCEL leaves the line")
	hub.put([_room("ffa", 1, 30.0)])
	qp.join("ffa")
	_ok(not qp.refused("account_required") and str(qp.st.state) == "idle", "any other refusal ends it")
	hub.put([_room("world", 2, 40.0)], ["ffa", "world"])
	qp.join("world")
	_ok(str(qp.st.state) == "going" and joins[-1] == "world", "WORLD's card joins World's room")
	qp.entered()
	hub.put([_room("ffa", 2, 40.0)], ["ffa", "world"])
	qp.join("world")
	_ok(str(qp.st.state) == "line", "no World room: in line for one (PUBLIC MATCH's doesn't take World's players)")
	qp.leave_line()
	hub.party = true
	hub.leader = false
	qp.join("ffa")
	_ok(str(qp.st.state) == "idle" and joins.size() == 4, "a party follower doesn't join (the leader picks)")
	hub.party = false
	hub.leader = true
	qp.join("ffa")
	hub.status = "offline"
	hub.put([])
	_ok(str(qp.st.state) == "idle", "hub offline: back to idle")
	hub.status = "connected"

	# --- the title's cards ---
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
	th.status = "offline"
	title.refresh_mp()
	var c0: Dictionary = title._cards[0]
	_ok((c0.status as Label).text.begins_with("Offline") and (c0.pill_l as Label).text == "RETRY" and (c0.btn as Button).visible, "no list, offline: RETRY")
	_ok(not (title._cards[1].btn as Button).visible, "only the first card without a list")
	th.status = "connecting"
	title.refresh_mp()
	_ok((c0.status as Label).text.begins_with("Connecting") and (c0.pill_l as Label).text == "RETRY" and not (c0.btn as Button).disabled, "connecting: RETRY")
	th.status = "connected"
	var team := _room("team", 2, 45.0)
	team["teams"] = "Duos"
	var europe := _room("ffa", 3, 42.0)
	europe["map"] = "europe"
	europe["map_name"] = "Europe"
	var world := _room("world", 5, 55.0)
	team["map"] = "southamerica"
	team["map_name"] = "South America"
	th.put([europe, world, team], ["ffa", "world", "team"])
	title.refresh_mp()
	var c1: Dictionary = title._cards[1]
	var c2: Dictionary = title._cards[2]
	_ok((c0.btn as Button).visible and (c1.btn as Button).visible and (c2.btn as Button).visible, "three kinds: three cards, as the screenshot")
	_ok((c0.title as Label).text == "PUBLIC MATCH" and (c0.status as Label).text.begins_with("Next: Europe  ·  3 / 8 players  ·  starts in 0:4"), "PUBLIC MATCH: next map, players, countdown (%s)" % (c0.status as Label).text)
	_ok((c1.title as Label).text == "WORLD" and (c1.status as Label).text.begins_with("5 / 8 players  ·  starts in 0:5") and (c1.pill_l as Label).text == "JOIN", "WORLD: players, countdown (%s)" % (c1.status as Label).text)
	_ok((c2.title as Label).text == "SOUTH AMERICA" and (c2.status as Label).text.begins_with("Duos  ·  2 / 8 players") and (c2.pill_l as Label).text == "JOIN TEAMS", "team card: map, teams, JOIN TEAMS (%s)" % (c2.status as Label).text)
	th.put([world], ["ffa", "world"])
	title.refresh_mp()
	_ok((c0.status as Label).text.begins_with("Next: World") and (c1.title as Label).text == "WORLD", "with only World's room open, PUBLIC MATCH's next map is World")
	th.put([_room("ffa", 3, 42.0), team], ["ffa", "team"])
	title.refresh_mp()
	_ok((c0.btn as Button).visible and (c1.btn as Button).visible and not (c2.btn as Button).visible, "two kinds: two cards")
	_ok((c0.title as Label).text == "PUBLIC MATCH" and (c0.status as Label).text.contains("3 / 8 players") and (c0.status as Label).text.contains("starts in 0:4"), "ffa card: players and countdown (%s)" % (c0.status as Label).text)
	_ok((c0.status as Label).text.begins_with("Next: World") or (c0.status as Label).text.begins_with("World"), "ffa card names the next map")
	_ok((c1.status as Label).text.begins_with("Duos") and (c1.title as Label).text == "SOUTH AMERICA", "team card: Duos, titled with its map (%s)" % (c1.status as Label).text)
	th.put([_room("ffa", 1, 60.0, true)], ["ffa"])
	title.refresh_mp()
	_ok((c0.status as Label).text.contains("waiting for players") and (c0.pill_l as Label).text == "JOIN", "CUSTOM: a room waiting for a second player says so")
	var picked: Array = []
	title.join_public.connect(func(mode: String) -> void: picked.append(mode))
	(c0.btn as Button).pressed.emit()
	_ok(picked == ["ffa"], "JOIN on the card asks for a seat")
	tq._put_state({"state": "line", "mode": "ffa"})
	title.refresh_mp()
	_ok((c0.status as Label).text.contains("0:0") and (c0.pill_l as Label).text == "CANCEL" and not (c0.btn as Button).disabled, "in line: the wait and CANCEL (%s)" % (c0.status as Label).text)
	var left := [0]
	title.leave_line.connect(func() -> void: left[0] += 1)
	(c0.btn as Button).pressed.emit()
	_ok(left[0] == 1, "CANCEL leaves the line")
	tq._put_state({"state": "idle"})
	th.put([_room("ffa", 7, 3.0)], ["ffa"])
	title.refresh_mp()
	_ok((c0.status as Label).text.begins_with("Next match"), "a room about to close isn't offered (%s)" % (c0.status as Label).text)
	th.party = true
	th.leader = false
	title.refresh_mp()
	_ok((c0.pill_l as Label).text == "LEADER" and (c0.btn as Button).disabled, "a party follower: LEADER")
	th.party = false
	th.leader = true

	# --- the waiting room ---
	var wr: WaitingRoom = c.waiting
	m.net_lobby = {"on": true, "players": 1, "max": 8, "names": ["Alice"], "left": 60.0, "waiting": true, "votes": 0, "need": 2, "vote_min": 2, "voted": false}
	wr.refresh()
	_ok(wr._status.text == "Waiting for another player" and wr._players.text == "1 / 8 players:  Alice", "queue card: alone, waiting (%s)" % wr._players.text)
	_ok(wr._vote.text == "Vote to start needs 2 players" and wr._vote.disabled, "no vote alone")
	_ok(wr._title.text.begins_with("PUBLIC MATCH  ·  "), "titled PUBLIC MATCH · map (%s)" % wr._title.text)
	m.net_lobby = {"on": true, "players": 3, "max": 8, "names": ["Alice", "Bob"], "left": 42.0, "waiting": false, "votes": 1, "need": 2, "vote_min": 2, "voted": false, "team": true, "teams": "Duos"}
	wr.refresh()
	_ok(wr._status.text == "Choose your capital in 0:42" and wr._players.text == "3 / 8 players:  Alice, Bob +1", "queue card: countdown and names (%s / %s)" % [wr._status.text, wr._players.text])
	_ok(wr._vote.text == "Vote to start  ·  1 / 2" and not wr._vote.disabled, "vote tally")
	_ok(wr._title.text.begins_with("TEAM GAME  ·  DUOS  ·  "), "a team game says so (%s)" % wr._title.text)
	m.net_lobby = {"on": true, "players": 3, "max": 8, "names": [], "left": 9.0, "waiting": false, "votes": 2, "need": 2, "vote_min": 2, "voted": true, "vote_started": true}
	wr.refresh()
	_ok(wr._status.text.begins_with("Voted to start") and wr._vote.text == "Starting…" and wr._vote.disabled, "voted to start (%s)" % wr._status.text)
	m.net_lobby = {}

	# --- NEXT MATCH ---
	_ok(NextMatch.ONLINE and (c.next_match._cards[1].panel as Control).visible, "NEXT MATCH shows its ONLINE card")

	print("QUICK_PLAY_TEST ", "PASS" if fails == 0 else "FAIL %d" % fails)
	quit(1 if fails > 0 else 0)
