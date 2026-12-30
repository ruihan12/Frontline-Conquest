# Glue node: owns a transport and either an MPHost (server / player host) or an MPClient (viewer), and pumps
# the transport every frame. Created by main.gd _net_boot from command-line flags:
#   server:  godot --headless --path . -- --server --port=8070 [--bots=40] [--map=0:0] [--max=8] [--enet]
#   viewer:  godot --path . -- --connect=ws://host:8070 [--name=Bob]
class_name MPNode
extends Node

const HostC = preload("res://net/mp_host.gd")
const ClientC = preload("res://net/mp_client.gd")
const TransportC = preload("res://net/transport.gd")
const PartyServiceC = preload("res://net/party_service.gd")
const TeamsC = preload("res://net/teams.gd")
const TurnIceC = preload("res://net/turn_ice.gd")

var g
var transport
var host
var client
var role := ""
var server_peers := {}
var party_service  # server: the party hub
var requested_mode := ""
var mixed_modes := false
var _mode_locked := false
var party := ""    # client: the party key named when joining a match
var joined := false
var player_name := "Player"
var connected_ok := false
var _ws_url := ""
var _enet_url := ""
var _retrying := false
var _retry_until := 0
var _retry_at := 0
const RETRY_INTERVAL_MS := 2200
var status := "idle"
signal rejected(reason: String)
signal connected
signal entered  # the host accepted us and the round has started on this side
signal result(data: Dictionary)
var _entered := false
var _result_sent := false
var token := ""  # client: the session token sent when joining
var api_base := "http://127.0.0.1:8071/api/v1"
var internal_key := ""
var ranked := false
## FRONTLINE_RANKED=pick: each room is casual or ranked, picked by its first join (C_JOIN "ranked"); between rooms
## the server goes back to casual. Ranked rooms need the account service (INTERNAL_KEY): without it none are offered.
var ranked_pick := false
var requested_ranked := false  # client: ask for a ranked room (C_JOIN "ranked")
## CUSTOM (owner 2026-12-17, "1 mixed (IRL maps), 1 world dedicated, and 1 team mixed, like upstream"): one server process
## holds one match, so the public matches are three fixed rooms: FRONTLINE_MODE=ffa (free-for-all on a rotating real-world
## map), world (World only), teams (team games). Each is casual or ranked by its first join (FRONTLINE_RANKED=pick).
## FRONTLINE_ROOM (1..3) names the room to the others: they trade lobby entries and party sizes through the account
## service (/internal/room-sync), so the title's cards and a party's go see all three. Empty: the older mixed room.
var fixed_kind := ""
var room_no := 0
var _peer_rooms: Array = []
var _peer_kinds: Array = []
var _peer_ranked_kinds: Array = []
var _peer_parties := {}
var _sync_t := 0.0
var _sync_busy := false
var _spawn_wait := 0.0
# player-hosted (WebRTC) viewer: the host's page is the server. A hidden tab stops its frames (browsers pause a
# background page's game loop), so the match pauses for everyone; HOST_QUIET_MS without a packet says so, and
# HOST_GONE_MS ends it as if the host had left.
var _p2p := false
var _rtc_match := {}
var _heard_ms := 0
var _host_quiet := false
const HOST_QUIET_MS := 4000
const HOST_GONE_MS := 90000
var autospawn := false
var _spawned := false
var local_player := false
var _pending := []
var _end_wait := 0.0
var _last_args := []
const NEXT_MATCH_AFTER := 25.0  # seconds the end screen stays up before the server starts the next match
var netlog := false
var _log_t := 0.0
# server telemetry (one journal line per window; FRONTLINE_TELEMETRY_SECS, default 10, 0 = off). While nobody is
# connected the line comes once a minute instead, so an idle server's journal stays quiet.
var tele_secs := 10.0
var _tele_ms0 := 0
var _tele_ticks0 := 0
var _tele_bytes0 := 0
var _tele_packets0 := 0
var _tele_drops0 := 0
var _tele_held0 := 0
var _tele_desync0 := 0
var _tele_skips0 := 0
var _tele_us_last := 0
var _tele_us_sum := 0
var _tele_us_max := 0
var _tele_frames := 0
var _tele_quiet := 0
const TELE_IDLE_EVERY := 6


func start_server(main, port: int, bots: int, map_tab: int, map_i: int, max_humans: int, use_enet := false, rtc := {}) -> int:
	g = main
	role = "server"
	transport = TransportC.new()
	var err: int
	if not rtc.is_empty():
		err = transport.listen_rtc(rtc.ice, rtc.signal)
	else:
		err = transport.listen_enet(port, max_humans) if use_enet else transport.listen_ws(port)
	if err != OK:
		status = "listen failed (%d)" % err
		return err
	host = HostC.new(g, func(peer: int, pkt: PackedByteArray) -> void:
		if server_peers.has(peer):
			transport.send(peer, pkt))
	host.max_humans = max_humans
	host.peer_open = func(p: int) -> bool: return transport.can_send(p)
	if OS.has_environment("FRONTLINE_TELEMETRY_SECS"):
		tele_secs = maxf(0.0, float(OS.get_environment("FRONTLINE_TELEMETRY_SECS")))
	if OS.has_environment("FRONTLINE_VOTE_MIN"):
		host.vote_min = clampi(int(OS.get_environment("FRONTLINE_VOTE_MIN")), 1, HostC.VOTE_MIN)
	if OS.has_environment("FRONTLINE_LOBBY_SECS"):
		host.lobby_secs = clampf(float(OS.get_environment("FRONTLINE_LOBBY_SECS")), 5.0, 600.0)
	if not use_enet or DisplayServer.get_name() == "headless":
		g.net_dedicated = DisplayServer.get_name() == "headless"
	if g.net_dedicated and g.names != null:
		g.names.set_process(false)
		g.names.hide()
	api_base = OS.get_environment("FRONTLINE_API") if OS.has_environment("FRONTLINE_API") else api_base
	internal_key = OS.get_environment("INTERNAL_KEY")
	ranked = OS.get_environment("FRONTLINE_RANKED") == "1"
	ranked_pick = OS.get_environment("FRONTLINE_RANKED") == "pick"
	host.ranked = ranked
	# team games: FRONTLINE_MODE=teams, FRONTLINE_TEAM_PLAYERS = a team room's places (4-30, default upstream's 1.5 x the free-for-all places) before the team list
	# fits them (net/teams.gd team_slots: Humans Vs Nations has half as many people, as many nations join them)
	mixed_modes = OS.get_environment("FRONTLINE_MODE") == "mixed"
	match OS.get_environment("FRONTLINE_MODE"):
		"ffa": fixed_kind = "ffa"
		"world": fixed_kind = "world"
		"teams": fixed_kind = "team"
	if OS.has_environment("FRONTLINE_TEAM_CONFIG") and str(OS.get_environment("FRONTLINE_TEAM_CONFIG")) in ["2", "3", "4", "5", "6", "7", TeamsC.DUOS, TeamsC.TRIOS, TeamsC.QUADS, TeamsC.HVN]:
		host.team_fixed = str(OS.get_environment("FRONTLINE_TEAM_CONFIG"))  # CUSTOM: a room can keep one team list (server env)
	room_no = clampi(int(OS.get_environment("FRONTLINE_ROOM")), 0, 8) if OS.has_environment("FRONTLINE_ROOM") else 0
	if OS.get_environment("FRONTLINE_MODE") == "teams" or mixed_modes:
		host.team_game = true
		host.team_players = _team_players()
		host.team_expected = host.team_players
	if ranked_pick and internal_key == "":
		push_warning("FRONTLINE_RANKED=pick without INTERNAL_KEY: only casual rooms are offered")
	if internal_key != "":
		host.join_gate = _gate_join
		host.on_end = _report_result
		if OS.has_environment("FRONTLINE_REPLAY_DIR"):  # the account service's replay folder (schema v7)
			host.replay_dir = OS.get_environment("FRONTLINE_REPLAY_DIR")
			host.on_replay = _replay_ready
		host.awards_stars = true  # accounts are paid their Stars by the account server (see _report_result)
	elif ranked:
		push_warning("FRONTLINE_RANKED=1 without INTERNAL_KEY: results will not be reported")
	if not host.join_gate.is_valid():  # (the first join picks a room's kind: _join_match)
		host.join_gate = func(peer: int, d: Dictionary) -> void: _join_match(peer, d, str(d.get("name", "")))
	party_service = PartyServiceC.new(func(peer: int, t: int, payload) -> void: transport.send(peer, HostC._pack(t, payload)))
	_wire_party()
	host.party_joined = party_service.match_joined
	host.party_left = party_service.match_left
	transport.peer_connected.connect(func(id: int) -> void: server_peers[id] = true)
	transport.peer_disconnected.connect(func(id: int) -> void:
		server_peers.erase(id)
		party_service.peer_left(id)
		if (use_enet or not rtc.is_empty()) and not host._capital_seats() and not host._holds_preplay_seats():
			host.leave(id)
		else:
			host.transport_lost(id))
	if OS.has_environment("FRONTLINE_ICE"):
		var ice = JSON.parse_string(OS.get_environment("FRONTLINE_ICE"))
		if ice is Array and not (ice as Array).is_empty():
			party_service.ice = ice
		else:
			push_warning("FRONTLINE_ICE is not a JSON array: the default STUN servers are used")
	var turn: Node = TurnIceC.new()
	if turn.configure_from_env():
		add_child(turn)
		party_service.ice_source = turn.fetch
		print("MPSERVER turn relay on (Cloudflare key %s..., credentials %d s)" % [turn.key_id.left(6), turn.ttl])
	elif OS.has_environment("FRONTLINE_TURN_KEY_ID") or OS.has_environment("FRONTLINE_TURN_KEY_TOKEN"):
		push_warning("FRONTLINE_TURN_KEY_ID needs 32 hex characters and FRONTLINE_TURN_KEY_TOKEN must be set: TURN is off")
		turn.free()
	else:
		turn.free()
	transport.packet.connect(func(id: int, data: PackedByteArray) -> void:
		if data.size() > 1 and data[0] == HostC.C_PARTY:
			if data.size() <= 512:
				party_service.on_message(id, bytes_to_var(data.slice(1)))
		elif data.size() > 1 and data[0] == HostC.C_RTC:
			if data.size() <= 16384:
				party_service.on_rtc(id, bytes_to_var(data.slice(1)))
		else:
			host.on_message(id, data))
	party_service.lobby_list = lobby_list
	if not internal_key.is_empty() and not use_enet and rtc.is_empty():
		party_service.commander_lookup = func(session: String, done: Callable) -> void:
			_api("/internal/verify-session", {"token": session, "hub_stats": true}, done)
	if fixed_kind == "world":
		map_tab = 0
		map_i = g.UpstreamMaps.index_of(WORLD_ID)
	elif fixed_kind != "":
		map_tab = 0
		map_i = _irl_map(-1)
	_pending = [map_tab, map_i, bots]
	_last_args = [map_tab, map_i, bots]
	status = "listening on %d" % port
	return OK


## A player's PC hosts a casual match: this process runs the sim and plays nation 1, others connect over ENet.
func start_local_host(main, port: int, bots: int, max_humans: int) -> int:
	var err: int = start_server(main, port, bots, int(main.map_tab), int(main.map_i), max_humans, true)
	if err != OK:
		return err
	role = "server"
	local_player = true
	host.host_is_player = true
	return OK


## A party leader's browser hosts a casual match over WebRTC (player-hosted Casual): this page runs the sim and plays
## nation 1; party members connect straight to it (the hub only carried the offers). No Stars, no Elo.
## rtc = {ice: [...], signal: (to_hub_uid, kind, data) -> void}; feed the hub's S_RTC to rtc_in.
func start_p2p_host(main, rtc: Dictionary, bots: int, max_humans: int) -> int:
	var err: int = start_server(main, 0, bots, int(main.map_tab), int(main.map_i), max_humans, false, rtc)
	if err != OK:
		return err
	local_player = true
	host.host_is_player = true
	host.p2p = true
	status = "hosting"
	return OK


## A party member's side of start_p2p_host: rtc = {me: my hub uid, host: the leader's hub uid, ice, signal}.
func start_p2p_client(main, pname: String, rtc: Dictionary) -> int:
	return start_client(main, "", pname, false, rtc)


## One signaling message from the hub (S_RTC) for this match's link(s).
func rtc_in(from: int, kind: String, data) -> void:
	if transport != null:
		transport.rtc_in(from, kind, data)


func start_client(main, url: String, pname: String, use_enet := false, rtc := {}, resume := "") -> int:
	g = main
	role = "client"
	player_name = pname
	transport = TransportC.new()
	var err: int
	if not rtc.is_empty():
		_p2p = true
		_rtc_match = rtc
		err = _connect_match_transport()
	elif use_enet:
		_enet_url = url
		err = _connect_match_transport()
	else:
		_ws_url = url
		err = _connect_match_transport()
	if err != OK:
		status = "connect failed (%d)" % err
		return err
	client = ClientC.new(g, func(pkt: PackedByteArray) -> void: transport.send(1, pkt))
	client.resume_token = str(_rtc_match.get("resume", resume))
	_rtc_match.erase("resume")
	_wire_client()
	status = "connecting"
	return OK


# A reload keeps the match credential in this browser tab only. The endpoint scopes it to one server.
func _resume_storage(script: String):
	return _web_resume_storage(_ws_url, script)


static func _web_resume_storage(url: String, script: String):
	if not OS.has_feature("web") or url.is_empty():
		return null
	return JavaScriptBridge.eval("(() => { try { const key = " + JSON.stringify("frontline.resume:" + url) + "; " + script + " } catch (_) {} })()")


static func saved_resume(url: String) -> String:
	var saved = _web_resume_storage(url, "return sessionStorage.getItem(key);")
	return saved if saved is String and saved.length() == 64 else ""


func _save_resume() -> void:
	if bool(g.net_hello.get("capital_resume", false)):
		var persist: Callable = _rtc_match.get("persist", Callable())
		if persist.is_valid():
			persist.call(client.resume_token)
		_resume_storage("sessionStorage.setItem(key, " + JSON.stringify(client.resume_token) + ");")


func _clear_resume() -> void:
	var persist: Callable = _rtc_match.get("persist", Callable())
	if persist.is_valid():
		persist.call("")
	_resume_storage("sessionStorage.removeItem(key);")


func _connect_match_transport() -> int:
	if not _rtc_match.is_empty():
		return transport.connect_rtc(int(_rtc_match.me), int(_rtc_match.host), _rtc_match.ice, _rtc_match.signal)
	if not _enet_url.is_empty():
		var parts := _enet_url.split(":")
		return transport.connect_enet(parts[0], int(parts[1]) if parts.size() > 1 else 8070)
	return transport.connect_ws(_ws_url)


func _wire_client() -> void:
	transport.packet.connect(func(_id: int, data: PackedByteArray) -> void:
		_heard_ms = Time.get_ticks_msec()
		client.on_message(data)
		if not data.is_empty():
			match data[0]:
				HostC.S_HELLO:
					_save_resume()
				HostC.S_REJECT, HostC.S_END:
					_clear_resume()
		if _retrying and not data.is_empty() and data[0] == HostC.S_HELLO:
			_retrying = false
			status = "connected"
			g.notify("Reconnected to the match.", "good"))
	transport.peer_disconnected.connect(func(_id: int) -> void: _lost_connection())


func _lost_connection() -> void:
	var was := status
	status = "disconnected"
	if _p2p and not bool(g.net_hello.get("capital_resume", false)):
		if was != "disconnected" and _entered:
			_host_gone()
		return
	if not _entered or client.resume_token.is_empty() or (g.state != "play" and not (g.state == "pick" and bool(g.net_hello.get("capital_resume", false)))):
		return
	if not _enet_url.is_empty() and not bool(g.net_hello.get("capital_resume", false)):
		return
	if not _retrying:
		_retrying = true
		_retry_until = Time.get_ticks_msec() + HostC.RESUME_GRACE_MS
		_retry_at = 0
		g.notify("Connection lost. Reconnecting…", "info")


func _poll_reconnect() -> void:
	var now := Time.get_ticks_msec()
	if not bool(g.net_hello.get("capital_resume", false)) and now >= _retry_until:
		_retrying = false
		client.rejected = "resume_expired"
		return
	if now < _retry_at:
		return
	_retry_at = now + (8000 if _p2p else RETRY_INTERVAL_MS)
	transport.close()
	transport = TransportC.new()
	joined = false
	if _connect_match_transport() == OK:
		_wire_client()


func leave_match() -> void:
	if client != null and client.started:
		transport.send(1, HostC._pack(HostC.C_LEAVE, {}))
		transport.poll()  # flush queued ENet traffic before the node releases the transport
		_clear_resume()


func _exit_tree() -> void:
	# close the link on every kind: the other side hears "left" at once. A WebSocket or ENet transport is never freed
	# by itself (its signal lambdas hold it), so leaving kept the socket open and the server kept the seat for good.
	if transport != null:
		transport.close()


## Player-hosted viewer: tell the player when the host's page went quiet, and give up after HOST_GONE_MS.
func _watch_host() -> void:
	var quiet := Time.get_ticks_msec() - _heard_ms
	if quiet >= HOST_GONE_MS:
		status = "disconnected"
		_host_gone()
	elif quiet >= HOST_QUIET_MS and not _host_quiet:
		_host_quiet = true
		g.notify("The host's game is paused (their tab may be in the background).", "warn")
	elif quiet < HOST_QUIET_MS and _host_quiet:
		_host_quiet = false
		g.notify("The host is back.", "good")


func _host_gone() -> void:
	g.notify("The host left the match.", "bad")
	if g.state in ["pick", "play"]:
		get_tree().create_timer(3.0).timeout.connect(func() -> void:
			if is_instance_valid(self) and is_inside_tree() and g.state in ["pick", "play"]:
				g._to_menu())


## The sim's cost so far in microseconds: the attack pass, the AI pass and the end of each tick (main.gd keeps these
## running totals in `prof`). The difference between two frames is that frame's sim work.
func _sim_us() -> int:
	return int(g.prof.get("atk", 0)) + int(g.prof.get("ai", 0)) + int(g.prof.get("eco", 0))


## One telemetry call per frame. Returns the line to print when a window has just ended (and someone is connected, or
## a minute of idle windows has gone by), else "".
func _telemetry() -> String:
	var cur := _sim_us()
	var d := cur - _tele_us_last
	_tele_us_last = cur
	if d > 0:
		_tele_us_sum += d
		_tele_us_max = maxi(_tele_us_max, d)
	_tele_frames += 1
	var now := Time.get_ticks_msec()
	if _tele_ms0 == 0:
		_tele_ms0 = now
		_tele_ticks0 = int(g.ticks_done)
		return ""
	var win := float(now - _tele_ms0) / 1000.0
	if win < tele_secs:
		return ""
	var ticks := int(g.ticks_done) - _tele_ticks0
	var bytes: int = transport.sent_bytes - _tele_bytes0
	var packets: int = transport.sent_packets - _tele_packets0
	var drops: int = transport.dropped_sends - _tele_drops0
	var skips: int = host.skipped_closed - _tele_skips0
	var humans: int = host.human_count()
	var line := "MPSERVER telemetry win=%.0fs state=%s ticks/s=%.1f tick_ms=%.1f frame_sim_max_ms=%.1f fps=%.0f peers=%d humans=%d tx_kb/s=%.1f tx_b/tick=%d pkts/s=%.0f drops=%d skipped=%d held=%d desyncs=%d mem_mb=%d" % [
		win, str(g.state), ticks / win, (_tele_us_sum / 1000.0 / ticks) if ticks > 0 else 0.0, _tele_us_max / 1000.0, _tele_frames / win,
		server_peers.size(), humans, bytes / 1024.0 / win, (bytes / ticks) if ticks > 0 else 0, packets / win, drops, skips, host.held_ticks - _tele_held0, host.desync_reports - _tele_desync0,
		OS.get_static_memory_usage() / 1048576]
	_tele_ms0 = now
	_tele_ticks0 = int(g.ticks_done)
	_tele_bytes0 = transport.sent_bytes
	_tele_packets0 = transport.sent_packets
	_tele_drops0 = transport.dropped_sends
	_tele_skips0 = host.skipped_closed
	_tele_held0 = host.held_ticks
	_tele_desync0 = host.desync_reports
	_tele_us_sum = 0
	_tele_us_max = 0
	_tele_frames = 0
	if server_peers.is_empty():
		_tele_quiet += 1
		if _tele_quiet < TELE_IDLE_EVERY:
			return ""
	_tele_quiet = 0
	return line


func _dbg(m: String) -> void:
	var f := FileAccess.open("/tmp/mpnode.log", FileAccess.READ_WRITE if FileAccess.file_exists("/tmp/mpnode.log") else FileAccess.WRITE)
	f.seek_end()
	f.store_line(m)
	f.close()

## The public-match list the party hub sends the title screen (upstream LobbyDirectory's list, Quick Play cards):
## this server's one match as a lobby {id, map, map_name, max, players, starts_in, joinable, mode, teams, live,
## waiting} and the kinds of public match it offers. A mixed server whose mode no join has picked yet lists the
## room once per kind (the first join picks it). `waiting`: CUSTOM (owner 2026-11-29) the countdown holds until a
## second player is in, so starts_in doesn't count down.
const LOBBIES_EVERY := 1.0
var _lobbies_t := 0.0


func lobby_list() -> Dictionary:
	var d := _own_lobbies()
	if room_no <= 0:
		return d
	# (the fixed rooms: the other rooms' entries and kinds from the room sync, each entry tagged with its room)
	var lobbies: Array = d.lobbies
	for e in _peer_rooms:
		if e is Dictionary and int(e.get("room", 0)) != room_no and lobbies.size() < 8:
			lobbies.append(e)
	var kinds: Array = d.kinds
	for k in _peer_kinds:
		if not k in kinds:
			kinds.append(k)
	d["rooms"] = {"ffa": 1, "world": 2, "team": 3}
	if not _peer_ranked_kinds.is_empty() or d.has("ranked_kinds"):
		var rk: Array = d.get("ranked_kinds", [])
		for k in _peer_ranked_kinds:
			if not k in rk:
				rk.append(k)
		d["ranked_kinds"] = rk
	return d


## (a party formed on the hub room may go to another room: that room knows its key and size from the room sync)
func _wire_party() -> void:
	host.party_valid = func(key: String) -> bool: return party_service.key_alive(key) or _peer_parties.has(key)
	host.party_size = func(key: String) -> int: return party_service.size_for_key(key) if party_service.key_alive(key) else int(_peer_parties.get(key, 0))


func _own_lobbies() -> Dictionary:
	var kinds: Array = offered_kinds()
	var out: Array = []
	if host == null or local_player or g == null or g.state == "menu":
		return {"lobbies": out, "kinds": kinds}
	var players: int = host.human_count()
	var mx: int = mini(host.max_humans, host.team_expected) if host.team_game and host.team_expected > 0 else host.max_humans
	var waiting: bool = players < (2 if host.team_game else 1)  # (upstream: the countdown runs from the first player; a team game needs two)
	var left := float(host.lobby_left)
	var joinable: bool = host.lobby and not host.ended and players < mx and (players == 0 or left >= HostC.JOIN_CLOSE_SECS)
	var up_id: String = g.UpstreamMaps.id_at(int(g.map_i))
	var kind := room_kind()
	var entry := {"id": "m%d" % host.started_ms, "map": up_id, "map_name": _map_name(up_id),
		"max": mx, "players": players, "starts_in": maxf(0.0, left), "joinable": joinable, "mode": kind,
		"live": not host.lobby, "waiting": waiting}
	if host.team_game and host.team_config != "":
		entry["teams"] = TeamsC.wire(host.team_config)
	if ranked:
		entry["ranked"] = true
	out.append(entry)
	# a room no join has picked yet is offered once per kind, casual and ranked (the first join picks it: _join_match)
	var rkinds: Array = ranked_kinds()
	if _can_switch():
		for want_r in [false, true]:
			for k in (rkinds if want_r else kinds):
				if _kind_fits(str(k)) and want_r == ranked:
					continue
				if want_r and not ranked_pick:
					continue
				var other := entry.duplicate()
				other.erase("teams")
				other.erase("ranked")
				if want_r:
					other["ranked"] = true
				other["mode"] = k
				other["id"] = str(entry.id) + ("r" if want_r else "") + str(k)
				var mid: String = WORLD_ID if k == "world" else g.UpstreamMaps.id_at(int(_last_args[1]) if _last_args.size() > 1 else 0)
				if want_r and _kind_fits(str(k)):
					mid = up_id  # (ranked in this very room: its map stays)
				other["map"] = mid
				other["map_name"] = _map_name(mid)
				other["max"] = host.max_humans
				if k == "team":
					# the team list this room gets if a join picks it (the room's own, unless a ranked room can't have it)
					var cfg: String = host.team_config if host.team_game and host.team_config != "" and not (want_r and host.team_config == TeamsC.HVN) \
						else _upcoming_team(want_r)
					other["teams"] = TeamsC.wire(cfg)
					other["max"] = mini(host.max_humans, int(TeamsC.team_slots(_team_players(), cfg)[0]))
				out.append(other)
	if room_no > 0:
		for e: Dictionary in out:
			e["room"] = room_no
	var d := {"lobbies": out, "kinds": kinds}
	if not rkinds.is_empty():
		d["ranked_kinds"] = rkinds
	return d


## The room sync (account service /internal/room-sync): twice a second this room posts its lobby entries and, on the hub
## room, the sizes of its parties, and takes back the other rooms' entries, kinds and parties.
func _room_sync(dt: float) -> void:
	if room_no <= 0 or internal_key.is_empty() or role != "server" or host == null or local_player:
		return
	_sync_t += dt
	if _sync_t < ROOM_SYNC_EVERY or _sync_busy:
		return
	_sync_t = 0.0
	_sync_busy = true
	var own := _own_lobbies()
	var body := {"room": room_no, "entries": own.lobbies, "kinds": own.kinds, "ranked_kinds": own.get("ranked_kinds", []),
		"parties": party_service.sizes()}
	_api("/internal/room-sync", body, func(ok: bool, r: Dictionary) -> void:
		_sync_busy = false
		if not ok:
			_peer_rooms = []
			_peer_kinds = []
			_peer_ranked_kinds = []
			_peer_parties = {}
			return
		_peer_rooms = r.get("rooms", []) if r.get("rooms") is Array else []
		_peer_kinds = r.get("kinds", []) if r.get("kinds") is Array else []
		_peer_ranked_kinds = r.get("ranked_kinds", []) if r.get("ranked_kinds") is Array else []
		_peer_parties = r.get("parties", {}) if r.get("parties") is Dictionary else {})


const ROOM_SYNC_EVERY := 0.5


## World's own kind of public match (upstream LobbyRules.MODE_WORLD on WORLD_ID): a free-for-all on World.
const WORLD_ID := "world"


## A real-world map for the next free-for-all or team match (the featured regional maps, never World, never the one
## just played): the fixed rooms rotate through them.
func _irl_map(avoid: int) -> int:
	var pool: Array = []
	for id: String in g.UpstreamMaps.ORDER:
		if id != WORLD_ID and g.UpstreamMaps.index_of(id) != avoid:
			pool.append(g.UpstreamMaps.index_of(id))
	return int(pool[randi() % pool.size()]) if not pool.is_empty() else 0


func _map_name(id: String) -> String:
	return str(g.UpstreamMaps.meta(id).get("name", id))


## The team list a team card shows for a room no join has picked yet (casual: false, ranked: true), drawn once
## and used when a join picks it (net/teams.gd team_config; MPHost.team_force).
var _next_teams := {}


func _upcoming_team(r: bool) -> String:
	if host != null and host.team_fixed != "":
		return host.team_fixed
	if not _next_teams.has(r):
		var mid: String = g.UpstreamMaps.id_at(int(_last_args[1]) if _last_args.size() > 1 else int(g.map_i))
		_next_teams[r] = TeamsC.team_config(mid, randf(), randf(), r)
	return str(_next_teams[r])


func _team_players() -> int:
	# upstream's count (net/teams.gd team_places: 1.5 times the free-for-all places, 30 at most); FRONTLINE_TEAM_PLAYERS (4-30) overrides it
	if OS.has_environment("FRONTLINE_TEAM_PLAYERS"):
		return clampi(int(OS.get_environment("FRONTLINE_TEAM_PLAYERS")), 4, TeamsC.MAX_TEAM_PLAYERS)
	return TeamsC.team_places(host.max_humans if host != null else 0)


## The kind of public match the current one is: "team", "world" (a free-for-all on World) or "ffa".
func room_kind() -> String:
	if host != null and host.team_game:
		return "team"
	if g != null and g.UpstreamMaps.id_at(int(g.map_i)) == WORLD_ID:
		return "world"
	return "ffa"


## The kinds of public match this server offers (the title's cards): a mixed server all three, a team server
## teams, a casual free-for-all server its map and World's (upstream's PUBLIC MATCH and WORLD cards), a ranked
## server only its own.
func offered_kinds() -> Array:
	if fixed_kind != "":
		return [fixed_kind]
	if mixed_modes:
		return ["ffa", "world", "team"]
	if host != null and host.team_game:
		return ["team"]
	if ranked and not ranked_pick:
		return [room_kind()]
	return ["ffa", "world"]


## The kinds of ranked match a FRONTLINE_RANKED=pick server offers (the title's RANKED cards): its free-for-all
## and, on a mixed or team server, team games, and World (a ranked free-for-all on World). Empty: a fixed server, or no account
## service to rate the match.
func ranked_kinds() -> Array:
	if not ranked_pick or internal_key == "":
		return []
	if fixed_kind != "":
		return [fixed_kind]
	if mixed_modes:
		return ["ffa", "world", "team"]
	if host != null and host.team_game:
		return ["team"]
	return ["ffa", "world"]


## Is this C_JOIN asking for a ranked room? (A fixed server answers for itself: FRONTLINE_RANKED=1 is always ranked.)
func _wants_ranked(d: Dictionary) -> bool:
	return bool(d.get("ranked", false)) if ranked_pick else ranked


## Ranked on or off for the room (a pick server's first join; back to casual between rooms): accounts only and
## rated, speed capped to 1x-2x.
func _set_ranked(on: bool) -> void:
	ranked = on
	host.ranked = on
	var cap := float(OS.get_environment("FRONTLINE_SPEED_CAP")) if OS.has_environment("FRONTLINE_SPEED_CAP") else 1.0
	g.net_speed_cap = clampf(cap, 0.5, 2.0 if ranked else 10.0)
	g.set_speed_x(g.net_speed_cap)


## Does a join asking for this kind fit the current match (a free-for-all takes World's seats too, upstream
## LobbyRules.takes_from)?
func _kind_fits(k: String) -> bool:
	if fixed_kind != "":
		return k == fixed_kind
	var now := room_kind()
	return k == now or (k == "ffa" and now == "world")


## May the first join still change the match's kind (nobody in yet, the room open)?
func _can_switch() -> bool:
	return host != null and not _mode_locked and not host.ended and host.lobby and host.peers.is_empty() \
		and g != null and g.state == "pick"


func _process(dt: float) -> void:
	if transport == null:
		return
	_room_sync(dt)
	if not _pending.is_empty():
		# the match starts in a normal frame: inside the boot's deferred-call flush the UI relayout never settles
		var pm := _pending
		_pending = []
		host.start_match(pm[0], pm[1], pm[2])
		var cap := float(OS.get_environment("FRONTLINE_SPEED_CAP")) if OS.has_environment("FRONTLINE_SPEED_CAP") else 1.0
		g.net_speed_cap = clampf(cap, 0.5, 2.0 if ranked else 10.0)
		if local_player:
			g.net_speed_cap = 1.0  # a hosted casual match is 1x for everyone
		g.set_speed_x(g.net_speed_cap)
		print("MPSERVER match started state=", g.state, " speed=", g.sim_speed / g.SPEED_BASE)
	if _retrying:
		_poll_reconnect()
	var measure: bool = role == "client" and g.client != null and g.client.root != null and g.client.root.get_node_or_null("NetMeter") != null
	transport.measure_poll = measure
	transport.poll()
	if measure and client != null:
		client.meter.poll_sample(transport.poll_read_us, transport.poll_apply_us, transport.poll_packets, transport.outbound_bytes(), transport.dropped_sends)
	if role == "client" and joined and status == "connected" and not transport.is_up():
		_lost_connection()
	if _p2p and _entered and status == "connected" and g.state in ["pick", "play"]:
		_watch_host()
	if role == "server" and host != null:
		host.frame(dt)
		if tele_secs > 0.0 and not local_player:
			var tl := _telemetry()
			if tl != "":
				print(tl)
		if party_service != null and not local_player:
			_lobbies_t -= dt
			if _lobbies_t <= 0.0:
				_lobbies_t = LOBBIES_EVERY
				for dead: int in party_service.tick():  # (quiet hub sockets leave the invite lists; a dead one is closed)
					if host.peers.has(dead):
						continue  # (a seat in a match is the match's to time out)
					print("MPSERVER hub socket %d quiet for %d s: closed" % [dead, PartyServiceC.DEAD_MS / 1000])
					server_peers.erase(dead)
					party_service.peer_left(dead)
					transport.disconnect_peer(dead)
				party_service.push_lobbies()
	# an emptied room still in pick picks its kind again with the next join (owner report 2026-12-14: "solo showed team game":
	# the only player left in pick and the room kept its kind, so a free-for-all join was refused or put into the team room)
	if role == "server" and _mode_locked and host != null and not host.ended and host.lobby and host.peers.is_empty() and g != null and g.state == "pick":
		_mode_locked = false
	if role == "server" and host != null and host.ended and not local_player:
		_end_wait += dt
		if _end_wait >= NEXT_MATCH_AFTER:
			_end_wait = 0.0
			for peer in server_peers.keys():
				if party_service.has_peer(peer):
					continue  # people waiting in the party hub stay connected
				transport.disconnect_peer(peer)
				server_peers.erase(peer)
			_mode_locked = false  # (the next room's first join picks its kind again)
			if ranked_pick:
				ranked = false  # (and casual or ranked: casual until a join asks)
				host.ranked = false
			if mixed_modes:
				host.team_game = not host.team_game  # default for older clients
				host.team_players = _team_players()
			_next_teams.clear()
			if fixed_kind in ["ffa", "team"]:
				_last_args[1] = _irl_map(int(_last_args[1]))  # (the next real-world map)
			_pending = _last_args.duplicate()  # the next match starts next frame
	if netlog and _log_t == 0.0 and not has_meta("first"):
		set_meta("first", true)
		print("NETLOG first frame dt=", dt)
	if netlog:
		_log_t += dt
		if _log_t >= 2.0:
			_log_t = 0.0
			print("NETLOG ", role, " status=", status, " state=", g.get("state"), " ticks=", g.get("ticks_done"), " peers=", server_peers.size(), " remote=", g.get("net_remote"), " land=", (g.nations[1].land if g.nations.size() > 1 else -1), " nations=", g.nations.size())
	if role == "client" and client != null and client.rejected != "" and status != "rejected":
		status = "rejected"
		_retrying = false
		rejected.emit(client.rejected)
	if role == "client" and client != null:
		if not _entered and client.started:
			_entered = true
			entered.emit()
		if not client.result.is_empty() and not _result_sent:
			_result_sent = true
			result.emit(client.result)
	if role == "client" and not joined and transport.is_up():
		joined = true
		connected_ok = true
		status = "connected"
		connected.emit()
		if not client.resume_token.is_empty():
			client.resume()
		else:
			client.join(player_name, token, party, requested_mode, requested_ranked)
	if autospawn and role == "client" and joined and g.net_remote and g.state == "pick" and not g.in_waiting_room() and g.nations.size() > 1 and int(g.nations[1].land) == 0 \
			and (not g.team_mode or not g.team_names.is_empty()):
		_spawn_wait += dt
		if _spawn_wait < 1.0:
			return
		_spawn_wait = 0.0
		client.send_intent({"type": "spawn", "tile": g._find_spawn_tile(g.W / 2 + randi() % 200, g.H / 2)})


# ---- account checks on the server (the account service is on this machine; the key never leaves it) ----

func _api(path: String, body: Dictionary, done: Callable) -> void:
	var req := HTTPRequest.new()
	req.timeout = 8.0
	add_child(req)
	req.request_completed.connect(func(result: int, code: int, _h: PackedStringArray, data: PackedByteArray) -> void:
		req.queue_free()
		var parsed = JSON.parse_string(data.get_string_from_utf8())
		done.call(result == HTTPRequest.RESULT_SUCCESS and code == 200, parsed if parsed is Dictionary else {}))
	var err := req.request(api_base + path, PackedStringArray(["Content-Type: application/json", "X-Internal-Key: " + internal_key]), HTTPClient.METHOD_POST, JSON.stringify(body))
	if err != OK:
		req.queue_free()
		done.call(false, {})


## Ranked rooms match similar players: a ranked join must be within ELO_BAND of the room's ranked players' mean
## rating (FRONTLINE_ELO_BAND overrides, 0 turns it off). The room's first ranked player sets the centre; a
## party joins together and isn't checked. A joiner outside the band is told skill_range and kept in line.
const ELO_BAND := 250
var elo_of := {}  # account id -> rating, as the account service reported it at join (verify-session)
## The band only applies while more than ELO_MIN_ONLINE players are connected to the server (hub connections: everyone
## on the site, in a match or not), so a quiet server lets anyone play ranked (owner request 2026-12-02; a room holds
## at most 8, so the count is of players online, not of the room). FRONTLINE_ELO_MIN_ONLINE overrides.
const ELO_MIN_ONLINE := 8
var online_override := -1  # tests


func _elo_min_online() -> int:
	return maxi(0, int(OS.get_environment("FRONTLINE_ELO_MIN_ONLINE"))) if OS.has_environment("FRONTLINE_ELO_MIN_ONLINE") else ELO_MIN_ONLINE


func _online() -> int:
	if online_override >= 0:
		return online_override
	return party_service.peers.size() if party_service != null else 0


func _elo_band() -> int:
	return maxi(0, int(OS.get_environment("FRONTLINE_ELO_BAND"))) if OS.has_environment("FRONTLINE_ELO_BAND") else ELO_BAND


## True when `elo` is close enough to the ranked players already in this room (always true for the first one).
func _elo_fits(elo: int) -> bool:
	var band := _elo_band()
	if band <= 0 or not ranked or _online() <= _elo_min_online():
		return true
	var sum := 0
	var n := 0
	for p in host.peers.values():
		var acc := int(p.get("account", 0))
		if acc > 0 and elo_of.has(acc):
			sum += int(elo_of[acc])
			n += 1
	return n == 0 or absi(elo - int(round(float(sum) / n))) <= band


func _gate_join(peer: int, d: Dictionary) -> void:
	var tok := str(d.get("token", ""))
	var want_ranked := _wants_ranked(d)
	if tok == "":
		if want_ranked:
			host.reject(peer, "account_required")
		else:
			_join_match(peer, _plain(d), str(d.get("name", "")))  # no session: a guest, default skin
		return
	_api("/internal/verify-session", {"token": tok}, func(ok: bool, r: Dictionary) -> void:
		if not server_peers.has(peer):
			return  # left while we were asking
		if not ok:
			host.reject(peer, "invalid_session")
			return
		var guest := bool(r.get("guest", false))
		if want_ranked and guest:
			host.reject(peer, "account_required")
			return
		for p in host.peers.values():  # one seat per account
			if not guest and int(p.get("account", 0)) == int(r.get("account_id", -1)):
				host.reject(peer, "already_joined")
				return
		if not guest and r.get("elo") != null:
			elo_of[int(r.get("account_id", 0))] = int(r.elo)
			if _wants_ranked(d) and str(d.get("party", "")) == "" and not _elo_fits(int(r.elo)):
				host.reject(peer, "skill_range")
				return
		if not guest and r.get("unlocked") is Array:
			host.pending_unlocked[peer] = host.clean_unlocked(r.unlocked)  # the account's own Arsenal, not the client's word
		if not guest and r.get("cosmetics") is Dictionary:
			# the account's equipped skin and flag (its saved Locker, owned items only), not the client's word;
			# a guest wears the default skin and its browser's flag (owner 2026-12-02 "Defaults for guests",
			# 2026-12-03 flags back); an older account server's: the client's
			var worn: Dictionary = d.duplicate()
			worn["flag"] = str(r.cosmetics.get("flag", ""))
			worn["skin"] = str(r.cosmetics.get("skin", ""))
			_join_match(peer, worn, str(r.get("username", r.get("name", d.get("name", "")))), int(r.get("account_id", 0)))
			return
		_join_match(peer, _plain(d) if guest else d, str(r.get("username", r.get("name", d.get("name", "")))), 0 if guest else int(r.get("account_id", 0))))


## A guest's join without the skin its browser sent: guests wear the default skin online (owner 2026-12-02
## "Defaults for guests") but keep their flag (owner 2026-12-03, guest flags back).
func _plain(d: Dictionary) -> Dictionary:
	var out: Dictionary = d.duplicate()
	out["skin"] = ""
	return out



func _join_match(peer: int, data: Dictionary, display_name: String, account := 0) -> void:
	var asked := str(data.get("mode", ""))
	var want := {"": "", "ffa": "ffa", "teams": "team", "team": "team", "world": "world"}.get(asked, "?") as String
	if want == "?" or (fixed_kind != "" and want != "" and want != fixed_kind):
		host.reject(peer, "mode_unavailable")
		return
	if ranked_pick:
		# casual or ranked: the room's first join picks that too (ranked only in the kinds it offers ranked)
		var want_r := bool(data.get("ranked", false))
		var wk := want if want != "" else room_kind()
		var rk := wk if wk in ["team", "world"] else "ffa"
		if want_r and not rk in ranked_kinds():
			host.reject(peer, "mode_unavailable")
			return
		if want_r != ranked:
			if not _can_switch():
				host.reject(peer, "mode_unavailable")
				return
			_set_ranked(want_r)
			if want_r and host.team_game and _kind_fits(want if want != "" else "team") and host.team_config == TeamsC.HVN:
				# a ranked room has no Humans Vs Nations: the team room starts over with the ranked card's team list
				host.team_force = _upcoming_team(true)
				_next_teams.erase(true)
				host.start_match(_last_args[0], int(g.map_i), _last_args[2])
	if want != "" and not _kind_fits(want):
		if want in offered_kinds() and _can_switch():
			# the first join picks the room's kind: the match starts over as it (World's: on World)
			host.team_game = want == "team"
			if want == "team":
				host.team_players = _team_players()
				host.team_force = _upcoming_team(ranked)  # (the team list its card showed)
				_next_teams.erase(ranked)
			var mi: int = g.UpstreamMaps.index_of(WORLD_ID) if want == "world" else int(_last_args[1])
			host.start_match(_last_args[0], mi, _last_args[2])
		elif mixed_modes or want == "world":
			host.reject(peer, "mode_unavailable")
			return
		# (an older client's "ffa" on a team server: it joins the match there, as before)
	var nation: int = host.join(peer, display_name, account, str(data.get("flag", "")), str(data.get("skin", "")))
	if nation >= 0:
		_mode_locked = true
	elif nation == -1:
		host.reject(peer, "match_full")


## A recorded match ended: register the file with the account service once the match result is in (it has the match id).
var _replay_info := {}
var _result_pending := false
var _match_id := 0
var _last_placements: Array = []


func _replay_ready(info: Dictionary) -> void:
	_replay_info = info
	_replay_try()


func _replay_try() -> void:
	if _replay_info.is_empty() or _result_pending:
		return
	var info := _replay_info
	_replay_info = {}
	var names := []
	var winner := ""
	for q in _last_placements:
		names.append(str(q.get("name", "")))
		if int(q.get("placement", 0)) == 1:
			winner = str(q.get("name", ""))
	var meta := {"players": names.slice(0, 16), "winner": winner, "secs": int(g.elapsed), "ranked": ranked, "team": host.team_game, "truncated": bool(info.get("truncated", false))}
	var body := {"file": str(info.path).get_file(), "map": "World", "ticks": int(info.ticks), "owners": info.owners, "meta": meta}
	if _match_id > 0:
		body["match_id"] = _match_id
	_match_id = 0
	_api("/internal/replay", body, func(ok: bool, r: Dictionary) -> void:
		print("MPSERVER replay registered ok=", ok, " code=", r.get("code", ""))
		if not ok:
			DirAccess.remove_absolute(str(info.path))
			return
		for peer in host.peers:  # everyone in the room is told the link (S_NOTICE would clutter; the client reads this event)
			host.send.call(peer, host._pack(host.S_EVENT, {"type": "replay", "code": str(r.get("code", ""))})))


func _report_result(placements: Array) -> void:
	_last_placements = placements
	if not ranked and placements.is_empty():
		return
	var players := []
	for p in placements:
		if int(p.account) > 0:
			var row := {"account_id": int(p.account), "placement": int(p.placement), "survival_secs": int(p.survival_secs),
				"tile_share": snappedf(float(p.tile_share), 0.0001), "left_early": bool(p.left_early)}
			if not bool(p.left_early):  # Stars for staying to the end (the account server pays them, no daily cap)
				row["stars"] = clampi(g.online_stars(int(p.nid), int(p.placement), int(p.survival_secs), int(host.peak_land.get(int(p.nid), 0))), 0, 10000000)
			if host.team_game:
				row["team"] = int(p.get("team", 0))
			players.append(row)
	if players.is_empty():
		return
	var now := Time.get_datetime_string_from_system(true) + "Z"
	var started := Time.get_datetime_string_from_unix_time(int(Time.get_unix_time_from_system()) - int(g.elapsed)) + "Z"
	var was_ranked := ranked
	_result_pending = true
	_api("/internal/match-result", {"ranked": was_ranked, "team_mode": host.team_game, "map": "World", "started_at": started, "ended_at": now, "players": players},
		func(ok: bool, r: Dictionary) -> void:
			print("MPSERVER result reported ok=", ok)
			_result_pending = false
			_match_id = int(r.get("match_id", 0)) if ok else 0
			_replay_try()
			if not ok: return
			var by_account := {}
			for c in r.get("changes", []):
				by_account[int(c.get("account_id", 0))] = c
			for peer in host.peers:
				var pl: Dictionary = host.peers[peer]
				var ch: Dictionary = by_account.get(int(pl.get("account", 0)), {})
				if ch.is_empty():
					continue
				var place := 0
				for q in placements:
					if int(q.account) == int(pl.account): place = int(q.placement)
				host.send.call(peer, host._pack(host.S_RESULT, {"placement": place, "elo_before": int(ch.elo_before), "elo_after": int(ch.elo_after), "ranked": was_ranked,
					"stars": int(ch.get("stars", -1)), "earned": int(ch.get("earned", 0))})))
