# The party hub on the game server: players connect from the title screen (before any match), see who else is
# connected, invite them or share a code, and the leader sends the whole party into a match together.
# Rules live in net/party.gd (upstream Party.luau). Messages (net/mp_host.gd C_PARTY / S_PARTY / S_GO):
#   C_PARTY var {op, ...}: hello {name} · invite {uid} · accept {uid} · decline {uid} · kick {uid} · leave
#                          · join_code {code} · go {ranked} · rename {name} · ping · p2p {mode}
#   S_PARTY var {me, name, code, state: Party.state, players: [{uid, name}]}      S_GO var {key, ranked}
# Player-hosted Casual (p2p): the leader's own browser runs the match. The hub only sends every member S_GO with
# p2p = the leader's uid and the ICE servers, then carries their WebRTC offers, answers and candidates between party
# members (C_RTC / S_RTC, on_rtc); the match's packets never pass through here. No Stars, no Elo.
# Who is listed (upstream PartyPanel lists Players:GetPlayers(), refreshed on PlayerAdded / PlayerRemoving): a client
# that pings (every PartyNetModel.PING_S, answered with its S_PARTY) is listed while it was heard from in the last
# AWAY_MS; a socket that went quiet (a closed phone tab whose close never reached the server, a dead network) drops
# out of everyone's list at the next tick() and comes back with its next ping; after DEAD_MS it is closed. Its party and code stay meanwhile (a
# background tab stops its frames). Clients that never pinged (older builds) are always listed, as before.
# Names: a bare name ("", Player, Guest, or Commander, an older client's default) becomes Guest_ and five letters / digits,
# unique in the hub, as the match server's guest numbers (net/mp_host.gd _guest_number).
#   S_LOBBIES var {lobbies, kinds}: the public matches (title screen cards), on hello and about once a second
class_name PartyService
extends RefCounted

const PartyCore := preload("res://net/party.gd")
const MAX_HUB := 200
const LISTED := 64
const CODE_CHARS := "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const CODE_LEN := 6
const BURST := 12.0
const RATE := 4.0
const AWAY_MS := 15000
const DEAD_MS := 90000  # CUSTOM (owner 2026-12-30): a pinging peer quiet this long is a dead connection; tick() returns it to be closed
const PING_MIN_MS := 1000
const BARE_NAMES := ["", "player", "guest", "commander"]
const GuestName := preload("res://net/guest_name.gd")
## signaling: a link's offer, answer and a dozen or two ICE candidates come in a burst
const RTC_BURST := 80.0
const RTC_RATE := 20.0
const RTC_SDP_MAX := 12000
## the ICE servers a p2p go hands out when no TURN key is set or Cloudflare doesn't answer (FRONTLINE_ICE in
## server.env, a JSON array, replaces them; TURN: FRONTLINE_TURN_KEY_ID / _TOKEN, net/turn_ice.gd)
const DEFAULT_ICE := [{"urls": ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"]}]
var ice: Array = DEFAULT_ICE.duplicate(true)
## (done: Callable) -> void, done(servers: Array): fresh TURN credentials for one p2p go (net/turn_ice.gd fetch, set
## by net/mp_node.gd when the VM has a TURN key); [] means use `ice`. Unset: every go gets `ice`.
var ice_source := Callable()
## a leader can't ask for TURN credentials more often than this (each go mints a set at Cloudflare)
const P2P_COOLDOWN_MS := 5000
var _rtc_tickets := {}  # secret -> {host, viewer, key, mode, ice}
var _rtc_crypto := Crypto.new()
var _p2p_t := {}             # leader peer -> msec of its last p2p go with fresh credentials

var party: PartyCore
var send: Callable           # (peer: int, type: int, payload) -> void
var rng := RandomNumberGenerator.new()
var peers := {}              # peer -> {name, code, tokens, t, seen, pings, ping_t, away}
## () -> int msec; tests set a fake clock
var clock: Callable = Time.get_ticks_msec
## () -> {lobbies, kinds}: the public-match list for the title's cards (net/mp_node.gd lobby_list); sent as S_LOBBIES
var lobby_list := Callable()
var commander_lookup := Callable()
const COMMANDER_REFRESH_MS := 30_000
var _match_parties := {}
var _codes := {}             # code -> peer


func _init(send_fn: Callable) -> void:
	send = send_fn
	rng.randomize()
	party = PartyCore.new()
	party.changed.connect(func(ids: Array) -> void:
		for id: int in ids:
			if peers.has(id):
				_push(id))


func has_peer(peer: int) -> bool:
	return peers.has(peer)


## True while a party with this key exists (a match join may name it to keep the party on one team).
func key_alive(key: String) -> bool:
	if key == "":
		return false
	for peer: int in peers:
		if party.key_of(peer) == key:
			return true
	return false


## {key: size} of every party this hub holds (shared with the other rooms, net/mp_node.gd _room_sync).
func sizes() -> Dictionary:
	var out := {}
	for peer: int in peers:
		var k := party.key_of(peer)
		if k != "" and not out.has(k):
			out[k] = party.members(peer).size()
	return out


func size_for_key(key: String) -> int:
	if key.is_empty():
		return 0
	for peer: int in peers:
		if party.key_of(peer) == key:
			return party.members(peer).size()
	return 0


func match_joined(peer: int, key: String) -> void:
	if not key.is_empty():
		_match_parties[peer] = key
		_push_all()


func match_left(peer: int) -> void:
	if _match_parties.erase(peer):
		_push_all()


func _busy(peer: int) -> bool:
	var key := party.key_of(peer)
	return not key.is_empty() and _match_parties.values().has(key)


func on_message(peer: int, d: Variant) -> void:
	if not (d is Dictionary):
		return
	var op := str(d.get("op", ""))
	if op == "hello":
		if not peers.has(peer):
			_hello(peer, str(d.get("name", "")), str(d.get("dev", "")).substr(0, 32))
			if peers.has(peer):
				_refresh_commander(peer, d.get("commander_session", ""))
		return
	if not peers.has(peer):
		return
	var p: Dictionary = peers[peer]
	var now: int = clock.call()
	p.seen = now
	if op == "ping":
		if now - int(p.ping_t) < PING_MIN_MS:
			return
		p.ping_t = now
		_refresh_commander(peer, d.get("commander_session", ""))
		var first := not bool(p.pings)
		p.pings = true
		if bool(p.away):
			p.away = false
			_push_all()  # (back in everyone's list; its own S_PARTY included)
		elif first:
			_push_all()
		else:
			_push(peer)  # the answer: keeps its link and its list fresh
		return
	var real := Time.get_ticks_msec()
	p.tokens = minf(BURST, float(p.tokens) + float(real - int(p.t)) / 1000.0 * RATE)
	p.t = real
	if float(p.tokens) < 1.0:
		return
	p.tokens = float(p.tokens) - 1.0
	var uid := int(d.get("uid", 0)) if d.get("uid", 0) is int else 0
	if op in ["invite", "accept", "join_code", "go", "p2p"] and _busy(peer):
		_notice(peer, "You are already in a match.")
		return
	match op:
		"rename":
			var display_name := _clean_name(str(d.get("name", "")))
			if _bare(display_name):
				return  # (keeps its guest number)
			if display_name != p.name:
				p.name = display_name
				party.names[peer] = display_name
				_push_all()
		"invite":
			if _busy(uid):
				_notice(peer, "That player is already in a match.")
				return
			var r := party.invite(peer, uid)
			if not r.ok and r.reason != "":
				_notice(peer, r.reason)
		"accept":
			if _busy(uid):
				_notice(peer, "That player is already in a match.")
				return
			var r := party.accept(peer, uid)
			if not r.ok:
				_notice(peer, r.reason)
		"decline": party.decline(peer, uid)
		"kick": party.kick(peer, uid)
		"leave": party.leave(peer)
		"join_code": _join_code(peer, str(d.get("code", "")))
		"go": _go(peer, bool(d.get("ranked", false)), str(d.get("mode")) if d.get("mode") in ["teams", "world"] else "ffa")
		"p2p": _go_p2p(peer, "world" if d.get("mode") == "world" else "ffa")
		"rtc_resume": _resume_p2p(peer, str(d.get("ticket", "")))


## C_RTC: one WebRTC signaling message to a member of the sender's party (offer, answer or ICE candidate).
func on_rtc(peer: int, d: Variant) -> void:
	if not (d is Dictionary) or not peers.has(peer):
		return
	var p: Dictionary = peers[peer]
	var real := Time.get_ticks_msec()
	p.rtc_tokens = minf(RTC_BURST, float(p.get("rtc_tokens", RTC_BURST)) + float(real - int(p.get("rtc_t", real))) / 1000.0 * RTC_RATE)
	p.rtc_t = real
	if float(p.rtc_tokens) < 1.0:
		return
	p.rtc_tokens = float(p.rtc_tokens) - 1.0
	var to := int(d.get("to", 0)) if d.get("to", 0) is int else 0
	var k := str(d.get("k", ""))
	var data = d.get("d")
	var key := party.key_of(peer)
	if to == peer or not peers.has(to):
		return
	if (key == "" or party.key_of(to) != key) and not _can_signal_resume(peer, to):
		return
	match k:
		"offer", "answer":
			if not (data is String) or (data as String).length() > RTC_SDP_MAX:
				return
		"cand":
			if not (data is Array and data.size() == 3 and data[0] is String and data[1] is int and data[2] is String) \
					or (data[0] as String).length() > 64 or (data[2] as String).length() > 1024:
				return
		_:
			return
	send.call(to, 21, {"from": peer, "k": k, "d": data})


func peer_left(peer: int) -> void:
	if not peers.has(peer):
		return
	_codes.erase(peers[peer].code)
	_p2p_t.erase(peer)
	_clear_host_tickets(peer)
	peers.erase(peer)  # (before the party notices: nothing is pushed to the closed connection)
	party.removed(peer)
	_push_all()


func _clean_name(pname: String) -> String:
	var nm := ""
	for c in pname.strip_edges():
		if c.unicode_at(0) >= 32 and c.unicode_at(0) != 127:
			nm += c
	nm = nm.substr(0, 16)
	return nm if not nm.is_empty() else "Player"


func _bare(nm: String) -> bool:
	return nm.to_lower() in BARE_NAMES


## A bare name gets "Guest_" and five letters / digits not used by another hub peer.
func _guest_name() -> String:
	var taken := {}
	for o: int in peers:
		taken[str(peers[o].name)] = true
	for _i in 200:
		var cand := GuestName.make(rng)
		if not taken.has(cand):
			return cand
	return GuestName.make(rng)


## Called about once a second by net/mp_node.gd: a pinging peer not heard from for AWAY_MS leaves everyone's list, and
## one quiet for DEAD_MS is returned (its socket is dead: mp_node closes it). A client that never pinged is never returned.
func tick() -> Array:
	var now: int = clock.call()
	var changed := false
	var dead := []
	for o: int in peers:
		var p: Dictionary = peers[o]
		if not bool(p.pings):
			continue
		if not bool(p.away) and now - int(p.seen) > AWAY_MS:
			p.away = true
			changed = true
		if now - int(p.seen) > DEAD_MS:
			dead.append(o)
	if changed:
		_push_all()
	return dead


func _listed(o: int) -> bool:
	return not bool(peers[o].away) and not _stale(o)


## An older entry of somebody who is here again: the same browser (hello's `dev`: another tab, a reload, the guest one
## was before logging in) or the same account name. Only the newest one is listed (owner 2026-12-03: "Invites have
## stale guest").
func _stale(o: int) -> bool:
	var p: Dictionary = peers[o]
	var dev := str(p.get("dev", ""))
	var nm := str(p.name)
	for n: int in peers:
		var q: Dictionary = peers[n]
		if n == o or bool(q.away) or int(q.seq) < int(p.seq):
			continue
		if (dev != "" and str(q.get("dev", "")) == dev) or (not nm.begins_with("Guest_") and str(q.name) == nm):
			return true
	return false


var _seq := 0


func _next_seq() -> int:
	_seq += 1
	return _seq


func _same_dev(a: int, b: int) -> bool:
	var dev := str(peers[a].get("dev", "")) if peers.has(a) else ""
	return dev != "" and str(peers[b].get("dev", "")) == dev


func _hello(peer: int, pname: String, dev := "") -> void:
	if peers.has(peer) or peers.size() >= MAX_HUB:
		return
	var nm := _clean_name(pname)
	if _bare(nm):
		nm = _guest_name()
	var code := ""
	while code == "" or _codes.has(code):
		code = ""
		for i in CODE_LEN:
			code += CODE_CHARS[rng.randi() % CODE_CHARS.length()]
	var now: int = clock.call()
	peers[peer] = {"name": nm, "code": code, "tokens": BURST, "t": Time.get_ticks_msec(), "seen": now, "pings": false, "ping_t": -PING_MIN_MS, "away": false, "dev": dev, "seq": _next_seq()}
	_codes[code] = peer
	party.names[peer] = nm
	_push_all()
	_push_lobbies_to(peer)


## Joining by code: the code's owner's party takes you in (made if they had none). The code is the consent.
func _join_code(peer: int, code: String) -> void:
	var owner: int = _codes.get(code.strip_edges().to_upper(), 0)
	if owner == 0 or owner == peer:
		_notice(peer, "No party found for that code.")
		return
	if _busy(owner):
		_notice(peer, "That party is already in a match.")
		return
	if party.key_of(peer) != "" and party.key_of(peer) == party.key_of(owner):
		_notice(peer, "You are already in that party.")
		return
	# (the owner's own invite, accepted at once; a party of 8 refuses)
	var box: Dictionary = party._invites.get(peer, {})
	box[owner] = party.now()
	party._invites[peer] = box
	var r := party.accept(peer, owner)
	if not r.ok:
		_notice(peer, r.reason)


func _go(peer: int, ranked: bool, mode: String) -> void:
	var key := party.key_of(peer)
	if key == "" or not party.is_leader(peer):
		return
	for m: int in party.members(peer):
		if peers.has(m):
			send.call(m, 14, {"key": key, "ranked": ranked, "mode": mode})


## The leader hosts the party's match in their own browser: every member is told to connect to it (the leader's go
## has p2p == its own uid, so it opens the host). A party of one has nobody to host for.
func _go_p2p(peer: int, mode: String) -> void:
	var key := party.key_of(peer)
	if key != "" and not party.is_leader(peer):
		return
	var members: Array = party.members(peer) if key != "" else []
	if members.size() < 2:
		_notice(peer, "Invite friends to your party first.")
		return
	if not ice_source.is_valid():
		_send_p2p(peer, key, members, mode, ice)
		return
	var now: int = clock.call()
	if _p2p_t.has(peer) and now - int(_p2p_t[peer]) < P2P_COOLDOWN_MS:
		_notice(peer, "Wait a few seconds before hosting again.")
		return
	_p2p_t[peer] = now
	# TURN credentials go only to this party's members, the ones in it when the answer comes back
	ice_source.call(func(servers: Array) -> void:
		if not peers.has(peer) or party.key_of(peer) != key or (key != "" and not party.is_leader(peer)) or _busy(peer):
			return
		var now_members: Array = party.members(peer) if key != "" else []
		if now_members.size() < 2:
			return
		_send_p2p(peer, key, now_members, mode, servers if not servers.is_empty() else ice))


func _send_p2p(peer: int, key: String, members: Array, mode: String, servers: Array) -> void:
	_clear_host_tickets(peer)
	for m: int in members:
		if not peers.has(m):
			continue
		var payload := {"key": key, "ranked": false, "mode": mode, "p2p": peer, "ice": servers}
		if m != peer:
			var ticket := _rtc_crypto.generate_random_bytes(32).hex_encode()
			_rtc_tickets[ticket] = {"host": peer, "viewer": m, "key": key, "mode": mode, "ice": servers}
			payload["rtc_ticket"] = ticket
		send.call(m, 14, payload)


func _clear_host_tickets(host: int) -> void:
	for ticket in _rtc_tickets.keys():
		if int(_rtc_tickets[ticket].host) == host:
			_rtc_tickets.erase(ticket)


func _resume_p2p(peer: int, ticket: String) -> void:
	var route: Dictionary = _rtc_tickets.get(ticket, {}) if ticket.length() == 64 else {}
	if route.is_empty() or not peers.has(int(route.host)) or (int(route.viewer) != peer and peers.has(int(route.viewer))):
		send.call(peer, 14, {"rtc_resume_expired": true})
		return
	route.viewer = peer
	route["redeemed"] = true
	send.call(peer, 14, {"key": route.key, "ranked": false, "mode": route.mode, "p2p": route.host,
		"ice": route.ice, "rtc_ticket": ticket, "rtc_rejoin": true})


func _can_signal_resume(a: int, b: int) -> bool:
	for route in _rtc_tickets.values():
		if bool(route.get("redeemed", false)) and ((route.host == a and route.viewer == b) or (route.host == b and route.viewer == a)):
			return true
	return false


func _notice(peer: int, text: String) -> void:
	send.call(peer, 15, {"text": text})


func _refresh_commander(peer: int, session) -> void:
	if not commander_lookup.is_valid():
		return
	var seat: Dictionary = peers[peer]
	var now: int = clock.call()
	if not session is String or session.is_empty() or session.length() > 200:
		seat.erase("commander_request")
		seat.erase("commander_identity")
		if seat.erase("commander"):
			_push_all()
		return
	var identity: String = session.sha256_text()
	if identity != seat.get("commander_identity", ""):
		seat["commander_identity"] = identity
		seat.erase("commander_request")
		if seat.erase("commander"):
			_push_all()
	if now < int(seat.get("commander_next", -1)):
		return
	seat["commander_next"] = now + COMMANDER_REFRESH_MS
	var request := _next_seq()
	seat["commander_request"] = request
	commander_lookup.call(session, func(ok: bool, row: Dictionary) -> void:
		if not peers.has(peer) or int(peers[peer].get("commander_request", -1)) != request:
			return
		var public_stats := {}
		if ok and row.get("username") is String and not str(row.username).is_empty() and row.has("wins") and row.has("matches"):
			public_stats = {"username": row.username, "wins": int(row.wins), "matches": int(row.matches)}
		if public_stats != peers[peer].get("commander", {}):
			peers[peer]["commander"] = public_stats
			_push_all())


func top_commander() -> Dictionary:
	var best := {}
	for seat: Dictionary in peers.values():
		if seat.away:
			continue
		var row: Dictionary = seat.get("commander", {})
		if row.is_empty():
			continue
		if best.is_empty() or row.wins > best.wins or (row.wins == best.wins and (
				row.matches < best.matches or (row.matches == best.matches and str(row.username) < str(best.username)))):
			best = row
	return best


func _push_all() -> void:
	for peer: int in peers:
		_push(peer)


func _push(peer: int) -> void:
	var mine := party.key_of(peer)
	var players: Array = []
	for o: int in peers:
		if o != peer and _listed(o) and not _same_dev(peer, o) and not _busy(o) and (mine == "" or party.key_of(o) != mine):
			players.append({"uid": o, "name": peers[o].name})
			if players.size() >= LISTED:
				break
	send.call(peer, 13, {"me": peer, "name": peers[peer].name, "code": peers[peer].code, "state": party.state(peer), "players": players, "top_commander": top_commander()})


## Every hub peer gets the public-match list (S_LOBBIES), called about once a second by net/mp_node.gd.
func push_lobbies() -> void:
	if not lobby_list.is_valid() or peers.is_empty():
		return
	var d: Dictionary = lobby_list.call()
	for peer: int in peers:
		send.call(peer, 17, d)


func _push_lobbies_to(peer: int) -> void:
	if lobby_list.is_valid():
		send.call(peer, 17, lobby_list.call())
