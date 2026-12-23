# Multiplayer host (multiplayer phases 1-2): runs the real sim inside this process (a dedicated server, or a
# player's PC) and speaks a small packet protocol to remote viewers (MPClient). Transport-agnostic: `send` is a
# Callable(peer: int, packet: PackedByteArray); feed incoming packets to on_message(peer, packet).
#
# Server to client: first byte = type, rest = payload.
#   S_HELLO    var dict {map_tab, map_i, nations:[[name,#color,ai,bot,human,prot,alive,flag,skin],...] (client id order), my, diff,
#              team_game, team_expected, awards, ranked}
#   S_SNAPSHOT NetRep tiles packet (every owned tile)      S_DELTA  NetRep tiles packet (changes this tick)
#   S_NATIONS  NetRep nations packet                        S_LISTS  NetRep lists packet
#   S_STATE    var dict {tick, elapsed, state, deploy_t, peace, shields:{id:until}, tiles?}
#   S_EVENT    var dict {text, kind}                        S_END    var dict {winner, ranks:[[id,land,alive],...]}
#   S_STIMERS  NetRep.encode_struct_timers: flat floats [tile, bt, hp, n, n reload stamps, ...] of the structures that
#              changed this tick (the structs list only travels when main._sv changes)
# Client to server:
#   C_JOIN     var dict {name, flag, skin, token, party, mode, ranked, build, unlocked}                        C_INTENT var dict (validated here, applied as the sender's nation; optional int seq, echoed as S_MINE's ack)
class_name MPHost
extends RefCounted

const NetRepC = preload("res://net/rep.gd")
const BuildInfoC = preload("res://net/build_info.gd")
const GuestNameC = preload("res://net/guest_name.gd")
const NetIntentsC = preload("res://net/intents.gd")
const AdminConsoleC = preload("res://net/admin_console.gd")

const S_HELLO := 1
const S_SNAPSHOT := 2
const S_DELTA := 3
const S_NATIONS := 4
const S_LISTS := 5
const S_STATE := 6
const S_EVENT := 7
const S_END := 8
# Flow control (a slow viewer ran minutes behind): each tick's packets end with S_TICK {u32 tick}, the viewer answers
# C_ACK {t} once it has applied them, and the host holds back a viewer with too much unanswered, then sends all it
# missed as one batch. A viewer that never acks (an older build) is sent every tick, as before.
const S_TICK := 22
const C_ACK := 6
const C_LEAVE := 7
# CUSTOM (owner 2026-12-04): a match nobody is connected to ends after this long (held seats would keep it running)
const ABANDON_SECS := 120.0
# CUSTOM (owner 2026-12-07, "end the match when only bots remain"): when every person has LEFT on purpose (no seat is
# held for anybody, so nobody can come back) only bots are left, and the match ends after this long. A seat that is
# merely disconnected keeps ABANDON_SECS. (All people knocked out already ends it at once: check_end.)
const BOTS_ONLY_SECS := 20.0
var abandoned := false
var _empty_t := 0.0
const LAG_TICKS := 10     # unanswered ticks before holding back
const LAG_MS := 1500      # or the oldest unanswered tick being this old
const S_FALLOUT := 19  # NetRep.encode_fallout: tiles whose fallout flag changed (the snapshot sends them all)
const S_STIMERS := 20  # NetRep.encode_struct_timers: structures whose construction, reload stamps or hp changed this tick
const S_MINE := 18  # NetRep.encode_mine: the receiver's own nation numbers and attacks, every tick
const S_TEAMS := 12  # var {names, config, me_team, teams: {id: team}} (ids in the receiver's space), once the teams are made
const S_RESULT := 11  # var {placement, elo_before, elo_after, ranked}: this person's result, after the account service rated the match
const S_REJECT := 10  # var {reason}: the join was refused (full, ranked match needs an account, bad session)
const S_NATION_INFO := 9  # var [[id, name, #color, alive, human, flag, skin], ...] in the receiver's id space
const TeamsC = preload("res://net/teams.gd")
const RecC = preload("res://net/replay_rec.gd")
const C_JOIN := 1
const C_PARTY := 3   # var {op, ...}: the party hub (net/party_service.gd)
const S_PARTY := 13  # var {me, code, state, players}
const S_GO := 14     # var {key, ranked, mode[, p2p, ice]}: the party leader chose a match, everyone joins it (p2p: the
                     # leader's own browser hosts it; p2p is the leader's hub uid, ice the WebRTC ICE servers)
const C_RTC := 5     # var {to, k, d}: WebRTC signaling to a party member through the hub (k offer / answer / cand)
const S_RTC := 21    # var {from, k, d}: the same, relayed by the hub (net/party_service.gd on_rtc)
const S_NOTICE := 15 # var {text}
const C_INTENT := 2
const C_VOTE := 4    # var {vote: bool}: wants the waiting match to start now
const C_QCHAT := 8   # var {id, tile}: a quick chat phrase (net/quick_chat.gd), tile = a ping (-1: none)
const C_RESYNC := 9  # var {}: the viewer's sampled ownership hash (S_TICK's optional trailing u32) differs: send it a snapshot
const RESYNC_GAP_MS := 5000
var desync_reports := 0  # C_RESYNC taken (the telemetry line shows the window's count)
const S_LOBBY := 16  # var {on, left, players (people + bot players shown), humans, max, votes, need, voted, names, team, teams, ranked, total, vote_min, solo_in, waiting, vote_started}: the waiting room
const S_LOBBIES := 17  # var {lobbies: [{id, map, map_name, max, players, starts_in, joinable, mode, teams, ranked, live, waiting}], kinds, ranked_kinds}: the
                       # hub's public-match list for the title screen's cards (upstream LobbyDirectory's list; net/mp_node.gd lobby_list)
# Waiting room (upstream MatchServer: lobby, then a shared spawn phase): LOBBY_SECS from the first player in; two thirds
# of the waiting players voting (at least VOTE_MIN of them) starts it in VOTE_START_SECS;
# joins close JOIN_CLOSE_SECS before the start; then everyone picks a start within SPAWN_SECS (nobody who didn't gets one
# chosen for them).
# Upstream's waiting room again (owner 2026-12-08, "Implement the upstream lobby"; it had held the countdown for a second
# player since 2026-11-29): the countdown runs from the first player; a vote needs VOTE_MIN players, except that one player
# who has waited alone VOTE_SOLO_AFTER_SECS may vote it through; the empty places show bot players joining in the last
# FILL_REVEAL_SECS, one by one (MatchServer.fill_schedule). A team game still needs two people.
const LOBBY_SECS := 60.0
const VOTE_SHARE := 2.0 / 3.0
const VOTE_START_SECS := 10.0
const VOTE_SOLO_AFTER_SECS := 30.0   # MatchServer.VOTE_SOLO_AFTER_S
const FILL_REVEAL_SECS := 10.0       # MatchServer.FILL_REVEAL_S: the bot players show up in the waiting room's list in the last of these
const FILL_RAMP := 1.8               # arrivals thicken toward the start: window * u^(1 / FILL_RAMP)
const FILL_PARTY_CHANCE := 0.3       # now and then someone follows the one before a moment later, like friends joining
const FILL_PARTY_GAP_S := [0.06, 0.45]
const VOTE_MIN := 2  # default; FRONTLINE_VOTE_MIN=1 (net/mp_node.gd) lets one player start a match (host.vote_min)
const JOIN_CLOSE_SECS := 6.0
const SPAWN_SECS := 20.0

const ALLOWED := ["spawn", "move_warship", "attack", "boat", "build", "nuke", "reinforce", "retreat", "ally_request", "ally_break", "donate", "donate_gold", "ally_reply", "ally_extend", "move_capital", "delete"]
const MAX_INTENT_BYTES := 512
const BURST := 60.0
const RATE := 30.0  # intents per second, refilled continuously
# The most of one build or bomb a single intent can ask for: the bulk ring's last slot (UIRules.MAX_BULK, client/ui/ui_rules.gd).
# Was 10, so a bulk launch of 41 nukes sent only 10 online (owner report 2026-12-02). Every bomb is still checked by try_build.
const MAX_AMOUNT := 50

var g  # main.gd
var send: Callable
var build_id := BuildInfoC.ID   # logged next to each client's build id (net/build_info.gd); a mismatch is only logged
var peer_open: Callable = Callable()  # (peer) -> bool; the server sets it so nothing is built for a peer whose socket is closed
var held_ticks := 0       # peer-ticks held back by flow control (telemetry)
var skipped_closed := 0   # per-tick packets not built because the peer's socket was not open (telemetry)
var peers := {}  # peer -> {nid, name, tokens, t}
var _guest_rng := RandomNumberGenerator.new()  # guest numbers (_guest_number); not g.rng, so the sim's draws stay the same
var _guest_rng_seeded := false
var _GUEST_RE :=RegEx.create_from_string("^Guest_[A-Z0-9]{4,10}$")
var ended := false
var max_humans := 8
var slots: Array = []  # nation ids reserved for people (1 = PLAYER), in join order
var _sv_sent := -1
var _stimers := {}  # tile -> Vector4: the structure timers viewers were last sent (NetRep.encode_struct_timers)
var _ntick := 0
var log_fn: Callable = Callable()
var join_gate: Callable = Callable()  # (peer, dict) -> void; when set, it decides (maybe later) and calls join()/reject()
var on_end: Callable = Callable()     # (result dict) once, when the match ends
var ranked := false
# team games (ranked teams, casual teams): players only, no bot players, tribes on no team
var team_game := false
var lobby_enabled := true    # a dedicated server waits for people first; a PC that hosts for friends does not
var lobby := false           # true while the waiting room is open
var lobby_secs := LOBBY_SECS  # FRONTLINE_LOBBY_SECS
var vote_min := VOTE_MIN  # FRONTLINE_VOTE_MIN (1 or 2)
var lobby_left := LOBBY_SECS
var _votes := {}             # peer -> true
var _vote_locked := false
var _lobby_sent := 0.0
var _alone_t := 0.0          # seconds one person has waited alone (the solo vote)
var _fill := {}              # the bot players shown joining: {names, at (s into the reveal), shown}
var _fill_t := 0.0
var team_expected := 0       # the roster size; the teams are made when this many have joined (or after TEAM_WAIT_SECS)
var teams_ready := false
var team_config := ""        # the team list (net/teams.gd): "2".."7" teams, Duos / Trios / Quads, Humans Vs Nations
var team_players := 0        # FRONTLINE_TEAM_PLAYERS: the places a team room has before team_slots (0: team_expected as set)
var team_fixed := ""         # FRONTLINE_TEAM_CONFIG (owner 2026-12-18, "set the team game server to duos"): every team game of this room uses this list ("" draws one as upstream)
var team_force := ""         # the next team list, when the room's card already showed one (net/mp_node.gd); "" draws one
var pending_party := {}     # peer -> party key named in its join (checked by party_valid)
var party_valid := Callable()
var party_size := Callable()
var party_joined := Callable()
var party_left := Callable()
var _reservations := {}
const PARTY_SEAT_SECONDS := 15_000
var team_groups := {}        # peer -> party key (players who queued together stay on one team)
var _team_wait := 0.0
const TEAM_WAIT_SECS := 60.0
## the match a party leader's browser hosts over WebRTC: no Stars, no Elo (the viewers read it in S_HELLO "p2p")
var p2p := false
var host_is_player := false  # a player's PC: nation 1 is played locally, remote people take the other slots
const RESUME_GRACE_MS := 30_000
var _crypto := Crypto.new()
var started_ms := 0
var replay_dir := ""      # set (FRONTLINE_REPLAY_DIR): matches are recorded into this folder
var on_replay: Callable = Callable()  # (info: {path, size, ticks, packets, truncated, owners: [...]}) once, when a recorded match ends
var rec = null  # ReplayRec  # the recording of the match in progress
var rec_peer := -1         # the viewer whose stream is recorded (the first person in; another when they leave)
var rec_silent := false    # true while a packet is only for the recording (a camera change)
var rec_owners := {}       # replay owner key -> true, for everybody who took a seat ("a:<account>" or "g:<name>")
var died_tick := {}  # human nid -> tick it was eliminated
var left_early := {}  # human nid -> true when the person left a running match


func _init(main, send_cb: Callable) -> void:
	g = main
	# every packet to the match's recorded viewer is also written to the replay (net/replay_rec.gd)
	send = func(peer: int, pkt: PackedByteArray) -> void:
		if peer == rec_peer and rec != null:
			rec.add(pkt)
			if rec_silent:
				return
		send_cb.call(peer, pkt)


## Starts a match: the map, `bots` AI players, and the spawn phase for the people who join.
func start_match(map_tab: int, map_i: int, bots: int, diff := 1) -> void:
	g.map_tab = map_tab
	g.map_i = map_i
	g.bot_players = 0 if team_game else bots  # no bot players in a team game (tribes still exist)
	if team_game:
		pick_team_config()
	else:
		team_config = ""
	# upstream MatchServer: Humans Vs Nations has as many of the map's nations as people (nation_limit), picked at
	# random; every other team game has none (config.nations = false; tribes stay)
	g.nation_limit = (team_expected if team_config == TeamsC.HVN else 0) if team_game else -1
	g.team_mode = team_game
	g.team_names = []
	g.winner_team = 0
	teams_ready = false
	_team_wait = 0.0
	g.diff_i = diff
	g.net_remote = false
	g.net_host = self
	g._start_game()
	g.net_rec = true
	g.net_dirty = PackedInt32Array()
	ended = false
	abandoned = false
	_empty_t = 0.0
	_sv_sent = -1
	if party_left.is_valid():
		for peer: int in peers:
			party_left.call(peer)
	peers.clear()
	_reservations.clear()
	team_groups.clear()
	died_tick.clear(); left_early.clear(); departed.clear(); peak_land.clear()
	if rec != null:
		rec.discard()
	rec = null
	rec_peer = -1
	rec_owners.clear()
	started_ms = Time.get_ticks_msec()
	lobby = uses_lobby()
	lobby_left = lobby_secs
	_votes.clear()
	_vote_locked = false
	_alone_t = 0.0
	_fill = {}
	_fill_t = 0.0
	# reserve a nation slot for every person that may join, so every viewer's nation list is complete from the start
	slots = [int(g.PLAYER)]
	for _i in range(1, max_humans):
		var sid: int = g._new_nation("(open)", Color(0.5, 0.5, 0.5), false)
		g.nations[sid].alive = false
		slots.append(sid)
	g._rebuild_kind_cache()


func uses_lobby() -> bool:
	return lobby_enabled and not host_is_player


func human_count() -> int:
	return peers.size()


func any_placed() -> bool:
	for p in peers.values():
		if int(g.nations[p.nid].land) > 0:
			return true
	return false


func _reserved_seats(except_key := "") -> int:
	var total := 0
	var now := Time.get_ticks_msec()
	for key in _reservations.keys():
		var r: Dictionary = _reservations[key]
		if now >= int(r.until) or int(r.remaining) <= 0:
			_reservations.erase(key)
		elif key != except_key:
			total += int(r.remaining)
	return total


func _admit_party(key: String) -> bool:
	var limit := mini(max_humans, team_expected) if team_game and team_expected > 0 else max_humans
	if host_is_player:
		limit -= 1
	var available := limit - peers.size() - _reserved_seats(key)
	if _reservations.has(key):
		return available > 0
	var size := int(party_size.call(key)) if not key.is_empty() and party_size.is_valid() else 1
	if maxi(size, 1) > available:
		return false
	if size > 1:
		_reservations[key] = {"remaining": size, "until": Time.get_ticks_msec() + PARTY_SEAT_SECONDS}
	return true


## A person arrives. Returns their nation id or -1 (full / match over).
## Arsenal unlocks a joining person sent (C_JOIN "unlocked"), until join() gives them a nation.
var pending_unlocked := {}
## Optional lists a viewer asked for in C_JOIN "caps" (peer -> {cap: true}); a viewer that names none gets exactly
## what it got before. "trainpos": the trains' engine and car positions each tick (no client drew trains online:
## main.trains holds sim records with struct references, which never travel). "rails": the railroads' corner tiles
## when they change (a viewer never builds the rail cache, so no client drew railroads online). The web-native
## client asks for both.
var peer_caps := {}
const CAPS := ["trainpos", "rails"]
var _rails_sig := -1  ## the railroads' signature this tick (_rails_now)
var _rails_pkt := PackedByteArray()
## The account server pays Stars for this match (net/mp_node.gd with INTERNAL_KEY): viewers then don't ask for solo Stars.
var awards_stars := false
var peak_land := {}  # nid -> most tiles held this match (online Stars, game/strikes.gd online_stars)


## The Arsenal ids a person owns: known ids only (nothing is owned by default since 2026-12-06; older saves and
## accounts still list Mega Nuke and Reinforcements themselves). For an account the match server
## (net/mp_node.gd _gate_join) puts the account server's own list here (its wallet); a guest's is their browser's word.
func clean_unlocked(v) -> Array:
	var out: Array = []
	if v is Array and v.size() <= 32:
		for id in v:
			var s := str(id)
			if s in out: continue
			for it in g.ARSENAL:
				if str(it.id) == s:
					out.append(s)
					break
	return out


func join(peer: int, pname: String, account = 0, flag := "", skin := "") -> int:
	if ended or peers.size() >= max_humans or peers.has(peer) or (team_game and teams_ready):
		return -1
	if uses_lobby() and (not lobby or (lobby_left < JOIN_CLOSE_SECS and not peers.is_empty())):
		reject(peer, "match_started")
		return -2
	var key := str(pending_party.get(peer, ""))
	if not _admit_party(key):
		reject(peer, "party_too_big" if not key.is_empty() else "match_full")
		return -2
	var nm := _guest_number(_clean_name(pname))
	var taken := {}
	for p in peers.values():
		taken[int(p.nid)] = true
	var nid := -1
	for sid in slots:
		if host_is_player and int(sid) == int(g.PLAYER):
			continue
		if not taken.has(int(sid)):
			nid = int(sid)
			break
	if nid < 0:
		return -1
	g.nations[nid].name = nm
	g.nations[nid].alive = true
	if nid != int(g.PLAYER):
		g.nations[nid].color = Color.from_hsv(g.rng.randf(), g.rng.randf_range(0.6, 0.85), g.rng.randf_range(0.85, 0.97))
	g.nations[nid]["human"] = true
	g.nations[nid]["cflag"] = flag if CosmeticsRules.is_flag(flag) else ""
	g.nations[nid]["cskin"] = skin if CosmeticsRules.is_skin(skin) else ""  # (upstream: the match's cosmetics map)
	g.nations[nid]["unlocked"] = pending_unlocked.get(peer, clean_unlocked(null))  # this person's Arsenal (game/ui_build.gd unlocked_for)
	pending_unlocked.erase(peer)
	g.nations[nid].ai = false
	g._rebuild_kind_cache()
	if not key.is_empty():
		team_groups[peer] = key
		if _reservations.has(key):
			_reservations[key].remaining -= 1
		if party_joined.is_valid():
			party_joined.call(peer, key)
	peers[peer] = {"nid": nid, "name": nm, "account": account, "resume": _crypto.generate_random_bytes(32).hex_encode(), "tokens": BURST, "t": Time.get_ticks_msec()}
	_rec_join(peer, nm, account)
	_send_hello(peer)
	_send_full(peer)
	_broadcast_nation_info(peer)
	if team_game and not lobby and peers.size() + (1 if host_is_player else 0) >= team_expected and _reserved_seats() == 0:
		make_teams()
	_send_lobby_all()
	return nid


## Tells every other viewer about the nation that `new_peer` now plays.
func _broadcast_nation_info(new_peer: int) -> void:
	var nid: int = peers[new_peer].nid
	var n: Dictionary = g.nations[nid]
	for peer in peers:
		if peer == new_peer:
			continue
		var my: int = peers[peer].nid
		send.call(peer, _pack(S_NATION_INFO, [[NetRepC.swap_id(nid, my), str(n.name), "#" + Color(n.color).to_html(false), bool(n.alive), true, g.flag_of(nid), g.skin_id_of(nid)]]))


## Events are small, server-originated and capped independently per recipient.
func emit_event(data: Dictionary, recipients := []) -> void:
	var now := Time.get_ticks_msec()
	for peer in peers:
		var player: Dictionary = peers[peer]
		var my := int(player.nid)
		if not recipients.is_empty() and not recipients.has(my):
			continue
		var available := minf(10.0, float(player.get("event_budget", 10)) + (now - int(player.get("event_ms", now))) * 0.008)
		player.event_ms = now
		player.event_budget = available
		if available < 1.0:
			continue
		var event := data.duplicate()
		for field in ["actor", "target"]:
			if event.has(field):
				event[field] = NetRepC.swap_id(int(event[field]), my)
		var packet := _pack(S_EVENT, event)
		if packet.size() <= 384:
			player.event_budget -= 1.0
			send.call(peer, packet)


## Sounds a viewer already plays from its own events or its own click (net/mp_client.gd _play_event, game/economy.gd
## _net_try_build): never sent again.
const SOUND_SKIP := ["atom_launch", "hydrogen_launch", "mirv_launch", "nuke_warning", "atom_hit", "hydrogen_hit", "sam_hit",
	"ally_suggest", "build", "build_warship", "warship", "spawn", "victory", "defeat", "click"]


## A sound for the person who plays nation `nid` (game/state.gd sfx_to; on a dedicated server also nation 1's own).
## Own budget, so a burst of shots never crowds out the events above.
func emit_sound(nid: int, key: String, vol_db := 0.0, pitch := -1.0) -> void:
	if key.length() > 32 or SOUND_SKIP.has(key):
		return
	var now := Time.get_ticks_msec()
	for peer in peers:
		var player: Dictionary = peers[peer]
		if int(player.nid) != nid or player.has("disconnected_until"):
			continue
		var available := minf(8.0, float(player.get("sfx_budget", 8)) + (now - int(player.get("sfx_ms", now))) * 0.006)
		player.sfx_ms = now
		player.sfx_budget = available
		if available < 1.0:
			return
		player.sfx_budget = available - 1.0
		send.call(peer, _pack(S_EVENT, {"type": "sfx", "key": key, "vol": vol_db, "pitch": pitch}))
		return


## A note for the person who plays nation `nid` (game/state.gd notify_to). Own budget, like the sounds.
func emit_note(nid: int, text: String, kind := "info") -> void:
	if text.is_empty() or not kind in ["info", "good", "bad"]:
		return
	var now := Time.get_ticks_msec()
	for peer in peers:
		var player: Dictionary = peers[peer]
		if int(player.nid) != nid or player.has("disconnected_until"):
			continue
		var available := minf(6.0, float(player.get("note_budget", 6)) + (now - int(player.get("note_ms", now))) * 0.004)
		player.note_ms = now
		player.note_budget = available
		if available < 1.0:
			return
		player.note_budget = available - 1.0
		send.call(peer, _pack(S_EVENT, {"type": "note", "text": text.substr(0, 160), "kind": kind}))
		return


func reject(peer: int, reason: String) -> void:
	send.call(peer, _pack(S_REJECT, {"reason": reason}))


func transport_lost(peer: int, now := -1) -> void:
	if not peers.has(peer) or ended or (g.state != "play" and not _holds_preplay_seats()):
		leave(peer)
		return
	if now < 0:
		now = Time.get_ticks_msec()
	var nid: int = peers[peer].nid
	# the waiting room keeps a seat only for the grace: closed tabs must not fill it up
	if not lobby and (_capital_seats() or _holds_preplay_seats()):
		peers[peer]["disconnected_until"] = -1
		if _capital_seats() and g.sim_cap.has_capital(nid):
			_set_bot_control(nid, true)
	else:
		peers[peer]["disconnected_until"] = now + RESUME_GRACE_MS


func _holds_preplay_seats() -> bool:
	return g.state == "pick" and not OS.has_environment("NO_CAPITALS")


func _capital_seats() -> bool:
	return g.state == "play" and g.sim_cap != null and g.sim_cap.on


func _set_bot_control(nid: int, enabled: bool) -> void:
	g.nations[nid]["bot"] = enabled
	g.nations[nid]["human"] = not enabled
	g._rebuild_kind_cache()
	if enabled and g.sim_ai != null:
		g.sim_ai.prepare_seat(nid)
		g.sim_ai.st[nid].next_think = g.sim_atk.tick


## A quick chat phrase from nation `nid` (a peer's C_QCHAT, or the hosting player's own key): checked, rate limited
## (QuickChat.GAP_MS, burst QuickChat.BURST) and sent to allies and teammates, or to everybody for an `all` phrase.
var _qchat := {}  # nid -> {b: tokens, ms}
func qchat_from(nid: int, id, tile := -1) -> bool:
	if ended or not QuickChat.valid(id) or nid <= 0 or nid >= g.nations.size() or not g.state in ["pick", "play"]:
		return false
	var now := Time.get_ticks_msec()
	var bucket: Dictionary = _qchat.get(nid, {"b": float(QuickChat.BURST), "ms": now})
	var b := minf(float(QuickChat.BURST), float(bucket.b) + float(now - int(bucket.ms)) / float(QuickChat.GAP_MS))
	if b < 1.0:
		_qchat[nid] = {"b": b, "ms": now}
		return false
	_qchat[nid] = {"b": b - 1.0, "ms": now}
	var pin := int(tile) if QuickChat.is_ping(id) and int(tile) >= 0 and int(tile) < g.W * g.H else -1
	var everyone := QuickChat.is_all(id)
	var recipients := [nid]
	for peer in peers:
		var o: int = int(peers[peer].nid)
		if o != nid and (everyone or g.allied(nid, o)):
			recipients.append(o)
	emit_event({"type": "qchat", "actor": nid, "id": int(id), "tile": pin}, recipients)
	# the hosting player's own screen (nation g.PLAYER is not a peer)
	if host_is_player and (nid == int(g.PLAYER) or everyone or g.allied(nid, int(g.PLAYER))):
		QuickChat.show(g, nid, int(id), pin)
	return true


func expire_disconnected(now: int) -> void:
	for peer in peers.keys():
		var seat: Dictionary = peers[peer]
		if not seat.has("disconnected_until"):
			continue
		var until: int = seat.disconnected_until
		if until < 0 and _capital_seats():
			var nid: int = seat.nid
			if g.sim_cap.has_capital(nid) and not g.is_bot(nid):
				_set_bot_control(nid, true)
		elif until >= 0 and now >= until:
			leave(peer)


func _resume(peer: int, token: String) -> bool:
	if token.length() != 64 or ended or (peers.has(peer) and not peers[peer].has("disconnected_until")):
		return false
	var now := Time.get_ticks_msec()
	for former in peers.keys():
		var seat: Dictionary = peers[former]
		if peers.has(peer) and former != peer:
			continue
		if not seat.has("disconnected_until"):
			continue
		var until: int = seat.disconnected_until
		if (until >= 0 and now >= until) or (until < 0 and not _holds_preplay_seats() and (not _capital_seats() or not g.sim_cap.has_capital(int(seat.nid)))):
			continue
		if not _crypto.constant_time_compare(token.to_utf8_buffer(), str(seat.resume).to_utf8_buffer()):
			continue
		seat.erase("disconnected_until")
		if until < 0 and g.is_bot(int(seat.nid)):
			_set_bot_control(int(seat.nid), false)
		seat.resume = _crypto.generate_random_bytes(32).hex_encode()
		seat.erase("ack")
		peers.erase(former)
		peers[peer] = seat
		if former == rec_peer:
			rec_peer = peer
		var group := str(team_groups.get(former, ""))
		team_groups.erase(former)
		pending_party.erase(former)
		if not group.is_empty():
			team_groups[peer] = group
			if party_joined.is_valid():
				party_joined.call(peer, group)
			if former != peer and party_left.is_valid():
				party_left.call(former)
		_send_hello(peer)
		_send_full(peer)
		if teams_ready:
			_send_teams(peer)
		if uses_lobby():
			_send_lobby(peer)
		return true
	return false


func leave(peer: int) -> void:
	_votes.erase(peer)
	peer_caps.erase(peer)
	pending_party.erase(peer)
	pending_unlocked.erase(peer)
	team_groups.erase(peer)
	if party_left.is_valid():
		party_left.call(peer)
	if peers.has(peer):
		if not ended:
			var nid: int = peers[peer].nid
			if g.state == "play" or (team_game and teams_ready):
				left_early[nid] = true
				if _capital_seats():
					if ranked:
						for entry in placements(0):
							if int(entry.nid) == nid:
								peers[peer]["quit_place"] = int(entry.placement)
								break
					_set_bot_control(nid, true)
				else:
					g.nations[nid]["left"] = true
			if ranked:
				departed.append(peers[peer])
		peers.erase(peer)
		if peer == rec_peer:
			_rec_move_camera()


func _clean_name(n: String) -> String:
	var out := ""
	for c in n.strip_edges():
		var code: int = c.unicode_at(0)
		if code >= 32 and code != 127:
			out += c
	out = out.substr(0, 16)
	return out if out != "" else "Player"


## A guest who joins without a numbered identity (no account guest fetched yet: the name is the client's bare
## default "Guest" / "Player" / empty) gets "Guest_" and five letters / digits here, the account service's guest name format
## (server/accounts/accounts/service.py), so the waiting room, name tags and leaderboard can tell guests apart (owner
## request 2026-12-02, "show guest numbers"). The number is the same everywhere for the match (it is the nation's
## name). A numbered guest name already taken in this room gets a fresh number too.
func _guest_number(nm: String) -> String:
	var bare := nm.to_lower() in ["guest", "player", ""]
	var taken := {}
	for p in peers.values():
		taken[str(p.name)] = true
	if not bare and not (_GUEST_RE.search(nm) != null and taken.has(nm)):
		return nm
	if not _guest_rng_seeded:
		_guest_rng.randomize()
		_guest_rng_seeded = true
	for _i in 200:
		var cand := GuestNameC.make(_guest_rng)
		if not taken.has(cand):
			return cand
	return GuestNameC.make(_guest_rng)


func _client_nations(my: int) -> Array:
	var out := []
	for k in range(1, g.nations.size()):
		var sid: int = NetRepC.swap_id(k, my)
		var n: Dictionary = g.nations[sid]
		out.append([str(n.name), "#" + Color(n.color).to_html(false), bool(n.get("ai", false)), bool(n.get("bot", false)), bool(n.get("human", false)), bool(n.get("prot", false)), bool(n.alive), g.flag_of(sid), g.skin_id_of(sid)])
	return out


func _send_hello(peer: int) -> void:
	var my: int = peers[peer].nid
	send.call(peer, _pack(S_HELLO, {"map_tab": g.map_tab, "map_i": g.map_i, "nations": _client_nations(my), "my": my, "resume": peers[peer].resume, "capital_resume": not OS.has_environment("NO_CAPITALS"), "diff": g.diff_i, "team_game": team_game, "team_expected": team_expected, "awards": awards_stars, "ranked": ranked, "p2p": p2p}))


func _send_full(peer: int) -> void:
	var my: int = peers[peer].nid
	send.call(peer, _pack_raw(S_SNAPSHOT, NetRepC.encode_snapshot(g, my)))
	if g.nations[my].has("con"):  # a resumed owner: the console toggles still on for this nation, so the HUD mirrors them
		send.call(peer, _pack(S_EVENT, {"type": "console", "text": "", "kind": "info", "flags": _console_flags(my)}))
	if not g.fallout_list.is_empty():
		send.call(peer, _pack_raw(S_FALLOUT, NetRepC.snapshot_fallout(g)))  # (a fresh viewer's glow starts at the next delta)
	send.call(peer, _pack_raw(S_NATIONS, NetRepC.encode_nations(g, my)))
	for k in ["held", "waiting", "ack_t"]:
		peers[peer].erase(k)  # a fresh picture: flow control starts over
	peers[peer]["lists_empty"] = {}  # the full lists below are the viewer's new baseline (_send_lists_changed)
	peers[peer]["sent"] = {}  # every ship route travels again with this full picture (net/rep.gd encode_lists)
	send.call(peer, _pack_raw(S_LISTS, NetRepC.encode_lists(g, my, [], peers[peer].sent)))
	send.call(peer, _pack(S_STATE, _state_dict(my)))


func _state_dict(my: int) -> Dictionary:
	var sh := {}
	for id in g.shield_until:
		sh[NetRepC.swap_id(int(id), my)] = int(g.shield_until[id])
	# diplomacy, in this viewer's id space: alliance keys are min*4096+max, request keys from*1024+to
	var al := {}
	for k in g.allies:
		var a := swap_pair(int(k) / 4096, int(k) % 4096, my)
		al[a] = int(g.allies[k])
	# renewal asks (game/state.gd ally_ext): bit 1 the lower id asked, bit 2 the higher, so a pair whose order flips
	# in this viewer's id space swaps its bits
	var ex := {}
	for k in g.ally_ext:
		var bits := int(g.ally_ext[k])
		if bits == 0:
			continue
		var lo := int(k) / 4096
		var hi := int(k) % 4096
		if NetRepC.swap_id(lo, my) > NetRepC.swap_id(hi, my):
			bits = ((bits & 1) << 1) | ((bits & 2) >> 1)
		ex[swap_pair(lo, hi, my)] = bits
	var rq := {}
	for k in g.ally_requests:
		rq[NetRepC.swap_id(int(k) / 1024, my) * 1024 + NetRepC.swap_id(int(k) % 1024, my)] = int(g.ally_requests[k])
	var tr := {}
	for id in g.traitor:
		tr[NetRepC.swap_id(int(id), my)] = int(g.traitor[id])
	var capitals := {}
	if g.sim_cap != null and g.sim_cap.on:
		for id in g.sim_cap.caps:
			var cap: Dictionary = g.sim_cap.caps[id]
			capitals[NetRepC.swap_id(int(id), my)] = {"tile": int(cap.tile), "shield": bool(cap.shield)}
	return {"mirvs": g.mirvs_of(my), "capital_fell": g.capital_knockouts.has(my), "capitals": capitals, "tick": g.sim_atk.tick, "elapsed": g.elapsed, "state": g.state, "deploy_t": g.deploy_t, "peace": g.peace, "shields": sh, "land_total": g.land_total, "fallout": g.fallout_count, "allies": al, "ext": ex, "reqs": rq, "traitor": tr}


static func swap_pair(a: int, b: int, my: int) -> int:
	var x: int = NetRepC.swap_id(a, my)
	var y: int = NetRepC.swap_id(b, my)
	return mini(x, y) * 4096 + maxi(x, y)


static func _pack(t: int, d) -> PackedByteArray:
	var b := PackedByteArray([t])
	b.append_array(var_to_bytes(d))
	return b


static func _pack_raw(t: int, payload: PackedByteArray) -> PackedByteArray:
	var b := PackedByteArray([t])
	b.append_array(payload)
	return b


## Called once per completed sim tick (main.gd). Sends each peer this tick's changes.
func on_tick() -> void:
	_ntick += 1
	var tiles: PackedInt32Array = g.net_dirty
	g.net_dirty = PackedInt32Array()
	var ftiles: PackedInt32Array = g.net_fdirty
	g.net_fdirty = PackedInt32Array()
	if peers.is_empty():
		return
	var fpkt := PackedByteArray()
	if ftiles.size() > 0:
		fpkt = _pack_raw(S_FALLOUT, NetRepC.encode_fallout(g, ftiles))
	for p in peers.values():
		var pn: int = p.nid
		peak_land[pn] = maxi(int(peak_land.get(pn, 0)), int(g.nations[pn].land))
		if not died_tick.has(pn) and (not g.nations[pn].alive or (g.state == "play" and int(g.nations[pn].land) <= 0)):
			died_tick[pn] = g.ticks_done
	var sv_changed: bool = g._sv != _sv_sent
	_sv_sent = g._sv
	var tpkt := PackedByteArray()
	var tb := NetRepC.encode_struct_timers(g, _stimers)
	if not tb.is_empty():
		tpkt = _pack_raw(S_STIMERS, tb)
	for peer in peers:
		if peers[peer].has("disconnected_until"):
			continue
		if peer_open.is_valid() and not peer_open.call(peer):
			skipped_closed += 1  # the socket is closing: transport_lost follows, a resume starts from a fresh snapshot
			continue
		var my: int = peers[peer].nid
		var p: Dictionary = peers[peer]
		if _behind(p):
			_hold(p, tiles, ftiles)
			held_ticks += 1
			continue
		var catch_up: bool = p.has("held")
		var ptiles := tiles
		var pfpkt := fpkt
		var ptpkt := tpkt
		if catch_up:
			_hold(p, tiles, ftiles)
			var held: Dictionary = p.held
			p.erase("held")
			ptiles = PackedInt32Array(held.tiles.keys())
			pfpkt = PackedByteArray()
			if not held.fallout.is_empty():
				pfpkt = _pack_raw(S_FALLOUT, NetRepC.encode_fallout(g, PackedInt32Array(held.fallout.keys())))
			var tbb := NetRepC.encode_struct_timers(g, {})
			ptpkt = PackedByteArray() if tbb.is_empty() else _pack_raw(S_STIMERS, tbb)
			p["lists_empty"] = {}
		if not pfpkt.is_empty():
			send.call(peer, pfpkt)
		if ptiles.size() > 0:
			send.call(peer, _pack_raw(S_DELTA, NetRepC.encode_tiles(g, ptiles, my)))
		if g.state != "pick":
			send.call(peer, _pack_raw(S_MINE, NetRepC.encode_mine(g, my, int(peers[peer].get("ack", -1)))))
		if catch_up or _ntick % 3 == 0:
			send.call(peer, _pack_raw(S_NATIONS, NetRepC.encode_nations(g, my)))
		var names := ["boats", "traders", "warships", "missiles", "planes", "munitions", "wshells", "samshots"]
		if catch_up or _ntick % 5 == 0:
			names.append("attacks")  # 400+ light entries (~14 KB): twice a second is enough for the attack rows
		if catch_up or sv_changed:
			names.append("structs")
			names.append("ruinlist")
		_send_lists_changed(peer, my, names)
		if peer_caps.has(peer) and peer_caps[peer].has("trainpos"):
			_send_trainpos(peer, my)
		if peer_caps.has(peer) and peer_caps[peer].has("rails") and (catch_up or _ntick % 10 == 0):
			_send_rails(peer, catch_up)
		if not ptpkt.is_empty():
			send.call(peer, ptpkt)  # (after the lists: a structure built this tick is in the viewer's list first)
		if catch_up or _ntick % 5 == 0:
			send.call(peer, _pack(S_STATE, _state_dict(my)))
		var mark := PackedByteArray([S_TICK, 0, 0, 0, 0])
		mark.encode_u32(1, _ntick)
		if _ntick % 10 == 0 and g.state == "play":
			mark.resize(9)  # (an older viewer reads only the first u32)
			mark.encode_u32(5, NetRepC.sample_hash(g.owner_map, _ntick, my))
		if int(p.get("ack_t", -1)) >= 0:
			var waiting: Array = p.get("waiting", [])
			waiting.append([_ntick, Time.get_ticks_msec()])
			p["waiting"] = waiting
		send.call(peer, mark)


## True while a viewer has too many ticks (or too old a tick) not yet answered.
func _behind(p: Dictionary) -> bool:
	var waiting: Array = p.get("waiting", [])
	if waiting.is_empty():
		return false
	return waiting.size() >= LAG_TICKS or Time.get_ticks_msec() - int(waiting[0][1]) > LAG_MS


func _hold(p: Dictionary, tiles: PackedInt32Array, ftiles: PackedInt32Array) -> void:
	if not p.has("held"):
		p["held"] = {"tiles": {}, "fallout": {}}
	for t in tiles:
		p.held.tiles[t] = true
	for t in ftiles:
		p.held.fallout[t] = true


## S_LISTS {"trainpos": [{o, p}]} for a viewer that asked for it (peer_caps): o the owner (receiver's id space), p the
## engine then each car back to the tail, as flat map-tile x, y pairs (PackedFloat32Array), placed on the rails as
## client/map/unit_layer.gd draws them (TRAIN_CARRIAGES 5 cars and a tail engine, TRAIN_SPACING 2 full-size tiles).
## Sent each tick while there are trains, and once more when the last one is gone.
func _send_trainpos(peer: int, my: int) -> void:
	var none: bool = g.trains.is_empty()
	if none and bool(peers[peer].get("trainpos_empty", false)):
		return
	peers[peer]["trainpos_empty"] = none
	var out := []
	var k: float = maxf(0.01, float(g.sim_rules.k_lin))
	for tr in g.trains:
		if not g._has_rail_link_view(tr.src, tr.dst):
			continue
		var f: float = clampf(float(tr.t) / maxf(0.01, float(tr.dur)), 0.0, 1.0)
		var rp: Array = g._rail_pos(tr.src, tr.dst, f)
		var tot: float = maxf(4.0, float(rp[2]))
		var p := PackedFloat32Array([rp[0].x, rp[0].y])
		for j in range(1, 7):  # 5 carriages and the tail engine
			var rj: Array = g._rail_pos(tr.src, tr.dst, clampf(f - float(j) * 2.0 / k / tot, 0.0, 1.0))
			p.append(rj[0].x)
			p.append(rj[0].y)
		out.append({"o": NetRepC.swap_id(int(tr.o), my), "p": p})
	send.call(peer, _pack_raw(S_LISTS, var_to_bytes({"trainpos": out}).compress(FileAccess.COMPRESSION_DEFLATE)))


## S_LISTS {"rails": [PackedInt32Array]} for a viewer that asked for it: every railroad between two finished stations
## (city, port, factory) as its curve's corner tiles (y * W + x, tile centres, in order), as game/planes_fx.gd lists
## them for client/map/road_layer.gd. Checked every 10 ticks, sent when the set changed (and on a catch-up).
func _send_rails(peer: int, force: bool) -> void:
	if _rails_sig < 0 or int(peers[peer].get("rails_at", -1)) != _ntick:
		_rails_now()
	peers[peer]["rails_at"] = _ntick
	if not force and int(peers[peer].get("rails_sig", -2)) == _rails_sig:
		return
	peers[peer]["rails_sig"] = _rails_sig
	send.call(peer, _rails_pkt)


func _rails_now() -> void:
	if _rails_sig >= 0 and int(get_meta("rails_tick", -1)) == _ntick:
		return
	set_meta("rails_tick", _ntick)
	var seen := {}
	var out := []
	var sig := 0
	for st in g.structs:
		if not (st.k in g.RAIL_KINDS) or st.get("bt", 0.0) > 0.0:
			continue
		for c in g._rail_neighbors_view(st):
			var lo := mini(st.tile, c.tile)
			var hi := maxi(st.tile, c.tile)
			var rk := (lo << 22) | hi
			if seen.has(rk):
				continue
			seen[rk] = true
			var rc: Array = g._rail_curve_view(lo, hi)
			if rc.is_empty():
				continue
			var pts := PackedInt32Array()
			for v: Vector2 in rc[0]:
				pts.append(int(v.y) * g.W + int(v.x))
			out.append(pts)
			sig = (sig * 31 + rk + pts.size()) % 2147483647
	_rails_sig = sig
	_rails_pkt = _pack_raw(S_LISTS, var_to_bytes({"rails": out}).compress(FileAccess.COMPRESSION_DEFLATE))


## The per-tick entity lists. A list that is empty now, and was empty in the last packet this peer got for it, has
## nothing new to say (the viewer replaces a list with each packet), so a tick where every named list is like that
## sends nothing. `lists_empty` is reset by _send_full, so a fresh snapshot always starts from "send".
func _send_lists_changed(peer: int, my: int, names: Array) -> void:
	var was: Dictionary = peers[peer].get("lists_empty", {})
	var quiet := true
	for nm in names:
		if not (bool(was.get(nm, false)) and NetRepC.list_of(g, nm).is_empty()):
			quiet = false
			break
	if quiet:
		return
	send.call(peer, _pack_raw(S_LISTS, NetRepC.encode_lists(g, my, names, peers[peer].get("sent", {}))))
	for nm in names:
		was[nm] = NetRepC.list_of(g, nm).is_empty()
	peers[peer]["lists_empty"] = was


## ---- replay recording (net/replay_rec.gd): the packets sent to `rec_peer` are the recording ----
static func owner_key(account, pname: String) -> String:
	if int(account) > 0:
		return "a:%d" % int(account)
	var out := ""
	for c in pname:
		if (c >= "A" and c <= "Z") or (c >= "a" and c <= "z") or (c >= "0" and c <= "9") or c == "_" or c == "-":
			out += c
	return "g:" + out.substr(0, 36) if not out.is_empty() else ""


func _rec_join(peer: int, pname: String, account) -> void:
	if replay_dir.is_empty() or ended:
		return
	var key := owner_key(account, pname)
	if not key.is_empty():
		rec_owners[key] = true
	if rec == null:
		var name := "rec%d_%d.part" % [Time.get_ticks_usec(), randi() % 100000]
		var r = RecC.new()
		if not r.open(replay_dir.path_join(name)):
			push_warning("replay: cannot write into " + replay_dir)
			return
		rec = r
	if rec_peer < 0 and rec.active():
		rec_peer = peer


## The recorded viewer left: another person's view carries on (their hello and picture go into the file only).
func _rec_move_camera() -> void:
	rec_peer = -1
	if rec == null or not rec.active() or ended:
		return
	for p in peers:
		if peers[p].has("disconnected_until") or peers[p].has("held"):
			continue
		rec_peer = p
		rec_silent = true
		_send_hello(p)
		_send_full(p)
		if teams_ready:
			_send_teams(p)
		rec_silent = false
		return


func _rec_finish() -> void:
	if rec == null:
		return
	var info: Dictionary = rec.finish()
	info["owners"] = rec_owners.keys()
	rec = null
	rec_peer = -1
	if int(info.packets) < 20 or rec_owners.is_empty():
		DirAccess.remove_absolute(str(info.path))
		return
	if on_replay.is_valid():
		on_replay.call(info)
	else:
		DirAccess.remove_absolute(str(info.path))


## Win check for a hosted match (replaces the solo "you win / you lose" in main.gd).
var result_winner := 0
var result_capital_win := false


func check_end() -> void:
	if ended or g.ticks_done % 10 != 0:
		return
	var winner := 0
	var winner_team := 0
	var capital_win := false
	if team_game:
		# the team's land together reaches WIN_SHARE (80%) of the contestable land (upstream Sim._check_victory); players only
		if teams_ready:
			var sums := team_land()
			for t in range(1, sums.size()):
				if float(sums[t]) >= g.win_threshold_tiles():
					winner_team = t
			if winner_team == 0 and g.state == "play" and not _capital_seats():
				# only one team still has a living human: it wins
				var live := {}
				for p in peers.values():
					if g.nations[p.nid].alive and int(g.nations[p.nid].land) > 0 and not g.nations[p.nid].get("left", false):
						live[int(g.nations[p.nid].get("team", 0))] = true
				if host_is_player and g.nations[g.PLAYER].alive and int(g.nations[g.PLAYER].land) > 0:
					live[int(g.nations[g.PLAYER].get("team", 0))] = true
				if team_config == TeamsC.HVN:
					# Humans Vs Nations: the Nations team lives while one of its nations does (all people out: it wins)
					for id in _nation_ids():
						if g.nations[id].alive and int(g.nations[id].land) > 0:
							live[2] = true
							break
				if live.size() == 1 and g.ticks_done > 100:
					winner_team = int(live.keys()[0])
			if winner_team == 0 and g.sim_cap != null and g.sim_cap.winner > 0:
				winner_team = int(g.nations[g.sim_cap.winner].get("team", 0))
				capital_win = winner_team != 0
			if winner_team != 0:
				var bt := -1
				for id in range(1, g.nations.size()):
					if int(g.nations[id].get("team", 0)) == winner_team and g.nations[id].alive and int(g.nations[id].land) > bt:
						bt = int(g.nations[id].land)
						winner = id
	else:
		for id in range(1, g.nations.size()):
			if g.dominates(id) or (g.sim_cap != null and g.sim_cap.winner == id):
				winner = id
				capital_win = not g.dominates(id)
				break
	var humans_alive := 0
	if host_is_player and g.nations[g.PLAYER].alive and int(g.nations[g.PLAYER].land) > 0:
		humans_alive += 1
	for p in peers.values():
		if g.nations[p.nid].alive and int(g.nations[p.nid].land) > 0:
			humans_alive += 1
	if winner == 0 and (humans_alive > 0 or g.state != "play" or (peers.is_empty() and not host_is_player)):
		return
	ended = true
	g.state = "over"
	g.winner_team = winner_team
	result_winner = winner
	result_capital_win = capital_win
	if on_end.is_valid():
		on_end.call(placements(winner))
	if host_is_player:
		g._game_over(winner == int(g.PLAYER) or (winner_team != 0 and int(g.nations[g.PLAYER].get("team", 0)) == winner_team))
	for peer in peers:
		var my: int = peers[peer].nid
		var ranks := []
		for id in range(1, g.nations.size()):
			ranks.append([NetRepC.swap_id(id, my), int(g.nations[id].land), bool(g.nations[id].alive)])
		send.call(peer, _pack(S_END, {"winner": NetRepC.swap_id(winner, my) if winner > 0 else 0, "ranks": ranks, "winner_team": winner_team, "me_team": int(g.nations[my].get("team", 0)), "capital_win": capital_win, "capital_fell": g.capital_knockouts.has(my)}))
	_rec_finish()


## One packet from `peer`.
func on_message(peer: int, pkt: PackedByteArray) -> void:
	if pkt.size() < 1 or pkt.size() > 4096:
		return
	var t: int = pkt[0]
	var d = bytes_to_var(pkt.slice(1))  # no objects (allow_objects defaults to false in bytes_to_var)
	if t == C_JOIN:
		if d is Dictionary and (not peers.has(peer) or peers[peer].has("disconnected_until")):
			var resume := str(d.get("resume", ""))
			if not resume.is_empty():
				if not _resume(peer, resume):
					reject(peer, "resume_expired")
				return
			if peers.has(peer):
				return
			var cb := BuildInfoC.clean(d.get("build", ""))
			print("MPSERVER join peer=%d name=%s build=%s%s" % [peer, _clean_name(str(d.get("name", ""))), cb if cb != "" else "unknown",
				"" if cb == build_id else " (server %s)" % build_id])
			pending_unlocked[peer] = clean_unlocked(d.get("unlocked", null))
			if d.get("caps") is Array:
				var cp := {}
				for c in d.caps:
					if CAPS.has(str(c)): cp[str(c)] = true
				if not cp.is_empty(): peer_caps[peer] = cp
			var pk := str(d.get("party", ""))
			if pk != "" and party_valid.is_valid() and party_valid.call(pk):
				pending_party[peer] = pk
			if join_gate.is_valid():
				join_gate.call(peer, d)
			else:
				join(peer, str(d.get("name", "")), 0, str(d.get("flag", "")), str(d.get("skin", "")))
		return
	if t == C_LEAVE:
		if peers.has(peer) and not peers[peer].has("disconnected_until"):
			leave(peer)
		return
	if t == C_RESYNC:
		if peers.has(peer) and not peers[peer].has("disconnected_until") and not ended:
			var nowms := Time.get_ticks_msec()
			if nowms - int(peers[peer].get("resync_ms", -RESYNC_GAP_MS)) >= RESYNC_GAP_MS:
				peers[peer]["resync_ms"] = nowms
				desync_reports += 1
				_send_full(peer)
		return
	if t == C_QCHAT:
		if peers.has(peer) and not peers[peer].has("disconnected_until") and d is Dictionary:
			qchat_from(int(peers[peer].nid), d.get("id", -1), int(d.get("tile", -1)) if d.get("tile", -1) is int else -1)
		return
	if t == C_VOTE:
		if lobby and peers.has(peer) and d is Dictionary:
			if bool(d.get("vote", false)):
				_votes[peer] = true
			else:
				_votes.erase(peer)
			_check_votes()
			_send_lobby_all()
		return
	if t == C_ACK:
		if peers.has(peer) and d is Dictionary and d.get("t") is int:
			var pl: Dictionary = peers[peer]
			pl["ack_t"] = maxi(int(pl.get("ack_t", -1)), int(d.t))
			var waiting: Array = pl.get("waiting", [])
			while not waiting.is_empty() and int(waiting[0][0]) <= int(pl.ack_t):
				waiting.pop_front()
		return
	if t != C_INTENT or not peers.has(peer) or peers[peer].has("disconnected_until") or not (d is Dictionary):
		return
	# the viewer's order number: whatever happens to the order below (applied, refused, rate limited), the next S_MINE
	# already shows it, so the viewer drops its prediction of it there (MPClient._reconcile)
	if d.get("seq") is int:
		peers[peer]["ack"] = maxi(int(peers[peer].get("ack", -1)), int(d.seq))
	if pkt.size() > (1024 if str(d.get("type", "")) == "console" else MAX_INTENT_BYTES):
		return
	var p: Dictionary = peers[peer]
	var now := Time.get_ticks_msec()
	p.tokens = minf(BURST, float(p.tokens) + float(now - int(p.t)) / 1000.0 * RATE)
	p.t = now
	if float(p.tokens) < 1.0:
		return  # rate limited: dropped
	p.tokens = float(p.tokens) - 1.0
	if str(d.get("type", "")) == "console":
		_admin_console(peer, p, d)
		return
	apply_intent(int(p.nid), d)


## The owner's console online: a signed token (net/admin_console.gd) for this very account, then the match commands
## (game/shop.gd console_sim: gold, troops, god, inf_gold, no_cd, mirv, peace, claim, spawn, nuke, nation) on the
## sender's nation, aimed at the tile the sender points at. Nothing here evaluates expressions. The owner gets the
## result line back as an S_EVENT {type: console, text, kind, flags} (an older client shows it as a note); anyone else
## gets nothing.
func _admin_console(peer: int, p: Dictionary, d: Dictionary) -> void:
	var nid := int(p.nid)
	if ended or int(p.get("account", 0)) <= 0 or nid <= 0 or nid >= g.nations.size():
		return
	var who := AdminConsoleC.check(str(d.get("payload", "")), str(d.get("sig", "")))
	if who == "" or who != str(p.name).to_lower():
		return
	var cmd := str(d.get("cmd", "")).strip_edges().substr(0, 120)
	var words := cmd.split(" ", false)
	if words.is_empty():
		return
	var text := ""
	if g.state != "play" and g.state != "pick":
		text = "The console works once the match has started."
	else:
		var tile := int(d.get("tile", -1)) if d.get("tile") is int else -1
		if tile < -1 or tile >= g.W * g.H:
			tile = -1
		for i in words.size():  # a "#id" target comes in the viewer's id space
			if words[i].begins_with("#") and words[i].substr(1).is_valid_int():
				words[i] = "#%d" % NetRepC.swap_id(int(words[i].substr(1)), nid)
		text = g.console_run(nid, words, tile, true)
		if text == "":
			text = "%s doesn't work in an online match. Type help." % words[0]
	print("MPSERVER console %s nation=%d: %s" % [who, nid, cmd.c_escape()])
	send.call(peer, _pack(S_EVENT, {"type": "console", "text": text.substr(0, 200), "kind": "info", "flags": _console_flags(nid)}))


func _console_flags(nid: int) -> Dictionary:
	return {"god": g.con_on(nid, "god"), "inf_gold": g.con_on(nid, "inf_gold"), "no_cd": g.con_on(nid, "no_cd"),
		"mirv": bool(g.mirv_enabled)}


## Validates and applies one intent from the person who owns nation `nid`. Returns true when it was applied.
func apply_intent(nid: int, d: Dictionary) -> bool:
	if ended or nid <= 0 or nid >= g.nations.size() or not g.nations[nid].alive:
		return false
	var ty := str(d.get("type", ""))
	if not ALLOWED.has(ty):
		return false
	if team_game and not teams_ready:
		return false  # nothing is allowed until the teams are made
	var it := {"type": ty}
	for k in ["tile", "target", "uid", "amount", "attack_id"]:
		if d.has(k):
			if not (d[k] is int):
				return false
			it[k] = int(d[k])
	for k in ["ratio", "troops"]:
		if d.has(k):
			if not (d[k] is float or d[k] is int):
				return false
			var f := float(d[k])
			if is_nan(f) or is_inf(f):
				return false
			it[k] = clampf(f, 0.0, 1e12 if k == "troops" else 1.0)
	if d.has("kind"):
		if not (d.kind is String) or not RWGameState.BUILD_ID.has(String(d.kind)):
			return false
		it["kind"] = String(d.kind)
	if d.has("accept"):
		it["accept"] = bool(d.accept)
	if d.has("icbm"):
		it["icbm"] = bool(d.icbm)
	if it.has("tile") and (int(it.tile) < -1 or int(it.tile) >= g.W * g.H):
		return false
	if it.has("target") and (int(it.target) < 0 or int(it.target) >= g.nations.size()):
		return false
	if it.has("target"):
		it["target"] = NetRepC.swap_id(int(it.target), nid)  # the viewer's id space to the host's
	if it.has("amount"):
		it["amount"] = clampi(int(it.amount), 1, MAX_AMOUNT)
	# phases: spawning only in the spawn phase; everything else only in play
	if ty == "spawn":
		if g.state != "pick" or lobby:
			return false
	elif g.state != "play":
		return false
	if ty in ["build", "nuke"] and g.teammate_building_in_blast(
			nid, int(RWGameState.BUILD_ID.get(it.get("kind", ""), -1)), int(it.get("tile", -1))):
		return false
	if ty == "retreat":
		var ok := false
		for at in g.attacks:
			if int(at.get("aid", -2)) == int(it.get("attack_id", -1)) and int(at.a) == nid:
				ok = true
		if not ok:
			return false
	NetIntentsC.apply(g, nid, it)
	return true


## Final order of the people in this match: survivors by land (the winner first), then the eliminated, latest out first.
## [{nid, name, account, placement, tile_share, survival_secs, left_early}]
func placements(winner: int) -> Array:
	var list := []
	var total := maxf(1.0, float(g.land_total))
	for peer in peers:
		var p: Dictionary = peers[peer]
		_add_placement(list, int(p.nid), str(p.name), p.get("account", 0), total)
	for e in departed:
		_add_placement(list, int(e.nid), str(e.name), e.get("account", 0), total)
		list.back()["quit_place"] = int(e.get("quit_place", 1))
	if team_game:
		list = _team_placements(list, winner)
		_cap_quitter_places(list)
		return list
	list.sort_custom(func(a, b) -> bool:
		if (a.nid == winner) != (b.nid == winner): return a.nid == winner
		if a.alive != b.alive: return a.alive
		if a.alive: return a.land > b.land
		return a.died > b.died)
	for i in list.size():
		list[i].placement = i + 1
	_cap_quitter_places(list)
	return list


func _cap_quitter_places(list: Array) -> void:
	for entry in list:
		entry.placement = maxi(int(entry.placement), int(entry.get("quit_place", 1)))


## Team games: every member shares the team's place. The winning team is first; the others by their land together
## while any member lives, else by when their last member fell (later is better).
func _team_placements(list: Array, winner: int) -> Array:
	var tl := {}
	for e in list:
		var t: int = int(g.nations[e.nid].get("team", 0))
		e["team"] = t
		if not tl.has(t):
			tl[t] = {"team": t, "land": 0, "alive": false, "died": 0}
		var rec: Dictionary = tl[t]
		rec.land += int(e.land)
		rec.alive = rec.alive or e.alive
		rec.died = maxi(int(rec.died), int(e.died))
	var order: Array = tl.values()
	var wt: int = int(g.winner_team)
	order.sort_custom(func(a, b) -> bool:
		if (a.team == wt) != (b.team == wt): return a.team == wt
		if a.alive != b.alive: return a.alive
		if a.alive: return a.land > b.land
		return a.died > b.died)
	var place := {}
	for i in order.size():
		place[order[i].team] = i + 1
	for e in list:
		e.placement = int(place[e.team])
		e["team_size"] = 0
	var sizes := {}
	for e in list:
		sizes[e.team] = int(sizes.get(e.team, 0)) + 1
	for e in list:
		e.team_size = int(sizes[e.team])
	list.sort_custom(func(a, b) -> bool: return a.placement < b.placement)
	return list


var departed: Array = []  # people who left (kept for the result)


func _add_placement(list: Array, nid: int, pname: String, account, total: float) -> void:
	var n: Dictionary = g.nations[nid]
	list.append({"nid": nid, "name": pname, "account": account, "alive": bool(n.alive) and int(n.land) > 0, "land": int(n.land),
		"died": int(died_tick.get(nid, g.ticks_done)), "tile_share": float(n.land) / total,
		"survival_secs": int(float(died_tick.get(nid, g.ticks_done)) / 10.0), "left_early": left_early.has(nid), "placement": 0})


# ---- team games ----

## Called every frame by the node: waits for the roster, then makes the teams anyway after TEAM_WAIT_SECS.
func frame(dt: float) -> void:
	expire_disconnected(Time.get_ticks_msec())
	if not ended and not host_is_player and not lobby and g.state in ["pick", "play"] \
			and peers.values().all(func(seat: Dictionary) -> bool: return seat.has("disconnected_until")):
		_empty_t += dt
		if _empty_t >= (BOTS_ONLY_SECS if peers.is_empty() else ABANDON_SECS):
			abandoned = true
			ended = true
			g.state = "over"
			g.winner_team = 0
			result_winner = 0
			result_capital_win = false
			return
	else:
		_empty_t = 0.0
	if lobby and not ended:
		_lobby_frame(dt)
		return
	if team_game and not teams_ready and not ended:
		_team_wait += dt
		if _team_wait >= TEAM_WAIT_SECS and peers.size() + (1 if host_is_player else 0) >= 2:
			make_teams()


## The room's team list, drawn when it becomes a team game (upstream LobbyDirectory: LobbyRules.team_config, then
## team_slots); team_force when the card already showed one. A ranked room never draws Humans Vs Nations.
func pick_team_config() -> void:
	var cfg := team_force
	team_force = ""
	if cfg == "" and team_fixed != "":
		cfg = team_fixed
	if cfg == "" or (ranked and cfg == TeamsC.HVN):
		var rng := RandomNumberGenerator.new()
		rng.randomize()
		cfg = TeamsC.team_config(g.UpstreamMaps.id_at(int(g.map_i)), rng.randf(), rng.randf(), ranked)
	team_config = cfg
	if team_players > 0:
		var ts: Array = TeamsC.team_slots(team_players, cfg)
		team_expected = int(ts[0])
		team_config = str(ts[1])


## The nations on the Nations team of Humans Vs Nations: the map's nations (not people, not tribes, not open places).
func _nation_ids() -> Array:
	var out := []
	for id in range(1, g.nations.size()):
		var n: Dictionary = g.nations[id]
		if n.get("prot", false) and not n.get("human", false) and not n.get("tribe", false):
			out.append(id)
	return out


## Teams are made once, from whoever is in, by the room's team list (upstream Sim.assign_teams): Duos / Trios /
## Quads fill one by one, a number of teams evenly, a party kept together; Humans Vs Nations puts every person on
## Humans and the map's nations on Nations. Each member gets the team's colour in a shade of their own.
func make_teams() -> void:
	if teams_ready or not team_game:
		return
	if team_config == "":
		pick_team_config()
	var rng := RandomNumberGenerator.new()
	rng.randomize()
	var players := []
	if host_is_player:
		players.append({"id": int(g.PLAYER), "group": ""})
	for peer in peers:
		players.append({"id": int(peers[peer].nid), "group": str(team_groups.get(peer, ""))})
	var out := {}
	var nats: Array = []
	if team_config == TeamsC.HVN:
		g.team_names = TeamsC.resolve(team_config, 0)
		for p in players:
			out[p.id] = 1
		nats = _nation_ids()
		for id in nats:
			out[id] = 2
			players.append({"id": id})
	else:
		g.team_names = TeamsC.resolve(team_config, players.size())
		out = TeamsC.assign(players, g.team_names.size(), TeamsC.packs(team_config), rng)
	var counts := {}
	for p in players:
		var t: int = out[p.id]
		var idx: int = int(counts.get(t, 0))
		counts[t] = idx + 1
		g.nations[p.id]["team"] = t
		g.nations[p.id].color = TeamsC.color(str(g.team_names[t - 1]), t, idx)
	teams_ready = true
	g._rebuild_kind_cache()
	for peer in peers:
		_send_teams(peer)
		var my: int = peers[peer].nid
		var info := []
		for q in peers:
			var nq: Dictionary = g.nations[peers[q].nid]
			info.append([NetRepC.swap_id(int(peers[q].nid), my), str(nq.name), "#" + Color(nq.color).to_html(false), bool(nq.alive), true, g.flag_of(int(peers[q].nid)), g.skin_id_of(int(peers[q].nid))])
		for id in nats:
			var nn: Dictionary = g.nations[id]
			info.append([NetRepC.swap_id(int(id), my), str(nn.name), "#" + Color(nn.color).to_html(false), bool(nn.alive), false])
		for e in info:
			send.call(peer, _pack(S_NATION_INFO, [e]))


func _send_teams(peer: int) -> void:
	var my: int = peers[peer].nid
	var teams := {}
	for id in range(1, g.nations.size()):
		var t: int = int(g.nations[id].get("team", 0))
		if t != 0:
			teams[NetRepC.swap_id(id, my)] = t
	send.call(peer, _pack(S_TEAMS, {"names": g.team_names, "config": TeamsC.wire(team_config), "me_team": int(g.nations[my].get("team", 0)), "teams": teams}))


## Land per team (alive members): index 1..n.
func team_land() -> Array:
	var sums := []
	sums.resize(g.team_names.size() + 1)
	sums.fill(0)
	for id in range(1, g.nations.size()):
		var t: int = int(g.nations[id].get("team", 0))
		if t != 0 and g.nations[id].alive:
			sums[t] += int(g.nations[id].land)
	return sums


# ---------------- waiting room ----------------

# A team game needs two people even where one may start a match (vote_min 1): with fewer the countdown ran out and
# went back to 1 s forever (owner report 2026-12-03).
func _min_players() -> int:
	return maxi(vote_min, 2) if team_game else vote_min


## People needed before a vote can start the match (upstream MatchServer.vote_min_players): VOTE_MIN, or 1 once one person
## has waited alone VOTE_SOLO_AFTER_SECS (not in a team game).
func vote_min_now() -> int:
	if team_game or vote_min <= 1:
		return _min_players()
	return 1 if (_alone_t >= VOTE_SOLO_AFTER_SECS and int(_vote_counts()[2]) <= 1) else vote_min


## Upstream MatchServer.fill_schedule: when each of `n` bot players shows up, seconds from the start of the reveal, ascending,
## within `window`: more of them the closer the start, some in twos and threes a moment apart. `rand` gives 0..1.
static func fill_schedule(n: int, window: float, rand: Callable) -> Array:
	var t := []
	for _i in n:
		t.append(window * pow(float(rand.call()), 1.0 / FILL_RAMP))
	t.sort()
	for i in range(1, n):
		if float(rand.call()) < FILL_PARTY_CHANCE:
			t[i] = minf(window, float(t[i - 1]) + FILL_PARTY_GAP_S[0] + float(rand.call()) * (FILL_PARTY_GAP_S[1] - FILL_PARTY_GAP_S[0]))
	t.sort()
	return t


## The bot players that will fill the places and when each shows up (names of the match's own bot nations; not the sim's rng).
func _prepare_fill(humans: int) -> void:
	_fill = {"names": [], "at": [], "shown": 0}
	_fill_t = 0.0
	if team_game:
		return
	var pool := []
	for id in range(1, g.nations.size()):
		var n = g.nations[id]
		if n is Dictionary and n.get("bot", false) and n.get("alive", false):
			pool.append(str(n.name))
	if not _guest_rng_seeded:
		_guest_rng.randomize()
		_guest_rng_seeded = true
	for i in range(pool.size() - 1, 0, -1):  # (a shuffle: any bots, not the first ones)
		var j := _guest_rng.randi_range(0, i)
		var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp
	var want := maxi(0, mini(max_humans - humans, pool.size()))
	var names := pool.slice(0, want)
	var window := maxf(0.0, minf(FILL_REVEAL_SECS, lobby_left) - 0.6)
	_fill = {"names": names, "at": fill_schedule(names.size(), window, func() -> float: return _guest_rng.randf()), "shown": 0}


## How many bot players the list shows now (never more than the places people have left).
func _fill_shown(humans: int) -> int:
	return mini(int(_fill.get("shown", 0)), maxi(0, max_humans - humans)) if not _fill.is_empty() else 0


func _vote_counts() -> Array:
	var players := 0
	var votes := 0
	for peer in peers:
		if peers[peer].has("disconnected_until"):
			continue
		players += 1
		if _votes.has(peer):
			votes += 1
	var need := maxi(1, ceili(float(players) * VOTE_SHARE - 0.000001))
	return [votes, need, players]


func _check_votes() -> void:
	if _vote_locked or not lobby:
		return
	var c := _vote_counts()
	if int(c[2]) >= vote_min_now() and int(c[0]) >= int(c[1]):
		_vote_locked = true  # later joiners or changed votes don't cancel it
		lobby_left = minf(lobby_left, VOTE_START_SECS)


func _lobby_frame(dt: float) -> void:
	var c := _vote_counts()
	var humans := int(c[2])
	if humans < (2 if team_game else 1):
		# nobody in (a team game: one person): the countdown stays at its full time and starts when the first one is in
		lobby_left = lobby_secs
		_vote_locked = false
		_alone_t = 0.0
		_fill = {}
		if humans > 0:
			_lobby_sent += dt
			if _lobby_sent >= 0.5:
				_lobby_sent = 0.0
				_send_lobby_all()
		return
	_alone_t = _alone_t + dt if humans == 1 else 0.0
	lobby_left -= dt
	_check_votes()
	# the last seconds: bot players show up in the list one by one, like people joining
	if _fill.is_empty() and not team_game and lobby_left <= FILL_REVEAL_SECS:
		_prepare_fill(humans)
	if not _fill.is_empty():
		_fill_t += dt
		var shown := 0
		for at in _fill.at:
			if float(at) <= _fill_t:
				shown += 1
		if shown != int(_fill.shown):
			_fill["shown"] = shown
			_lobby_sent = 0.5  # (send at once)
	if peers.size() >= max_humans:
		lobby_left = minf(lobby_left, JOIN_CLOSE_SECS + 1.0)
	if lobby_left <= 0.0:
		if team_game and not teams_ready:
			if int(c[2]) < 2:
				lobby_left = 1.0  # a team game needs at least two people
				return
			make_teams()
		_end_lobby()
		return
	_lobby_sent += dt
	if _lobby_sent >= 0.5:
		_lobby_sent = 0.0
		_send_lobby_all()


func _end_lobby() -> void:
	lobby = false
	lobby_left = 0.0
	g.deploy_t = SPAWN_SECS
	for seat in peers.values():  # still within the grace as the match begins: held like any disconnect in it
		if seat.has("disconnected_until") and _holds_preplay_seats():
			seat["disconnected_until"] = -1
	_send_lobby_all()
	for peer in peers:
		send.call(peer, _pack(S_STATE, _state_dict(int(peers[peer].nid))))


func _lobby_dict(peer: int) -> Dictionary:
	var c := _vote_counts()
	var names := []
	for p in peers.values():
		if names.size() < 16:  # (the queue card lists every player, as upstream's)
			names.append(str(p.name))
	var shown := _fill_shown(int(c[2]))
	for i in shown:  # the bot players that have shown up (upstream lobby_info lists them as players)
		if names.size() < 16:
			names.append(str(_fill.names[i]))
	return {"on": lobby, "left": maxf(0.0, lobby_left), "players": int(c[2]) + shown, "humans": int(c[2]), "max": max_humans, "votes": int(c[0]), "need": int(c[1]),
		"voted": _votes.has(peer), "names": names, "team": team_game, "teams": TeamsC.wire(team_config),
		"ranked": ranked, "total": lobby_secs, "vote_min": vote_min_now(), "solo_in": (maxf(0.0, VOTE_SOLO_AFTER_SECS - _alone_t) if (int(c[2]) == 1 and not team_game and vote_min > 1) else -1.0), "waiting": int(c[2]) < (2 if team_game else 1), "spawn": SPAWN_SECS, "vote_started": _vote_locked}


func _send_lobby(peer: int) -> void:
	if peers.has(peer):
		send.call(peer, _pack(S_LOBBY, _lobby_dict(peer)))


func _send_lobby_all() -> void:
	for peer in peers:
		if not peers[peer].has("disconnected_until"):
			_send_lobby(peer)


## The spawn phase is over: anybody who didn't choose a start gets one on free land.
func autoplace() -> void:
	var nids: Array = []
	for peer in peers:
		nids.append(int(peers[peer].nid))
	if host_is_player:
		nids.append(int(g.PLAYER))  # the host's own nation too (a friend's pick starts the timer; the host may not have chosen)
	for nid: int in nids:
		if int(g.nations[nid].land) > 0:
			continue
		var t: int = g._random_start()
		if t < 0:
			t = g._find_spawn_tile(g.W / 2, g.H / 2)
		if t >= 0:
			NetIntentsC.apply(g, nid, {"type": "spawn", "tile": t})
			if int(g.nations[nid].land) > 0:
				g.notify_to(nid, "You didn't pick a start, so you were placed here.", "good")  # (upstream Sim: _auto_placed)
