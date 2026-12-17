# The party panel's model for real play: its own connection to the game server's party hub (opened from the
# title screen, apart from the match connection), the server's party state, the share code, and the leader's
# "go" that sends the whole party into a match (the lobby model listens to `go`).
class_name PartyNetModel
extends "res://net/party_model.gd"

const HostC := preload("res://net/mp_host.gd")
const TransportC := preload("res://net/transport.gd")
const RETRY_S := 6.0
const MANUAL_RETRY_MS := 5000  # the RETRY buttons: at most one try per this long
## a ping to the hub this often while connected (answered with S_PARTY: keeps this player in others' invite lists,
## see net/party_service.gd AWAY_MS, and refreshes the list here)
const PING_S := 5.0
## no packet from the hub for this long while connected (it sends the public matches each second and answers each
## ping): the link is dead, reconnect
const SILENT_S := 20.0
## how often the hub name is checked against name_source
const NAME_CHECK_S := 1.0

signal go(key: String, ranked: bool)
var go_mode := "ffa"
var rtc_ticket := ""
var rtc_rejoin := false
var _rtc_resume_requested := false
## the leader hosts the party's match in their own browser (S_GO with p2p): host_uid is the leader's hub uid (this
## player's own `me` on the leader's PC), ice the WebRTC ICE servers
signal p2p_go(key: String, host_uid: int, ice: Array, mode: String)
## one WebRTC signaling message from a party member (S_RTC), for the match link (net/transport.gd rtc_in)
signal rtc(from: int, kind: String, data: Variant)
signal notice(text: String)
## The hub's public-match list arrived (S_LOBBIES; the title's Quick Play cards, net/quick_play.gd).
signal lobbies_changed

## upstream LobbyDirectory's list: [{id, map, map_name, max, players, starts_in, joinable, mode, teams, ranked, live,
## waiting}] (null: none heard yet) and the kinds of public match the server offers; ranked_kinds: the kinds it also
## offers ranked (port's own, FRONTLINE_RANKED=pick; empty: no ranked rooms)
var lobbies = null
## CUSTOM: the fixed public rooms ({"ffa": 1, "world": 2, "team": 3}, S_LOBBIES "rooms"); empty on an older server whose
## one room serves every kind. A match of a kind connects to its room's socket (net/net_lobby_model.gd room_url).
var kind_rooms := {}
var kinds = null
var ranked_kinds: Array = []
var lobbies_msec := 0

var main
var url := ""
var my_name := "Player"
## () -> String: the name to be listed under (net/api.gd hub_name: account username, else guest name, else "" and the
## hub numbers the guest); checked each NAME_CHECK_S, a change is sent as rename
var name_source := Callable()
## the name the hub lists this player under (S_PARTY name)
var hub_name := ""
var top_commander := {}
var commander_session_source := Callable()
var device_id := ""  # ApiC.device_id: the hub lists only the newest connection of one browser
var online := false
var _t = null
var _state := {"members": [], "leader": true, "invites": [], "max": 8}
var _players: Array = []
var _code := ""
var _retry := 0.0
var _manual_msec := -MANUAL_RETRY_MS
var _hello_sent := false
var _waiting := false
var _ping_t := 0.0
var _name_t := 0.0
var _heard_msec := 0


func _init(m, hub_url: String, pname: String) -> void:
	main = m
	url = hub_url
	my_name = pname
	enabled = true


func connect_hub() -> void:
	if _t != null:
		return
	_t = TransportC.new()
	if _t.connect_ws(url) != OK:
		_t = null
		_retry = RETRY_S
		return
	_t.packet.connect(_on_packet)
	_t.peer_disconnected.connect(func(_id: int) -> void: _dropped())
	_hello_sent = false
	_waiting = true


func close_hub() -> void:
	if _t != null:
		_t.close()
	_t = null
	_dropped()


func _dropped() -> void:
	_t = null
	if online or _waiting:
		online = false
		_waiting = false
		_state = {"members": [], "leader": true, "invites": [], "max": 8}
		_players = []
		_code = ""
		hub_name = ""
		top_commander.clear()
		_retry = RETRY_S
		lobbies = null
		kinds = null
		changed.emit()
		lobbies_changed.emit()


## Called every frame by the PartyNet node.
func poll(dt: float) -> void:
	if _t == null:
		_retry -= dt
		if _retry <= 0.0:
			connect_hub()
		return
	_t.poll()
	if _t != null and not _t.is_up() and _t.peer != null and _t.peer.get_connection_status() == MultiplayerPeer.CONNECTION_DISCONNECTED:
		# the socket died before it ever connected (no peer_disconnected is sent then): retry instead of "connecting" forever
		_t.close()
		_dropped()
		_retry = RETRY_S
		return
	if _t == null:
		return
	_name_t -= dt
	if name_source.is_valid() and _name_t <= 0.0:
		_name_t = NAME_CHECK_S
		set_display_name(str(name_source.call()))
	if _t.is_up() and not _hello_sent:
		_hello_sent = true
		_ping_t = PING_S
		_send_presence({"op": "hello", "name": my_name, "dev": device_id})
	if online:
		# (wall time, not dt: a tab back from the background gets one long frame, but its buffered packets came first)
		if Time.get_ticks_msec() - _heard_msec > int(SILENT_S * 1000.0):
			close_hub()  # (a half-open link: the retry makes a fresh one)
			return
		_ping_t -= dt
		if _ping_t <= 0.0:
			_ping_t = PING_S
			_send_presence({"op": "ping"})


func set_display_name(display_name: String) -> void:
	if display_name.is_empty() or my_name == display_name or display_name.to_lower() in ["commander", "player", "guest"]:
		return
	my_name = display_name
	if _hello_sent:
		_send({"op": "rename", "name": my_name})


func _send_presence(d: Dictionary) -> void:
	if commander_session_source.is_valid():
		var session := str(commander_session_source.call())
		if not session.is_empty():
			d["commander_session"] = session
	_send(d)


func _send(d: Dictionary) -> void:
	if _t != null and _t.is_up():
		_t.send(1, HostC._pack(HostC.C_PARTY, d))


func _on_packet(_id: int, data: PackedByteArray) -> void:
	if data.size() < 1:
		return
	var d = bytes_to_var(data.slice(1))
	if not (d is Dictionary):
		return
	_heard_msec = Time.get_ticks_msec()
	match int(data[0]):
		HostC.S_PARTY:
			if d.get("state") is Dictionary:
				me = int(d.get("me", 0))
				_state = d.state
				_players = d.get("players", []) if d.get("players") is Array else []
				_code = str(d.get("code", ""))
				hub_name = str(d.get("name", ""))
				top_commander = d.get("top_commander", {}) if d.get("top_commander") is Dictionary else {}
				online = true
				_waiting = false
				changed.emit()
				if not _rtc_resume_requested:
					_rtc_resume_requested = true
					var saved := load_rtc_resume()
					if not saved.is_empty():
						_send({"op": "rtc_resume", "ticket": str(saved.get("ticket", ""))})
		HostC.S_GO:
			if bool(d.get("rtc_resume_expired", false)):
				save_rtc_resume("", "")
				notice.emit("This browser-hosted match seat is no longer available.")
				return
			rtc_ticket = str(d.get("rtc_ticket", ""))
			rtc_rejoin = bool(d.get("rtc_rejoin", false))
			go_mode = str(d.get("mode", "ffa"))
			if d.get("p2p") is int and int(d.p2p) > 0:
				var ice: Array = (d.get("ice") as Array).filter(func(e) -> bool: return e is Dictionary) if d.get("ice") is Array else []
				p2p_go.emit(str(d.get("key", "")), int(d.p2p), ice, go_mode)
			else:
				go.emit(str(d.get("key", "")), bool(d.get("ranked", false)))
		HostC.S_RTC:
			if d.get("from", 0) is int:
				rtc.emit(int(d.from), str(d.get("k", "")), d.get("d"))
		HostC.S_NOTICE:
			notice.emit(str(d.get("text", "")))
		HostC.S_LOBBIES:
			var ls = d.get("lobbies", [])
			var ks = d.get("kinds", null)
			lobbies = (ls as Array).slice(0, 8).filter(func(e) -> bool: return e is Dictionary) if ls is Array else []
			kinds = (ks as Array).filter(func(k) -> bool: return k in ["ffa", "team", "world"]) if ks is Array else null
			var rk = d.get("ranked_kinds", [])
			ranked_kinds = (rk as Array).filter(func(k) -> bool: return k in ["ffa", "world", "team"]) if rk is Array else []
			var kr = d.get("rooms", {})
			kind_rooms = {}
			if kr is Dictionary:
				for k in ["ffa", "world", "team"]:
					if (kr as Dictionary).get(k) is int and int(kr[k]) >= 1:
						kind_rooms[k] = int(kr[k])
			lobbies_msec = Time.get_ticks_msec()
			lobbies_changed.emit()


## The title card's server line (upstream Session.multiplayer_status): "connected", "connecting" or "offline".
func hub_status() -> String:
	if online:
		return "connected"
	if _t != null or _waiting:
		return "connecting"
	return "offline"


## RETRY (title card and party panel): drop a socket that is still trying and connect again now. False when already
## connected, or when the last manual try was under MANUAL_RETRY_MS ago.
func retry_now() -> bool:
	if online or retry_wait() > 0.0:
		return false
	_manual_msec = Time.get_ticks_msec()
	if _t != null:
		_t.close()
		_dropped()
	_retry = 0.0
	return true


## Seconds until RETRY works again (0 = now).
func retry_wait() -> float:
	return maxf(0.0, float(MANUAL_RETRY_MS - (Time.get_ticks_msec() - _manual_msec)) / 1000.0)


func state() -> Dictionary:
	return _state


func online_players() -> Array:
	var out := _players.duplicate()
	out.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return str(a.name).to_lower() < str(b.name).to_lower())
	return out


func code() -> String:
	return _code


func is_online() -> bool:
	return online


func in_party() -> bool:
	return online and (_state.members as Array).size() >= 2


func is_leader() -> bool:
	return bool(_state.leader)


func join_code(c: String) -> void:
	_send({"op": "join_code", "code": c.strip_edges().to_upper()})


## The leader picks the match: the server tells every member to join it (S_GO), this PC included.
func request_go(ranked: bool, mode := "ffa") -> void:
	_send({"op": "go", "ranked": ranked, "mode": mode})


## The leader hosts the party's match in this browser (player-hosted Casual over WebRTC): the hub tells every member,
## this PC included, to connect (S_GO with p2p). No Stars, no Elo.
func request_p2p(mode := "ffa") -> void:
	_send({"op": "p2p", "mode": mode})


# The hub ticket permits signaling only. The separate seat token is sent directly to the host.
func load_rtc_resume() -> Dictionary:
	var raw = _rtc_resume_storage("return sessionStorage.getItem(key);")
	if raw is String:
		var saved = JSON.parse_string(raw)
		if saved is Dictionary:
			return saved
	return {}


func save_rtc_resume(match_token: String, ticket: String) -> void:
	if match_token.is_empty() or ticket.is_empty():
		_rtc_resume_storage("sessionStorage.removeItem(key);")
	else:
		var value := JSON.stringify({"token": match_token, "ticket": ticket})
		_rtc_resume_storage("sessionStorage.setItem(key, " + JSON.stringify(value) + ");")


func _rtc_resume_storage(script: String):
	if not OS.has_feature("web"):
		return null
	return JavaScriptBridge.eval("(() => { try { const key = " + JSON.stringify("frontline.rtc:" + url) + "; " + script + " } catch (_) {} })()")


## One WebRTC signaling message to a party member through the hub (C_RTC).
func send_rtc(to: int, kind: String, data: Variant) -> void:
	if _t != null and _t.is_up():
		_t.send(1, HostC._pack(HostC.C_RTC, {"to": to, "k": kind, "d": data}))


func act(action: String, uid: int = 0) -> String:
	if not online:
		return "Can't reach the server."
	match action:
		"invite", "accept", "decline", "kick":
			_send({"op": action, "uid": uid})
		"leave":
			_send({"op": "leave"})
	return ""
