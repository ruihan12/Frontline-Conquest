# Quick Play (upstream Session.join_public / leave_line / public, TitleScreen's public-match cards): a seat in the
# soonest public match of a kind ("ffa" | "world" | "team"; port's own: "ranked" | "ranked_world" | "ranked_team", a rated room). The server has one match at a time, listed by the party hub
# (S_LOBBIES, net/party_net_model.gd lobbies). JOIN with a room of that kind open connects at once ("going"); with
# none open (a match under way, the room full or another mode picked) the player waits in line ("line") and joins
# as soon as the hub lists the next room. A refused join that only means "not now" puts the player back in line.
# State, as upstream's: {state: "idle" | "joining" | "line" | "going", mode, info: {map, map_name}}.
class_name QuickPlay
extends RefCounted

signal changed(st: Dictionary)

## Reasons a join was refused that mean "try the next room" (the player keeps their place in line).
const LINE_REASONS := ["match_started", "match_full", "mode_unavailable", "party_too_big", "skill_range"]
## A seat that never turns into a match after this long goes back to idle (upstream: 20 s with no teleport).
const GOING_TIMEOUT_MS := 20000

var hub = null      # net/party_net_model.gd (lobbies, kinds, in_party, is_leader)
var join_fn := Callable()  # (mode: String) -> void: connects to the match (net/net_lobby_model.gd join_casual)
var st: Dictionary = {"state": "idle"}
var _since := 0
var _refused_at := -100000


func _init(h = null, join_cb := Callable()) -> void:
	hub = h
	join_fn = join_cb
	if hub != null and hub.has_signal("lobbies_changed"):
		hub.lobbies_changed.connect(on_lobbies)


static func mode_of(lb: Dictionary) -> String:
	var m := str(lb.get("mode", "ffa"))
	if bool(lb.get("ranked", false)):
		return "ranked_team" if m == "team" else ("ranked_world" if m == "world" else "ranked")
	return m if m in ["team", "world"] else "ffa"


## A Quick Play kind as the server's C_JOIN asks for it: [mode ("ffa" | "teams" | "world"), ranked].
static func join_args(kind: String) -> Array:
	match kind:
		"team": return ["teams", false]
		"world": return ["world", false]
		"ranked": return ["ffa", true]
		"ranked_world": return ["world", true]
		"ranked_team": return ["teams", true]
	return ["ffa", false]


static func is_ranked(kind: String) -> bool:
	return kind.begins_with("ranked")


## The open room of this kind a JOIN may take now (a free-for-all takes World's seats too, upstream
## LobbyRules.takes_from), or {}.
func open_room(mode: String) -> Dictionary:
	if hub == null or not (hub.lobbies is Array):
		return {}
	for lb in hub.lobbies:
		if not (lb is Dictionary) or bool(lb.get("live", false)) or not bool(lb.get("joinable", true)):
			continue
		var k := mode_of(lb)
		if k == mode or (mode == "ffa" and k == "world" and not _fixed_rooms()):
			return lb
	return {}


## The server's public matches are three fixed rooms (a free-for-all does not take World's seats then).
func _fixed_rooms() -> bool:
	return hub != null and hub.get("kind_rooms") is Dictionary and not (hub.get("kind_rooms") as Dictionary).is_empty()


func busy() -> bool:
	return str(st.state) != "idle"


func _put_state(next: Dictionary) -> void:
	var prev := str(st.state)
	st = next
	if str(next.state) != prev:
		_since = Time.get_ticks_msec()
	changed.emit(st)


## JOIN on a Quick Play card.
func join(mode: String) -> void:
	if busy():
		return
	if hub != null and hub.has_method("in_party") and hub.in_party() and not hub.is_leader():
		return  # (the card says LEADER: the party's leader picks the match)
	var room := open_room(mode)
	if room.is_empty():
		_put_state({"state": "line", "mode": mode})
		return
	_go(mode, room)


func _go(mode: String, room: Dictionary) -> void:
	_put_state({"state": "going", "mode": mode, "info": {"map": str(room.get("map", "")), "map_name": str(room.get("map_name", ""))}})
	if join_fn.is_valid():
		join_fn.call(mode)


## CANCEL on the card (in line).
func leave_line() -> void:
	if str(st.state) == "line":
		_put_state({"state": "idle"})


## The match opened on this PC (the title hides): done.
func entered() -> void:
	if busy():
		_put_state({"state": "idle"})


## The server refused the join: back in line when it only means "not now", else idle (the lobby model said why).
func refused(reason: String) -> bool:
	if str(st.state) != "going":
		return false
	_refused_at = Time.get_ticks_msec()
	if reason in LINE_REASONS:
		_put_state({"state": "line", "mode": str(st.get("mode", "ffa"))})
		return true
	_put_state({"state": "idle"})
	return false


## The hub's list changed: someone in line takes the room as soon as one of their kind opens.
func on_lobbies() -> void:
	var s := str(st.state)
	if s == "line" and Time.get_ticks_msec() - _refused_at >= 1500:
		var room := open_room(str(st.get("mode", "ffa")))
		if not room.is_empty():
			_go(str(st.get("mode", "ffa")), room)
	elif s == "going" and Time.get_ticks_msec() - _since > GOING_TIMEOUT_MS:
		_put_state({"state": "idle"})
	elif hub != null and hub.has_method("is_online") and not hub.is_online() and s != "idle":
		_put_state({"state": "idle"})


## Seconds since the state last changed (the card's "Waiting for a free seat  ·  0:42").
func since_s() -> int:
	return int((Time.get_ticks_msec() - _since) / 1000)
