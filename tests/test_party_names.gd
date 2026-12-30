extends SceneTree
# The party hub's invite list (owner report 2026-12-02, "stale, no usernames"): every row read "Commander" and
# players who had gone stayed listed. net/party_service.gd: bare names become Guest_NNNN, pinging clients that go
# quiet leave the list (tick) and come back with their next ping; net/party_net_model.gd: name_source renames,
# pings, and the hub's answer carries the listed name. Service part on a fake clock, model part over real sockets.

const Transport := preload("res://net/transport.gd")
const Service := preload("res://net/party_service.gd")
const Host := preload("res://net/mp_host.gd")
const Model := preload("res://net/party_net_model.gd")
const Api := preload("res://net/api.gd")

var fails := 0
var now_ms := 100000
var last := {}   # peer -> its last S_PARTY payload


func _check(ok: bool, message: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", message)


func _initialize() -> void:
	create_timer(40).timeout.connect(func() -> void:
		print("PARTY_NAMES_TEST FAIL timeout")
		quit(1))
	_run.call_deferred()


func _names(peer: int) -> Array:
	var out := []
	for p: Dictionary in last.get(peer, {}).get("players", []):
		out.append(str(p.name))
	out.sort()
	return out


func _service_part() -> void:
	var svc = Service.new(func(peer: int, t: int, payload) -> void:
		if t == 13:
			last[peer] = payload)
	svc.clock = func() -> int: return now_ms
	svc.on_message(1, {"op": "hello", "name": "henry9149"})
	svc.on_message(2, {"op": "hello", "name": "Commander"})  # an older client's default
	svc.on_message(3, {"op": "hello", "name": ""})
	svc.on_message(4, {"op": "hello", "name": "Guest_4821"})  # the account service's guest name stays
	var n2 := str(svc.peers[2].name)
	var n3 := str(svc.peers[3].name)
	_check(RegEx.create_from_string("^Guest_[A-Z2-9]{5}$").search(n2) != null, "Commander becomes a guest number (%s)" % n2)
	_check(RegEx.create_from_string("^Guest_[A-Z2-9]{5}$").search(n3) != null, "empty name becomes a guest number (%s)" % n3)
	_check(n2 != n3, "guest numbers differ")
	_check(str(svc.peers[4].name) == "Guest_4821" and str(svc.peers[1].name) == "henry9149", "real names kept")
	_check(str(last[2].get("name", "")) == n2, "S_PARTY tells the client its listed name")
	_check(not _names(1).has("Commander") and _names(1).size() == 3, "no Commander rows (%s)" % str(_names(1)))
	svc.on_message(2, {"op": "rename", "name": "Commander"})
	_check(str(svc.peers[2].name) == n2, "a bare rename keeps the number")
	svc.on_message(3, {"op": "rename", "name": "Ruihan2"})
	_check(str(svc.peers[3].name) == "Ruihan2" and _names(1).has("Ruihan2"), "rename to a username shows")
	# liveness: 1, 2 and 3 ping; 4 is an older client that never pings and stays listed as before
	for p: int in [1, 2, 3]:
		svc.on_message(p, {"op": "ping"})
	now_ms += 5000
	for p: int in [1, 2, 3]:
		svc.on_message(p, {"op": "ping"})
	svc.tick()
	_check(_names(1).size() == 3, "pinging players stay listed (%s)" % str(_names(1)))
	# 3's tab is closed but its socket never closes: only 1 and 2 keep pinging
	for i in 4:
		now_ms += 5000
		for p: int in [1, 2]:
			svc.on_message(p, {"op": "ping"})
		svc.tick()
	_check(not _names(1).has("Ruihan2"), "a quiet player leaves the list (%s)" % str(_names(1)))
	_check(_names(1).has("Guest_4821"), "a client that never pinged stays listed")
	_check(svc.peers.has(3), "the quiet peer keeps its hub place (party, code)")
	_check(svc.tick().is_empty(), "a peer quiet for 20 s is not dead yet")
	svc.on_message(3, {"op": "ping"})
	_check(_names(1).has("Ruihan2"), "its next ping lists it again")
	# a dead connection: quiet for DEAD_MS is returned for closing (the never-pinging 4 is not)
	now_ms += Service.DEAD_MS + 1000
	for p: int in [1, 2]:
		svc.on_message(p, {"op": "ping"})
	var dead: Array = svc.tick()
	_check(dead.has(3) and not dead.has(1) and not dead.has(2) and not dead.has(4), "only a quiet pinging peer is dead (%s)" % str(dead))
	# a ping is answered with the pinger's own S_PARTY (its list refreshes while the panel is open)
	last.erase(2)
	now_ms += 5000
	svc.on_message(2, {"op": "ping"})
	_check(last.has(2), "ping answered")
	last.erase(2)
	svc.on_message(2, {"op": "ping"})
	_check(not last.has(2), "pings faster than once a second are ignored")
	svc.peer_left(4)
	_check(not _names(1).has("Guest_4821"), "a closed socket leaves at once")


func _socket_part() -> void:
	var srv = Transport.new()
	_check(srv.listen_ws(18093, "127.0.0.1") == OK, "listen")
	var svc = Service.new(func(peer: int, t: int, payload) -> void: srv.send(peer, Host._pack(t, payload)))
	srv.peer_disconnected.connect(func(id: int) -> void: svc.peer_left(id))
	srv.packet.connect(func(id: int, data: PackedByteArray) -> void:
		if data.size() > 1 and data[0] == Host.C_PARTY:
			svc.on_message(id, bytes_to_var(data.slice(1))))
	var settings := {}
	var a = Model.new(null, "ws://127.0.0.1:18093", Api.hub_name(settings))
	a.name_source = func() -> String: return Api.hub_name(settings)
	var b = Model.new(null, "ws://127.0.0.1:18093", "Bob")
	var clients := [a, b]
	for m in clients:
		m.connect_hub()
	var pump := func(cond: Callable) -> bool:
		for i in 200:
			srv.poll()
			for m in clients:
				m.poll(0.05)
			if cond.call():
				return true
			await create_timer(0.02).timeout
		return false
	_check(await pump.call(func() -> bool: return a.online and b.online and b.online_players().size() == 1), "both online")
	var listed := str(b.online_players()[0].name) if b.online_players().size() == 1 else ""
	_check(listed.begins_with("Guest_") and a.hub_name == listed, "a nameless guest is listed by number (%s / %s)" % [listed, a.hub_name])
	# signing in: the account's username replaces it within a second, no account window needed
	settings["session_token"] = "t"
	settings["guest_session"] = false
	settings["account_name"] = "henry9149"
	_check(await pump.call(func() -> bool: return b.online_players().size() == 1 and str(b.online_players()[0].name) == "henry9149"), "username shown after login")
	_check(a.hub_name == "henry9149", "hub name follows")
	# the client pings: the server marks it as a pinging peer
	_check(await pump.call(func() -> bool: return bool(svc.peers.get(int(a.local_id()), {}).get("pings", false))), "client pings the hub")
	# logout: back to the guest name
	settings.erase("session_token")
	settings["guest_name"] = "Guest_7777"
	_check(await pump.call(func() -> bool: return str(b.online_players()[0].name) == "Guest_7777"), "guest name after logout")
	a.close_hub()
	_check(await pump.call(func() -> bool: return b.online_players().is_empty()), "closed hub leaves the list")
	b.close_hub()
	srv.close()


func _run() -> void:
	_service_part()
	await _socket_part()
	print("PARTY_NAMES_TEST ", "PASS" if fails == 0 else "FAIL %d" % fails)
	quit(1 if fails > 0 else 0)
