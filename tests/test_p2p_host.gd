extends SceneTree
# Player-hosted Casual over WebRTC (owner 2026-12-02, "Go"): a party leader's browser hosts the match, the party hub on
# the game server only carries the offers. Checks: the data-channel framing (pieces of a big packet come back whole);
# the hub relays signaling only between members of one party and only well-formed; the leader's p2p go reaches every
# member with the leader's uid and the ICE servers; a non-leader or a party of one can't; and, where this build has
# WebRTC (web exports always; native needs the webrtc-native library, so a plain native run skips this part), a real
# link between two transports in this process: a 300 kB packet host to friend, a small one back, and "left" when the
# friend closes.

const Transport := preload("res://net/transport.gd")
const Service := preload("res://net/party_service.gd")
const Lobby := preload("res://net/net_lobby_model.gd")
const Turn := preload("res://net/turn_ice.gd")

var fails := 0


func _check(ok: bool, message: String) -> void:
	if not ok:
		fails += 1
		print("FAIL ", message)


func _initialize() -> void:
	create_timer(60).timeout.connect(func() -> void:
		print("P2P_HOST_TEST FAIL timeout")
		quit(1))
	_run.call_deferred()


func _framing_part() -> void:
	var big := PackedByteArray()
	big.resize(Transport.RTC_PIECE * 3 + 77)
	for i in big.size():
		big[i] = (i * 31 + 7) % 256
	var small := PackedByteArray([5, 6, 7])
	var frames := Transport.rtc_frames(big)
	_check(frames.size() == 4, "a 48 kB packet goes in 4 pieces (%d)" % frames.size())
	_check(frames[0][0] == Transport.RTC_PART and frames[3][0] == Transport.RTC_LAST, "pieces are marked part / last")
	for f: PackedByteArray in frames:
		_check(f.size() <= Transport.RTC_PIECE + 1, "no piece is over 16 kB")
	var t := Transport.new()
	t.is_server = false
	var got: Array = []
	t.packet.connect(func(id: int, data: PackedByteArray) -> void: got.append([id, data]))
	for f: PackedByteArray in Transport.rtc_frames(small) + frames + Transport.rtc_frames(small):
		t._rtc_unframe(1, f)
	_check(got.size() == 3, "three packets back (%d)" % got.size())
	if got.size() == 3:
		_check(got[0][1] == small and got[1][1] == big and got[2][1] == small, "every packet back as it was sent")
	# a host takes at most RTC_MAX_IN_HOST in one packet from a friend
	var h := Transport.new()
	h.is_server = true
	var hgot: Array = []
	h.packet.connect(func(_id: int, data: PackedByteArray) -> void: hgot.append(data))
	var huge := PackedByteArray()
	huge.resize(Transport.RTC_MAX_IN_HOST + 100)
	for f: PackedByteArray in Transport.rtc_frames(huge) + Transport.rtc_frames(small):
		h._rtc_unframe(9, f)
	_check(hgot.size() == 1 and hgot[0] == small, "an oversized packet from a friend is dropped whole, the next one comes through")


func _service_part() -> void:
	var sent: Array = []  # [peer, type, payload]
	var svc = Service.new(func(peer: int, t: int, payload) -> void: sent.append([peer, t, payload]))
	for id in [2, 3, 4, 5]:
		svc.on_message(id, {"op": "hello", "name": "P%d" % id})
	svc.on_message(2, {"op": "invite", "uid": 3})
	svc.on_message(3, {"op": "accept", "uid": 2})
	_check(svc.party.key_of(2) != "" and svc.party.key_of(2) == svc.party.key_of(3), "2 and 3 are one party")
	var rtc_to := func(peer: int) -> Array:
		return sent.filter(func(s: Array) -> bool: return s[0] == peer and s[1] == 21)
	sent.clear()
	svc.on_rtc(3, {"to": 2, "k": "offer", "d": "v=0 sdp"})
	var r: Array = rtc_to.call(2)
	_check(r.size() == 1 and int(r[0][2].from) == 3 and str(r[0][2].k) == "offer" and str(r[0][2].d) == "v=0 sdp", "an offer reaches the party leader")
	svc.on_rtc(2, {"to": 3, "k": "cand", "d": ["0", 0, "candidate:1 1 udp 1 10.0.0.1 5000 typ host"]})
	_check(rtc_to.call(3).size() == 1, "a candidate reaches the friend")
	sent.clear()
	svc.on_rtc(4, {"to": 2, "k": "offer", "d": "x"})
	_check(rtc_to.call(2).is_empty(), "someone outside the party can't signal the leader")
	svc.on_rtc(3, {"to": 2, "k": "hack", "d": "x"})
	svc.on_rtc(3, {"to": 2, "k": "offer", "d": 12})
	svc.on_rtc(3, {"to": 2, "k": "cand", "d": ["0", "0", "c"]})
	svc.on_rtc(3, {"to": 2, "k": "offer", "d": "x".repeat(Service.RTC_SDP_MAX + 1)})
	svc.on_rtc(3, {"to": 3, "k": "offer", "d": "x"})
	_check(rtc_to.call(2).is_empty() and rtc_to.call(3).is_empty(), "bad kinds, bad data, oversized offers and self-sends are dropped")
	# the p2p go
	sent.clear()
	svc.on_message(3, {"op": "p2p", "mode": "ffa"})
	_check(sent.filter(func(s: Array) -> bool: return s[1] == 14).is_empty(), "a follower can't make the party a p2p match")
	svc.on_message(2, {"op": "p2p", "mode": "ffa"})
	var gos: Array = sent.filter(func(s: Array) -> bool: return s[1] == 14)
	_check(gos.size() == 2, "both members get the go (%d)" % gos.size())
	for g: Array in gos:
		_check(int(g[2].get("p2p", 0)) == 2 and g[2].get("ice") is Array and not (g[2].ice as Array).is_empty() and not bool(g[2].ranked),
			"the go names the leader as host, carries the ICE servers and is casual")
	sent.clear()
	svc.on_message(5, {"op": "p2p", "mode": "ffa"})
	_check(sent.filter(func(s: Array) -> bool: return s[1] == 14).is_empty() and sent.any(func(s: Array) -> bool: return s[0] == 5 and s[1] == 15),
		"a party of one is told to invite friends first")
	# rate limit: a flood of candidates is cut off
	sent.clear()
	for i in 500:
		svc.on_rtc(3, {"to": 2, "k": "cand", "d": ["0", 0, "c%d" % i]})
	var n: int = rtc_to.call(2).size()
	_check(n >= 50 and n <= int(Service.RTC_BURST), "signaling is rate limited (%d of 500)" % n)

	var ticket := ""
	for g in gos:
		if g[0] == 3:
			ticket = str(g[2].get("rtc_ticket", ""))
		else:
			_check(not g[2].has("rtc_ticket"), "the host gets no viewer ticket")
	_check(ticket.length() == 64, "the viewer receives a private signaling ticket")
	sent.clear()
	svc.on_message(4, {"op": "rtc_resume", "ticket": ticket})
	_check(not sent.any(func(s: Array) -> bool: return s[0] == 4 and s[1] == 14 and s[2].get("rtc_rejoin", false)),
		"the ticket cannot replace a viewer still connected to the hub")
	svc.peer_left(3)
	sent.clear()
	svc.on_message(4, {"op": "rtc_resume", "ticket": ticket})
	_check(sent.any(func(s: Array) -> bool: return s[0] == 4 and s[1] == 14 and s[2].get("rtc_rejoin", false)),
		"a reloaded viewer can signal the original host under a fresh peer ID")
	sent.clear()
	svc.on_rtc(4, {"to": 2, "k": "offer", "d": "v=0 resume"})
	svc.on_rtc(2, {"to": 4, "k": "answer", "d": "v=0 resume"})
	svc.on_rtc(4, {"to": 5, "k": "offer", "d": "v=0 unrelated"})
	_check(rtc_to.call(2).size() == 1 and rtc_to.call(4).size() == 1 and rtc_to.call(5).is_empty(),
		"reloaded signaling is limited to the original host")
	svc.peer_left(2)
	sent.clear()
	svc.on_message(4, {"op": "rtc_resume", "ticket": ticket})
	_check(sent.any(func(s: Array) -> bool: return s[0] == 4 and s[1] == 14 and s[2].get("rtc_resume_expired", false)),
		"the ticket expires when the host leaves")



func _rtc_part() -> void:
	if not Lobby.p2p_available():
		print("P2P_HOST_TEST webrtc not in this build: link part skipped")
		return
	var host := Transport.new()
	var friend := Transport.new()
	var to_host: Array = []
	var to_friend: Array = []
	_check(host.listen_rtc([], func(to: int, k: String, d) -> void:
		if to == 7: to_friend.append([5, k, d])) == OK, "the host listens")
	_check(friend.connect_rtc(7, 5, [], func(to: int, k: String, d) -> void:
		if to == 5: to_host.append([7, k, d])) == OK, "the friend offers")
	var host_peers: Array = []
	var host_left: Array = []
	var host_got: Array = []
	var friend_got: Array = []
	host.peer_connected.connect(func(id: int) -> void: host_peers.append(id))
	host.peer_disconnected.connect(func(id: int) -> void: host_left.append(id))
	host.packet.connect(func(id: int, data: PackedByteArray) -> void: host_got.append([id, data]))
	friend.packet.connect(func(_id: int, data: PackedByteArray) -> void: friend_got.append(data))
	var t0 := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < 15000 and not (friend.is_up() and host_peers.has(7)):
		for m: Array in to_host:
			host.rtc_in(m[0], m[1], m[2])
		to_host.clear()
		for m: Array in to_friend:
			friend.rtc_in(m[0], m[1], m[2])
		to_friend.clear()
		host.poll()
		friend.poll()
		await process_frame
	_check(friend.is_up() and host_peers == [7], "the link opens: friend up, host sees peer 7 (%s, %s)" % [friend.is_up(), str(host_peers)])
	var big := PackedByteArray()
	big.resize(300000)
	for i in big.size():
		big[i] = (i * 13) % 251
	host.send(7, big)
	friend.send(1, PackedByteArray([2, 1, 2, 3]))
	t0 = Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < 10000 and (friend_got.is_empty() or host_got.is_empty()):
		host.poll()
		friend.poll()
		await process_frame
	_check(friend_got.size() == 1 and friend_got[0] == big, "a 300 kB packet reaches the friend whole")
	_check(host_got.size() == 1 and int(host_got[0][0]) == 7 and host_got[0][1] == PackedByteArray([2, 1, 2, 3]), "the friend's packet reaches the host")
	friend.close()
	t0 = Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < 20000 and host_left.is_empty():
		host.poll()
		await process_frame
	_check(host_left == [7], "the host hears the friend leave (%s, %d ms)" % [str(host_left), Time.get_ticks_msec() - t0])
	host.close()


## TURN relay (owner 2026-12-03, "Add TURN"): Cloudflare's answer parsed and filtered, the key checked, the hub hands
## fresh credentials to the party only, with a cooldown, and falls back to STUN when Cloudflare fails. No network.
func _turn_part() -> void:
	var cf := JSON.stringify({"iceServers": [
		{"urls": ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"]},
		{"urls": ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp",
			"turns:turn.cloudflare.com:5349?transport=tcp", "javascript:alert(1)"], "username": "u1", "credential": "c1"}]})
	var p: Array = Turn.parse(cf)
	_check(p.size() == 2, "two ICE servers kept (%d)" % p.size())
	if p.size() == 2:
		_check(p[0].urls == ["stun:stun.cloudflare.com:3478"] and not p[0].has("username"), "STUN kept without its :53 url")
		_check(p[1].urls == ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:5349?transport=tcp"],
			"TURN keeps 3478 and 5349, drops :53 and a bad scheme (%s)" % str(p[1].urls))
		_check(str(p[1].username) == "u1" and str(p[1].credential) == "c1", "TURN keeps its credentials")
	var old: Array = Turn.parse(JSON.stringify({"iceServers": {"urls": "turn:t.example:3478", "username": "a", "credential": "b"}}))
	_check(old.size() == 1 and old[0].urls == ["turn:t.example:3478"], "the older single-object answer parses")
	_check(Turn.parse(JSON.stringify({"iceServers": [{"urls": "turn:t.example:3478"}]})).is_empty(), "TURN without credentials is dropped")
	_check(Turn.parse(JSON.stringify({"iceServers": [{"urls": "stun:s.example:3478"}]})).is_empty(), "an answer with no TURN server is [] (STUN is the fallback anyway)")
	_check(Turn.parse("[]").is_empty() and Turn.parse("{}").is_empty() and Turn.parse("[1]").is_empty(), "junk answers are []")
	var t := Turn.new()
	_check(not t.configure("", "tok") and not t.enabled(), "no key id: TURN off")
	_check(not t.configure("abc/../x", "tok"), "a key id that isn't 32 hex characters is refused")
	_check(not t.configure("0123456789abcdef0123456789abcdef", ""), "no token: TURN off")
	_check(t.configure("0123456789abcdef0123456789abcdef", " tok ", 999999) and t.ttl == Turn.TTL_MAX, "a good key turns it on, ttl capped at 48 h")
	var answer := {"code": 201, "body": cf}
	t.request_fn = func(done: Callable) -> void: done.call(int(answer.code), str(answer.body))
	var got: Array = []
	t.fetch(func(servers: Array) -> void: got.assign(servers))
	_check(got.size() == 2 and t.in_flight == 0, "fetch hands back the parsed servers")
	answer.code = 401
	t.fetch(func(servers: Array) -> void: got.assign(servers))
	_check(got.is_empty(), "a refused request gives [] (STUN fallback)")
	t.free()
	# the hub
	var sent: Array = []
	var now := {"t": 100000}
	var svc = Service.new(func(peer: int, ty: int, payload) -> void: sent.append([peer, ty, payload]))
	svc.clock = func() -> int: return int(now.t)
	for id in [2, 3, 4]:
		svc.on_message(id, {"op": "hello", "name": "P%d" % id})
	svc.on_message(2, {"op": "invite", "uid": 3})
	svc.on_message(3, {"op": "accept", "uid": 2})
	var pending: Array = []  # callbacks waiting for "Cloudflare"
	svc.ice_source = func(done: Callable) -> void: pending.append(done)
	var turn_ice := [{"urls": ["turn:turn.cloudflare.com:3478?transport=udp"], "username": "u", "credential": "c"}]
	var gos := func() -> Array: return sent.filter(func(x: Array) -> bool: return x[1] == 14)
	sent.clear()
	svc.on_message(2, {"op": "p2p", "mode": "ffa"})
	_check(pending.size() == 1 and gos.call().is_empty(), "the go waits for the credentials")
	(pending[0] as Callable).call(turn_ice)
	var g: Array = gos.call()
	_check(g.size() == 2 and g.all(func(x: Array) -> bool: return x[2].ice == turn_ice) and not g.any(func(x: Array) -> bool: return x[0] == 4),
		"both members, and nobody else, get the TURN credentials")
	sent.clear()
	now.t += 1000
	svc.on_message(2, {"op": "p2p", "mode": "ffa"})
	_check(pending.size() == 1 and gos.call().is_empty() and sent.any(func(x: Array) -> bool: return x[0] == 2 and x[1] == 15),
		"a second go within the cooldown mints nothing")
	sent.clear()
	now.t += Service.P2P_COOLDOWN_MS
	svc.on_message(2, {"op": "p2p", "mode": "ffa"})
	_check(pending.size() == 2, "after the cooldown the leader can host again")
	(pending[1] as Callable).call([])
	g = gos.call()
	_check(g.size() == 2 and g.all(func(x: Array) -> bool: return x[2].ice == svc.ice), "Cloudflare failed: the go carries STUN")
	sent.clear()
	now.t += Service.P2P_COOLDOWN_MS
	svc.on_message(2, {"op": "p2p", "mode": "ffa"})
	svc.on_message(3, {"op": "leave"})
	(pending[2] as Callable).call(turn_ice)
	_check(gos.call().is_empty(), "a friend who left before the answer: the party of one gets no go and no credentials")


func _run() -> void:
	_framing_part()
	_service_part()
	_turn_part()
	await _rtc_part()
	print("P2P_HOST_TEST ", "PASS" if fails == 0 else "FAIL %d" % fails)
	quit(0 if fails == 0 else 1)
