# The lobby model for real play: the Casual and Ranked buttons connect to the game server (save.settings.server_url,
# default wss://frontline.henrymc.org/ws) and the match opens on this side as a remote viewer (net/mp_client.gd).
# Same signals as the preview model, so client/ui/lobby.gd needs no changes beyond the model it is given.
class_name NetLobbyModel
extends "res://net/lobby_model.gd"

const DEFAULT_URL := "wss://frontline.henrymc.org/ws"
const SiteC := preload("res://net/site.gd")
const CONNECT_TIMEOUT := 12.0
const PARTY_ROOM_WAIT := 1.6

var main
var party = null
var token_getter := Callable()
var _node: Node
var _entered := false
## Quick Play (net/quick_play.gd): told when a join enters, or is refused (a "not now" keeps the player in line)
var quick_play = null


func _init(m) -> void:
	main = m
	auto_advance = false
	queue_title = "CONNECTING"
	queue_text = "Connecting to the server…"


func server_url() -> String:
	return str(main.save.get("settings", {}).get("server_url", SiteC.ws_url(DEFAULT_URL)))


## The party hub (net/party_net_model.gd): its leader picks the match for everyone, and the server's go
## starts the join on every member's PC, this one included.
func bind_party(p) -> void:
	party = p
	p.go.connect(func(key: String, ranked: bool) -> void:
		if room_of_mode(p.go_mode) != 1:
			# the party's hub is room 1: the room it is going to learns the party (its key and size) from the room sync
			# within a second, so wait for it before this PC connects
			await (Engine.get_main_loop() as SceneTree).create_timer(PARTY_ROOM_WAIT).timeout
		_connect(ranked, key, p.go_mode))
	if p.has_signal("p2p_go"):
		p.p2p_go.connect(_p2p_go)
		p.rtc.connect(_rtc_in)


# ---- player-hosted Casual (WebRTC): the party leader's browser runs the match ----
const P2P_TIMEOUT := 25.0
const RTC_HOLD_MS := 15000
var _rtc_held: Array = []  # [msec, from, kind, data]: offers that came before this side's node existed


## A browser here can host or join a player-hosted match (WebRTC is in every web export; a native build needs the
## webrtc-native library).
static var _p2p_ok := -1

static func p2p_available() -> bool:
	if _p2p_ok < 0:
		_p2p_ok = 0
		if ClassDB.class_exists("WebRTCPeerConnection"):
			if OS.has_feature("web"):
				_p2p_ok = 1
			else:
				var c := WebRTCPeerConnection.new()
				# (without the library, initialize answers OK from a stub and no data channel can be made)
				if c.initialize({"iceServers": []}) == OK and c.create_data_channel("probe", {"negotiated": true, "id": 1}) != null:
					_p2p_ok = 1
				c.close()
	return _p2p_ok == 1


## Hosting needs a computer: a phone's or tablet's browser stops a background tab at once, and its CPU runs the whole
## match for everyone.
func can_host_p2p() -> bool:
	var touch := false
	if main.get("client") != null and main.client.get("ctx") != null:
		touch = bool(main.client.ctx.get("touch_device"))
	return p2p_available() and not touch


## The leader's "Host": the hub tells every member, this PC included, to connect (S_GO with p2p).
func host_party(mode := "ffa") -> void:
	if party == null or not party.is_online():
		main.notify("Can't reach the server.", "bad")
	elif not party.in_party():
		main.notify("Invite friends to your party first.", "bad")
	elif not party.is_leader():
		main.notify("Your party leader picks the match.", "bad")
	elif not can_host_p2p():
		main.notify("Hosting needs a computer browser.", "bad")
	else:
		party.request_p2p(mode)


func _rtc_signal(to: int, kind: String, data) -> void:
	if party != null:
		party.send_rtc(to, kind, data)


func _rtc_in(from: int, kind: String, data) -> void:
	if _node != null and is_instance_valid(_node) and _node.has_method("rtc_in"):
		_node.rtc_in(from, kind, data)
	else:
		var now := Time.get_ticks_msec()
		_rtc_held = _rtc_held.filter(func(h: Array) -> bool: return now - int(h[0]) < RTC_HOLD_MS)
		if _rtc_held.size() < 64:
			_rtc_held.append([now, from, kind, data])


func _flush_rtc() -> void:
	var held := _rtc_held
	_rtc_held = []
	var now := Time.get_ticks_msec()
	for h: Array in held:
		if now - int(h[0]) < RTC_HOLD_MS:
			_rtc_in(int(h[1]), str(h[2]), h[3])


func _p2p_go(_key: String, host_uid: int, ice: Array, mode: String) -> void:
	leave()
	_entered = false
	if host_uid == party.me:
		_node = main.net_host_p2p(ice, _rtc_signal)
		if _node == null:
			_fail("Could not host the match in this browser.")
			return
		_flush_rtc()
		_entered = true
		main.notify("You're hosting. Keep this tab in front: the match pauses for everyone while it's hidden.", "info")
		match_starting.emit({"ranked": false, "online": true, "map": "World", "host": "you", "mode": mode})
		return
	var gen := _generation
	var resume := str(party.load_rtc_resume().get("token", "")) if party.rtc_rejoin else ""
	var persist := Callable(party, "save_rtc_resume").bind(party.rtc_ticket)
	_node = main.net_join_p2p(party.me, host_uid, ice, _rtc_signal, party.hub_name if party.hub_name != "" else player_name, resume, persist)
	if _node == null:
		_fail("This browser can't join a match a friend hosts." if not p2p_available() else "Could not start the connection.")
		return
	_flush_rtc()
	queue_state.emit(true, 0.0)
	_node.entered.connect(func() -> void:
		if gen != _generation:
			return
		_entered = true
		queue_state.emit(false, 0.0)
		match_starting.emit({"ranked": false, "online": true, "map": "World", "host": "party leader", "mode": mode}))
	_node.rejected.connect(func(reason: String) -> void:
		if gen == _generation: _fail(_reason_text(reason)))
	await (Engine.get_main_loop() as SceneTree).create_timer(P2P_TIMEOUT).timeout
	if gen == _generation and not _entered and _node != null:
		var failed: bool = is_instance_valid(_node) and _node.transport != null and _node.transport.rtc_failed()
		_fail("Couldn't reach your party leader's game: one of your networks blocks direct links." if failed else "Your party leader's game did not answer.")


## True when the party took over the join (a follower may not pick; a leader asks the server to send all in).
func configure_identity(username: String, rating: int, authenticated: bool) -> void:
	super.configure_identity(username, rating, authenticated)
	if party != null:
		party.set_display_name(username)


func _party_gate(ranked: bool, mode: String) -> bool:
	if party == null or not party.in_party():
		return false
	if not party.is_leader():
		main.notify("Your party leader picks the match.", "bad")
		return true
	party.request_go(ranked, mode)
	return true


func join_casual(mode := "ffa") -> void:
	if not _party_gate(false, mode):
		_connect(false, "", mode)


## (the server checks the account: a guest is refused with account_required; the title's RANKED cards ask for a log
## in first, the Multiplayer window's buttons are off while signed out)
func join_ranked(mode := "ffa") -> void:
	if not _party_gate(true, mode):
		_connect(true, "", mode)


## The fixed public rooms (CUSTOM, owner 2026-12-17): a free-for-all is room 1 (/ws, the party hub), World room 2 (/ws2), a
## team game room 3 (/ws3), as the server's S_LOBBIES "rooms" says; a server that sends none has one room for every kind.
func room_of_mode(mode: String) -> int:
	var kr: Dictionary = party.kind_rooms if party != null and party.get("kind_rooms") is Dictionary else {}
	if kr.is_empty():
		return 1
	var k := "team" if mode in ["teams", "team"] else ("world" if mode == "world" else "ffa")
	return int(kr.get(k, 1))


func room_url(n: int) -> String:
	var u := server_url()
	if n <= 1 or not u.ends_with("/ws"):
		return u
	return u.trim_suffix("/ws") + "/ws%d" % n


func _fixed_rooms() -> bool:
	return party != null and party.get("kind_rooms") is Dictionary and not party.kind_rooms.is_empty()


## The second game room (CUSTOM: one server process holds one room, so a busy public match used to leave everyone else
## waiting): the same site's /ws2. Only the default URL has one; a custom server_url has no second room.
func alt_url() -> String:
	if _fixed_rooms():
		return ""
	var u := server_url()
	return u.trim_suffix("/ws") + "/ws2" if u.ends_with("/ws") else ""


func _saved_match_token() -> String:
	return MPNode.saved_resume(server_url())


func resume_from_title() -> void:
	if main.state != "menu" or _node != null:
		return
	var resume := MPNode.saved_resume(server_url())
	if not resume.is_empty():
		_connect(false, "", "", resume)
		return
	for n in [2, 3]:  # (a seat saved on room 2 or 3; the hub's room list may not have arrived yet)
		var r := MPNode.saved_resume(room_url(n))
		if not r.is_empty() and room_url(n) != server_url():
			_resume_room = n
			_connect(false, "", "", r)
			return


var _resume_room := 0  # (a saved seat in room 2 or 3: _connect resumes on that room's socket)


func _connect(ranked: bool, party_key := "", mode := "ffa", resume := "", alt := false) -> void:
	leave()
	_entered = false
	var gen := _generation
	var token := str(main.save.get("settings", {}).get("session_token", ""))
	var url := alt_url() if alt else room_url(_resume_room if _resume_room > 1 and not resume.is_empty() else room_of_mode(mode))
	_resume_room = 0
	_node = main.net_join(url, player_name, token, false, party_key, mode, ranked, resume)
	if _node == null:
		if resume.is_empty():
			_fail("Could not start the connection.")
		return
	queue_state.emit(true, 0.0)
	_node.entered.connect(func() -> void:
		if gen != _generation:
			return
		_entered = true
		queue_state.emit(false, 0.0)
		if quick_play != null:
			quick_play.entered()
		match_starting.emit({"ranked": bool(main.net_hello.get("ranked", ranked)), "online": true, "map": "World", "host": "server"}))
	_node.rejected.connect(func(reason: String) -> void:
		if gen != _generation:
			return
		if not resume.is_empty() and reason == "resume_expired":
			leave()
			return
		# this room is taken or the wrong mode: try the second room once before queueing (a party stays on one server)
		if not alt and party_key.is_empty() and resume.is_empty() and not alt_url().is_empty() \
				and reason in ["match_started", "match_full", "mode_unavailable", "skill_range"]:
			_connect(ranked, party_key, mode, resume, true)
			return
		if quick_play != null and quick_play.refused(reason):
			leave()
			main.notify("That match just started or filled up: you're in line for the next one.", "info")
			return
		_fail(_reason_text(reason)))
	_node.result.connect(func(r: Dictionary) -> void:
		match_result.emit(r)
		main.notify("%s: #%d  Elo %d → %d" % ["Ranked" if r.get("ranked", false) else "Result", int(r.placement), int(r.elo_before), int(r.elo_after)], "info"))
	await (Engine.get_main_loop() as SceneTree).create_timer(CONNECT_TIMEOUT).timeout
	if gen == _generation and not _entered and _node != null:
		if quick_play != null:
			quick_play.refused("timeout")
		_fail("The server did not answer. Try again in a moment.")


func _reason_text(reason: String) -> String:
	match reason:
		"account_required": return "This match needs an account. Log in from the Account screen."
		"invalid_session": return "Your session expired. Log in again."
		"party_too_big": return "There are not enough seats for your whole party. Try again next round."
		"resume_expired": return "This match seat is no longer available. Join again to look for a new match."
		"match_full": return "The match is full."
		"match_started": return "A match is already under way. Try again when it ends: the next waiting room opens right after."
		"mode_unavailable": return "The current match uses a different mode. Try again next round."
		"already_joined": return "This account is already in the match."
		"skill_range": return "This ranked room is for players with a different rating. You will get the next one."
	return "The server refused the connection."


func _fail(text: String) -> void:
	leave()
	main.notify(text, "bad")


func leave() -> void:
	_generation += 1
	if _node != null and not _entered:
		if is_instance_valid(_node):
			_node.queue_free()
	_node = null
	if _queued_at >= 0:
		_queued_at = -1
	queue_state.emit(false, 0.0)
	_lobby.clear()
	lobby_updated.emit({})


## Casual: this PC runs the match (desktop only); friends join by address.
func host_local() -> void:
	leave()
	_node = main.net_host_local()
	if _node == null:
		_fail("Could not host a match on this PC.")
		return
	_entered = true
	var ips := []
	for a in IP.get_local_addresses():
		if a.count(".") == 3 and not a.begins_with("127.") and not a.begins_with("169.254."):
			ips.append(a)
	main.notify("Hosting on port 8070. Friends join with %s:8070" % (ips[0] if not ips.is_empty() else "your IP"), "info")
	match_starting.emit({"ranked": false, "online": true, "map": "World", "host": "this PC"})


## host:port (or a bare host, port 8070) is a player's PC over ENet (desktop builds); a ws:// or wss:// URL is
## a server over WebSocket (any build; a browser has no ENet, so it takes only these).
func join_address(addr: String) -> void:
	leave()
	var gen := _generation
	var a := addr.strip_edges()
	if a == "":
		return
	var ws := a.begins_with("ws://") or a.begins_with("wss://")
	if not ws and OS.has_feature("web"):
		_fail("In a browser, join with a ws:// or wss:// address.")
		return
	if not ws and not ":" in a:
		a += ":8070"
	_node = main.net_join(a, player_name, "", not ws)
	if _node == null:
		_fail("Could not start the connection.")
		return
	queue_state.emit(true, 0.0)
	_node.entered.connect(func() -> void:
		if gen != _generation:
			return
		_entered = true
		queue_state.emit(false, 0.0)
		match_starting.emit({"ranked": false, "online": true, "map": "World", "host": a}))
	_node.rejected.connect(func(reason: String) -> void:
		if gen == _generation: _fail(_reason_text(reason)))
	await (Engine.get_main_loop() as SceneTree).create_timer(CONNECT_TIMEOUT).timeout
	if gen == _generation and not _entered and _node != null:
		_fail("Nobody answered at %s." % a)
