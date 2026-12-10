extends SceneTree

const Hub = preload("res://net/party_service.gd")
const Host = preload("res://net/mp_host.gd")
const Model = preload("res://net/party_net_model.gd")
var fails := 0


func check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("ok " if ok else "FAIL ") + what)


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var model := Model.new(null, "", "Viewer")
	var server := Hub.new(func(peer: int, id: int, body: Dictionary) -> void:
		if peer == 1:
			model._on_packet(1, Host._pack(id, body)))
	var now := [0]
	server.clock = func() -> int: return now[0]
	server.commander_lookup = func(session: String, done: Callable) -> void:
		var rows := {
			"alice": {"username": "Alice", "wins": 10, "matches": 30},
			"bob": {"username": "Bob", "wins": 10, "matches": 20},
			"amy": {"username": "Amy", "wins": 10, "matches": 20},
			"chris": {"username": "Chris", "wins": 9, "matches": 10},
			"guest": {"guest": true, "name": "Guest"},
			"updated": {"username": "Bob", "wins": 11, "matches": 24},
		}
		done.call(rows.has(session), rows.get(session, {}))
	server.on_message(1, {"op": "hello", "name": "Amy"})
	check(model.top_commander.is_empty(), "an unverified username is ignored")
	for entry in [[2, "alice"], [3, "bob"], [4, "amy"], [5, "chris"], [6, "guest"]]:
		server.on_message(entry[0], {"op": "hello", "name": "Unofficial", "commander_session": entry[1]})
	check(model.top_commander == {"username": "Amy", "wins": 10, "matches": 20}, "wins, fewer matches, then username")
	now[0] += Hub.COMMANDER_REFRESH_MS
	server.on_message(3, {"op": "ping", "commander_session": "updated"})
	check(model.top_commander.get("wins") == 11, "presence refresh picks up new wins")
	server.peer_left(3)
	check(model.top_commander.get("username") == "Amy", "disconnect promotes the next account")
	server.on_message(4, {"op": "ping"})
	check(model.top_commander.get("username") == "Alice", "logout removes a verified account")
	for peer in [2, 4, 5, 6]:
		server.peer_left(peer)
	check(model.top_commander.is_empty(), "the hub clears its selection when no account remains")

	var game = load("res://main.tscn").instantiate()
	root.add_child(game)
	await process_frame
	var room: WaitingRoom = game.client.waiting
	check(not game.client.title.has_method("set_top_commander"), "the title screen no longer carries the card")
	var card: Control = room._commander
	check(not card.visible, "no card before a commander is known")
	room.set_top_commander({"username": "CommanderLongName", "wins": 10, "matches": 20})
	check(card.visible and room.panel.is_ancestor_of(card), "the card sits in the waiting room panel")
	check(card._username.text == "CommanderLongName" and "10 wins" in card._stats.text, "it shows the commander and record")
	room.set_top_commander({})
	check(not card.visible, "no eligible account hides the card")
	print("TOP_COMMANDER_TEST ", "PASS" if fails == 0 else "FAIL")
	quit(0 if fails == 0 else 1)
