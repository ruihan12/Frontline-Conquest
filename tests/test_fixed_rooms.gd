# The three fixed public rooms (owner 2026-12-17: "1 mixed (IRL maps), 1 world dedicated, and 1 team mixed, like upstream"):
#  - FRONTLINE_MODE=ffa / world / teams pin a server's room to one kind (net/mp_node.gd fixed_kind); a join of another
#    kind is refused with mode_unavailable, casual or ranked
#  - the free-for-all and team rooms rotate through real-world maps (never World, never the one just played)
#  - the lobby list tags each entry with its room, merges the other rooms' entries and kinds from the room sync, and says
#    which room each kind is in ("rooms")
#  - a party formed on another room is known here through the room sync (key and size)
#   godot --headless --path . -s res://tests/test_fixed_rooms.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Node_ = preload("res://net/mp_node.gd")
var fails := 0


class FakeParty extends RefCounted:
	var kind_rooms := {}


class FakeHub extends RefCounted:
	signal lobbies_changed
	var lobbies = []
	var kind_rooms := {}


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _initialize() -> void:
	create_timer(120).timeout.connect(func() -> void:
		print("FIXED_ROOMS_TEST FAIL timeout")
		quit(1))
	_run.call_deferred()


func _node(hs, kind: String, room: int):
	var host := Host.new(hs.m, func(_peer: int, _pkt: PackedByteArray) -> void: pass)
	var node = Node_.new()
	node.g = hs.m
	node.host = host
	node.fixed_kind = kind
	node.room_no = room
	node.ranked_pick = true
	node.internal_key = "k"
	node.host.team_game = kind == "team"
	var mi: int = 0
	if kind == "world":
		mi = hs.m.UpstreamMaps.index_of("world")
	elif kind != "":
		mi = node._irl_map(-1)
	node._last_args = [0, mi, 8]
	host.start_match(0, mi, 8, 1)
	return node


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var ffa = _node(hs, "ffa", 1)
	_ok(ffa.offered_kinds() == ["ffa"] and ffa.ranked_kinds() == ["ffa"], "the free-for-all room offers only ffa, casual and ranked")
	_ok(str(hs.m.UpstreamMaps.id_at(int(hs.m.map_i))) != "world", "its map is a real-world one, not World")
	var seen := {}
	var last: int = int(ffa._last_args[1])
	var rotated := true
	for i in 12:
		var nx: int = ffa._irl_map(last)
		if nx == last or str(hs.m.UpstreamMaps.id_at(nx)) == "world":
			rotated = false
		seen[nx] = true
		last = nx
	_ok(rotated and seen.size() >= 3, "the next maps rotate, never World and never the same twice (%d different)" % seen.size())
	ffa._join_match(5, {"mode": "world", "name": "Ann"}, "Ann")
	_ok(ffa.host.human_count() == 0 and ffa.room_kind() == "ffa", "a World join is refused here")
	ffa._join_match(6, {"mode": "teams", "name": "Bo"}, "Bo")
	_ok(ffa.host.human_count() == 0, "so is a team join")
	ffa._join_match(7, {"mode": "ffa", "name": "Cy"}, "Cy")
	_ok(ffa.host.human_count() == 1 and ffa.room_kind() == "ffa", "a free-for-all join is taken")
	ffa._join_match(8, {"mode": "", "name": "Di"}, "Di")
	_ok(ffa.host.human_count() == 2, "an older client naming no mode is taken too")
	var lst: Dictionary = ffa.lobby_list()
	_ok(int(lst.lobbies[0].room) == 1 and lst.rooms == {"ffa": 1, "world": 2, "team": 3}, "the list tags its room and names every kind's room")
	ffa.free()

	var world = _node(hs, "world", 2)
	_ok(world.offered_kinds() == ["world"] and world.room_kind() == "world" and str(hs.m.UpstreamMaps.id_at(int(hs.m.map_i))) == "world", "the World room is World only")
	world._join_match(5, {"mode": "ffa", "name": "Ann"}, "Ann")
	_ok(world.host.human_count() == 0, "a free-for-all join is refused there (it is not the free-for-all room)")
	world._join_match(6, {"mode": "world", "ranked": true, "name": "Bo"}, "Bo")
	_ok(world.host.human_count() == 1 and world.ranked, "a ranked World join switches the room to ranked")
	world.free()

	var team = _node(hs, "team", 3)
	_ok(team.offered_kinds() == ["team"] and team.room_kind() == "team" and team.host.team_game, "the team room is team games only")
	team._join_match(5, {"mode": "world", "name": "Ann"}, "Ann")
	_ok(team.host.human_count() == 0, "a World join is refused there")
	team._join_match(6, {"mode": "teams", "name": "Bo"}, "Bo")
	_ok(team.host.human_count() == 1, "a team join is taken")
	# the other rooms' entries and parties arrive through the room sync
	team._peer_rooms = [{"id": "m1", "mode": "ffa", "room": 1, "map": "europe", "players": 2, "max": 8, "joinable": true, "live": false},
		{"id": "m2", "mode": "world", "room": 2, "map": "world", "players": 0, "max": 8, "joinable": true, "live": false}]
	team._peer_kinds = ["ffa", "world"]
	team._peer_ranked_kinds = ["ffa", "world"]
	var tl: Dictionary = team.lobby_list()
	var modes: Array = []
	for e in tl.lobbies:
		modes.append("%s@%d" % [str(e.mode), int(e.room)])
	_ok("ffa@1" in modes and "world@2" in modes and "team@3" in modes, "the list merges every room (%s)" % str(modes))
	_ok("ffa" in tl.kinds and "world" in tl.kinds and "team" in tl.kinds and "ffa" in tl.ranked_kinds and "team" in tl.ranked_kinds, "kinds and ranked kinds are the union")
	team.party_service = load("res://net/party_service.gd").new(func(_p: int, _t: int, _d) -> void: pass)
	team._wire_party()
	team._peer_parties = {"pk9": 3}
	_ok(team.host.party_valid.call("pk9") and int(team.host.party_size.call("pk9")) == 3 and not team.host.party_valid.call("nope"), "a party formed on the hub room is known here by key and size")
	team.free()
	# the client: a kind connects to its room's socket (S_LOBBIES "rooms"), an older single-room server keeps /ws
	var fake_main := RefCounted.new()
	fake_main.set_script(load("res://tests/fake_main_save.gd"))
	var lm = load("res://net/net_lobby_model.gd").new(fake_main)
	var ph := FakeParty.new()
	lm.party = ph
	_ok(lm.room_of_mode("teams") == 1 and lm.room_url(1).ends_with("/ws"), "no rooms list yet (an older server): every kind is room 1")
	ph.kind_rooms = {"ffa": 1, "world": 2, "team": 3}
	_ok(lm.room_of_mode("ffa") == 1 and lm.room_of_mode("") == 1 and lm.room_of_mode("world") == 2 and lm.room_of_mode("teams") == 3 and lm.room_of_mode("team") == 3, "a kind maps to its room")
	_ok(lm.room_url(2).ends_with("/ws2") and lm.room_url(3).ends_with("/ws3") and lm.room_url(1).ends_with("/ws"), "and its room's socket")
	_ok(not lm.has_method("alt_url") or lm.alt_url() == "", "no second-room fallback once the rooms are fixed")
	# Quick Play: a free-for-all takes World's seats only on the older single room
	var qh := FakeHub.new()
	qh.lobbies = [{"id": "w", "map": "world", "mode": "world", "players": 0, "max": 8, "joinable": true, "live": false}]
	var qp := QuickPlay.new(qh, func(_m: String) -> void: pass)
	_ok(not qp.open_room("ffa").is_empty() and not qp.open_room("world").is_empty(), "one room for every kind: PUBLIC MATCH takes World's seats")
	qh.kind_rooms = {"ffa": 1, "world": 2, "team": 3}
	_ok(qp.open_room("ffa").is_empty() and not qp.open_room("world").is_empty(), "fixed rooms: PUBLIC MATCH waits for its own room")
	print("FIXED_ROOMS_TEST ", "PASS" if fails == 0 else "FAIL %d" % fails)
	quit(0 if fails == 0 else 1)
