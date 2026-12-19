# Multiplayer remote viewer (see MPHost for the protocol). This process does not tick the sim: it starts its
# round from the host's HELLO, then writes the replicated territory, nations and entity lists into main's own
# arrays, so the existing renderer and HUD work unchanged. The local player is always nation 1.
class_name MPClient
extends RefCounted

const NetRepC = preload("res://net/rep.gd")
const HostC = preload("res://net/mp_host.gd")
const BuildInfoC = preload("res://net/build_info.gd")

var g  # main.gd
var send: Callable
var my_name := "Player"
var started := false
var resume_token := ""
var winner := -1
var capital_win := false
var ranks := []
var rejected := ""
var result := {}
var last_event := {}
var _motion := preload("res://client/map/viewer_motion.gd").new()


func _init(main, send_cb: Callable) -> void:
	g = main
	send = send_cb


func join(pname: String, token := "", party := "", mode := "", ranked := false) -> void:
	my_name = pname
	var unl: Array = []
	for id in g.save.get("unlocked", []):
		unl.append(str(id))
	send.call(HostC._pack(HostC.C_JOIN, {"name": pname, "token": token, "party": party, "mode": mode, "ranked": ranked, "build": BuildInfoC.ID, "flag": str(g.save.get("cosmetics", {}).get("flag", "")),
		"skin": str(g.save.get("cosmetics", {}).get("skin", "")), "unlocked": unl}))


func resume() -> void:
	send.call(HostC._pack(HostC.C_JOIN, {"resume": resume_token}))


var replay_code := ""  # the link to this match's replay, sent after the match ends ("replay" event)
var desyncs := 0  # sampled-hash mismatches seen (the netmeter and tests read it)
var _resync_ms := -100000
var _resync_wait := false  # a C_RESYNC is out: the next snapshot replaces the whole map

## A quick chat phrase (net/quick_chat.gd); `tile` = the cursor tile for a ping, -1 for none.
func send_qchat(id: int, tile := -1) -> void:
	send.call(HostC._pack(HostC.C_QCHAT, {"id": id, "tile": tile}))


func send_intent(intent: Dictionary) -> void:
	_seq += 1
	var it := intent.duplicate()
	it["seq"] = _seq  # (an older server ignores it)
	var me: int = g.PLAYER
	meter.order(_seq, String(intent.get("type", "")) == "attack", int(g.nations[me].land) if me < g.nations.size() else 0, Time.get_ticks_msec())
	send.call(HostC._pack(HostC.C_INTENT, it))
	if String(intent.get("type", "")) == "attack":
		_predict_attack(intent)


# ---- prediction (owner request 2026-12-02: "send per tick with prediction") ----
# An attack takes its troops from the player's nation and starts a row at once; the server's own-state packet (S_MINE,
# every tick) confirms it about one round trip later. Until then the shown troops are the server's minus the costs not
# yet confirmed, and the row is a provisional one (aid < 0) that rep.gd keeps.
# Every order carries a number (seq); S_MINE names the last number the server took (applied, refused or dropped), and
# its troops already include that order, so a prediction ends exactly there (fix 2026-12-02, owner report "when you
# spam armies sometimes it say troops not availiable then gives you troops": an order that merged into a running
# attack was only dropped after PRED_TIMEOUT_MS, so for 1.5 s its cost came off the server's troops a second time,
# the HUD fell to 0 and refused the next attack with "No troops available", then the troops came back).
# An older server sends no number: then a provisional row ends when an own attack row with a new aid shows up, and
# every prediction after PRED_TIMEOUT_MS whatever happens (refused, merged, lost).
const PRED_TIMEOUT_MS := 1500
var _pend: Array = []   # [{cost, at_ms, aid (provisional row aid, 0 for a merge), seq}]
var _known_aids := {}   # own attack ids already seen from the server
var _pred_aid := 0
var _seq := 0           # number of the last order sent
var meter := preload("res://net/net_meter.gd").new()  # delay readout (?netmeter=1)
var _ack := -1          # number of the last order the server took (S_MINE); -1: none yet or an older server
var _snap_done := false  # false from a snapshot until its first delta: the fallout that comes with it starts cool


func _predict_attack(intent: Dictionary) -> void:
	var me: int = g.PLAYER
	var tile := int(intent.get("tile", -1))
	if tile < 0 or tile >= g.owner_map.size() or me <= 0 or me >= g.nations.size():
		return
	var o: int = g.owner_map[tile]
	var nn: Dictionary = g.nations[me]
	if o < 0 or o == me or not bool(nn.get("alive", true)) or g.state != "play":
		return
	if (o > 0 and (g.allied(me, o) or not g.nations[o].alive)) or g.shielded(o):
		return
	var ratio: float = clampf(float(intent.get("ratio", 0.25)), 0.01, 1.0)
	var cost: float = float(nn.troops) * ratio
	if cost < 1.0:
		return
	nn.troops = float(nn.troops) - cost
	_pred_aid -= 1
	var existing = null
	for a in g.attacks:
		if int(a.a) == me and int(a.t) == o and int(a.aid) >= 0:
			existing = a
	if existing != null:
		existing.troops = float(existing.troops) + cost
		_pend.append({"cost": cost, "at": Time.get_ticks_msec(), "aid": 0, "seq": _seq})
		return
	var tgt: Vector2 = (Vector2(tile % int(g.W), tile / int(g.W)) + Vector2(0.5, 0.5)) * g.TS
	g.attacks.append({"a": me, "t": o, "troops": cost, "aid": _pred_aid, "started": g.sim_atk.tick, "sent": int(cost), "last": -1,
		"retreat_at": 0, "tgt": tgt, "disp": tgt, "front": {}, "hk": PackedInt64Array(), "ht": PackedInt32Array(), "head": -1,
		"chew": 0.0, "frozen_from": 0, "counter": false, "vel": Vector2.ZERO, "pend": 0.0, "shown": cost})
	_pend.append({"cost": cost, "at": Time.get_ticks_msec(), "aid": _pred_aid, "seq": _seq})


## After a server packet: confirm or expire pending predictions, then show server troops minus what is still pending.
func _reconcile() -> void:
	if _pend.is_empty():
		return
	var me: int = g.PLAYER
	var fresh := 0
	var seen := {}
	for a in g.attacks:
		if int(a.a) == me and int(a.aid) >= 0:
			seen[int(a.aid)] = true
			if not _known_aids.has(int(a.aid)):
				fresh += 1
	_known_aids = seen
	var now := Time.get_ticks_msec()
	var keep: Array = []
	for p in _pend:
		var done: bool = now - int(p.at) > PRED_TIMEOUT_MS
		if _ack >= 0:
			done = done or int(p.seq) <= _ack
		else:
			done = done or (int(p.aid) < 0 and fresh > 0)
		if done:
			if int(p.aid) < 0:
				_drop_row(int(p.aid))
		else:
			keep.append(p)
	_pend = keep
	var owed: float = 0.0
	for p in _pend:
		owed += float(p.cost)
	if owed > 0.0 and me < g.nations.size():
		g.nations[me].troops = maxf(0.0, float(g.nations[me].troops) - owed)




func _drop_row(aid: int) -> void:
	for i in range(g.attacks.size() - 1, -1, -1):
		if int(g.attacks[i].aid) == aid:
			g.attacks.remove_at(i)


var _hello_wait := false
var _held: Array = []


## The waiting room's "Vote to start" toggle.
func send_vote(v: bool) -> void:
	send.call(PackedByteArray([HostC.C_VOTE]) + var_to_bytes({"vote": v}))


func on_message(pkt: PackedByteArray) -> void:
	if pkt.size() < 1:
		return
	if _hello_wait:
		_held.append(pkt)
		return
	if not _held.is_empty():
		var q := _held
		_held = []
		for h in q: on_message(h)
	var t: int = pkt[0]
	var body := pkt.slice(1)
	match t:
		HostC.S_TICK:
			if body.size() >= 4:  # everything of this tick is applied: say so (the host's flow control)
				send.call(HostC._pack(HostC.C_ACK, {"t": body.decode_u32(0)}))
				meter.tick(body.decode_u32(0), Time.get_ticks_msec())
				if body.size() >= 8 and g.state == "play":
					# CUSTOM (owner 2026-12-07): the host's sampled ownership hash for this tick; another value = a missed or
					# wrong packet, so ask for a snapshot (at most every RESYNC_GAP_MS)
					if NetRepC.sample_hash(g.owner_map, body.decode_u32(0), 1) != body.decode_u32(4):
						desyncs += 1
						var nowms := Time.get_ticks_msec()
						if nowms - _resync_ms >= HostC.RESYNC_GAP_MS:
							_resync_ms = nowms
							_resync_wait = true
							send.call(HostC._pack(HostC.C_RESYNC, {}))
		HostC.S_HELLO:
			var d: Dictionary = bytes_to_var(body)
			resume_token = str(d.get("resume", ""))
			d.erase("resume")
			g.net_remote = true
			g.net_client = self
			g.net_hello = d
			g.net_lobby = {}
			g.remote_capitals.clear()
			meter.reset()
			g.god_mode = false  # (the owner console's toggles are the server's, per match: net/mp_host.gd _admin_console)
			g.inf_gold = false
			g.no_cd = false
			g.map_tab = int(d.map_tab)
			g.map_i = int(d.map_i)
			g.diff_i = int(d.get("diff", 1))
			var up_id: String = g.UpstreamMaps.id_at(g.map_i)
			if g.UpstreamMaps.needs_fetch(up_id):
				# web: the map's terrain is downloaded first; packets that arrive meanwhile wait their turn
				_hello_wait = true
				var ok: bool = await g.UpstreamMaps.ensure(up_id, g)
				_hello_wait = false
				if not ok:
					g.notify("Could not download that map.", "warn")
					return
			g._start_game()
			g.net_rec = false
			g.team_mode = bool(d.get("team_game", false))  # (the teams themselves arrive in S_TEAMS once the roster is full)
			if g.team_mode and not started:
				g.notify("Team match: waiting for %d players" % int(d.get("team_expected", 0)), "info")
			# the round starts in the host's phase; the replicated tiles come next
			started = true
			if not _held.is_empty():
				var q2 := _held
				_held = []
				for h2 in q2: on_message(h2)
		HostC.S_SNAPSHOT:
			if _resync_wait:
				# CUSTOM (owner 2026-12-07): a resync snapshot lists only the tiles that are owned now, so tiles this viewer
				# still holds from the wrong map are cleared first (each through _set_owner: repaint and land counts)
				_resync_wait = false
				var om: PackedInt32Array = g.owner_map
				for i in om.size():
					if om[i] > 0:
						g._set_owner(i, 0)
			NetRepC.clear_fallout(g)  # the S_FALLOUT after a snapshot lists every fallout tile (none when there is none)
			NetRepC.apply_tiles(g, body)
			_snap_done = false
		HostC.S_DELTA:
			NetRepC.apply_tiles(g, body)
			_snap_done = true
		HostC.S_FALLOUT:
			NetRepC.apply_fallout(g, body, started and _snap_done)
		HostC.S_STIMERS:
			NetRepC.apply_struct_timers(g, body)
		HostC.S_NATIONS:
			NetRepC.apply_nations(g, body)
			_reconcile()
		HostC.S_MINE:
			var ack := NetRepC.apply_mine(g, body, _motion.update)
			if ack >= 0:
				_ack = maxi(_ack, ack)
			if g.PLAYER < g.nations.size():
				meter.mine(ack, int(g.nations[g.PLAYER].land), Time.get_ticks_msec())  # (before _reconcile: troops only)
			_reconcile()
		HostC.S_LISTS:
			NetRepC.apply_lists(g, body, _motion.update)
			_reconcile()
		HostC.S_LOBBY:
			var lb = bytes_to_var(body)
			if lb is Dictionary:
				g.net_lobby = lb
		HostC.S_STATE:
			var s: Dictionary = bytes_to_var(body)
			g.remote_capitals = s.get("capitals", {})
			if s.has("mirvs"):
				g.mirvs_launched = int(s.mirvs)  # my own count: the price of my next MIRV
			if s.get("capital_fell", false):
				g.capital_knockouts[1] = true
			g.sim_atk.tick = int(s.tick)
			g.elapsed = float(s.elapsed)
			g.deploy_t = float(s.deploy_t)
			g.peace = float(s.peace)
			g.land_total = int(s.get("land_total", g.land_total))
			g.fallout_count = int(s.get("fallout", g.fallout_count))
			g.shield_until.clear()
			for id in s.shields:
				g.shield_until[int(id)] = int(s.shields[id])
			if s.has("allies"):
				var previous: Dictionary = g.allies.duplicate() if g.surface != null and not g._gpu_on() else {}
				g.allies.clear()
				for k in s.allies:
					g.allies[int(k)] = int(s.allies[k])
				if g.surface != null and not g._gpu_on():
					for key in previous:
						if not g.allies.has(key):
							g.surface.repaint_between(int(key) / 4096, int(key) % 4096)
					for key in g.allies:
						if not previous.has(key):
							g.surface.repaint_between(int(key) / 4096, int(key) % 4096)
				g.ally_ext.clear()
				for k in s.get("ext", {}):  # renewal asks (an older server sends none)
					g.ally_ext[int(k)] = int(s.ext[k])
				g.traitor.clear()
				for k in s.traitor:
					g.traitor[int(k)] = int(s.traitor[k])
				var old_reqs: Dictionary = g.ally_requests
				g.ally_requests = {}
				for k in s.reqs:
					g.ally_requests[int(k)] = int(s.reqs[k])
					if int(k) % 1024 == 1 and not old_reqs.has(int(k)):  # someone asked me
						g.sfx("ally_suggest")
						g._show_ally_card("propose", int(k) / 1024)
			if str(s.state) != g.state:
				g.state = str(s.state)
		HostC.S_NATION_INFO:
			for e in bytes_to_var(body):
				var id := int(e[0])
				if id > 0 and id < g.nations.size():
					g.nations[id].name = str(e[1])
					var color := Color.html(str(e[2]))
					var repaint: bool = color != g.nations[id].color
					g.nations[id].color = color
					g.nations[id].alive = bool(e[3])
					if bool(e[4]): g.nations[id]["human"] = true
					if e.size() > 5: g.nations[id]["cflag"] = str(e[5])
					if e.size() > 6 and str(g.nations[id].get("cskin", "")) != str(e[6]):
						g.nations[id]["cskin"] = str(e[6])
						repaint = true
					if repaint and g.surface != null:
						g.surface._sweep(id, true)
			g._rebuild_kind_cache()
		HostC.S_EVENT:
			var event = bytes_to_var(body)
			if event is Dictionary:
				last_event = event
				_play_event(event)
		HostC.S_TEAMS:
			var td: Dictionary = bytes_to_var(body)
			var teams_changed: bool = not g.team_mode
			g.team_mode = true
			g.team_names = td.names
			for k in td.teams:
				if int(k) < g.nations.size():
					teams_changed = teams_changed or int(g.nations[int(k)].get("team", 0)) != int(td.teams[k])
					g.nations[int(k)]["team"] = int(td.teams[k])
			if teams_changed and g.surface != null and not g._gpu_on():
				for id in range(1, g.nations.size()):
					g.surface._sweep(id, false)
			var mt := int(td.me_team)
			if mt > 0 and mt <= g.team_names.size():
				g.notify("You are on team %s" % g.team_names[mt - 1], "info")
		HostC.S_RESULT:
			result = bytes_to_var(body)
			if int(result.get("stars", -1)) >= 0 and g.progress_sync != null:
				g.progress_sync.refresh_wallet()  # the account server just paid this match's Stars
		HostC.S_REJECT:
			rejected = str(bytes_to_var(body).get("reason", "refused"))
		HostC.S_END:
			var e: Dictionary = bytes_to_var(body)
			winner = int(e.winner)
			capital_win = bool(e.get("capital_win", false))
			if e.get("capital_fell", false):
				g.capital_knockouts[1] = true
			ranks = e.ranks
			g.winner_team = int(e.get("winner_team", 0))  # (the end screen's team copy reads it)
			g._game_over(winner == 1 or (int(e.get("winner_team", 0)) != 0 and int(e.get("winner_team", 0)) == int(e.get("me_team", -1))))



func _play_event(event: Dictionary) -> void:
	var actor := int(event.get("actor", 0))
	var target := int(event.get("target", 0))
	var kind := int(event.get("kind", 7))
	match event.get("type", ""):
		"replay":
			var rc := str(event.get("code", ""))
			if rc.length() == 16:
				replay_code = rc
		"qchat":
			QuickChat.show(g, actor, int(event.get("id", -1)), int(event.get("tile", -1)))
		"nuke_launch":
			if actor == 1:
				g.sfx("mirv_launch" if kind == 9 else ("hydrogen_launch" if kind in [8, 11] else "atom_launch"))
			elif target == 1:
				g.sfx("nuke_warning")  # (the host sends the launch note itself: game/nukes.gd notify_to)
		"nuke_hit":
			var tile := int(event.get("tile", -1))
			if tile < 0 or tile >= g.W * g.H:
				return
			var nk := int(event.get("nk", 0))
			if g.fx_layer != null:
				g.fx_layer.nuke(nk, tile, clampf(float(event.get("radius", 0.0)), 0.0, 1000.0))
			var world := Vector2(tile % int(g.W), tile / int(g.W)) * float(g.TS)
			var my_hit := actor == 1 or target == 1
			if nk == SimRules.N_EMP: return  # (an EMP kills nobody and has no blast: no explosion sound, owner 2026-12-18)
			g.sfx("hydrogen_hit" if kind in [8, 11] and nk != SimRules.N_WARHEAD else "atom_hit",
				0.0 if my_hit else -8.0, 0.04, 1 if my_hit else actor, world)
		"sam":
			# the SAM's and the missile's owners only: the sound (the burst comes with the "samshots" list, for
			# every viewer: net/rep.gd _new_sam_bursts; the host sends the intercept note itself)
			g.sfx("sam_hit")
		"sfx":
			# a sound of mine from the host's sim (net/mp_host.gd emit_sound)
			var key := str(event.get("key", ""))
			if key.length() <= 32:
				g.sfx(key, clampf(float(event.get("vol", 0.0)), -40.0, 6.0), 0.04, g.PLAYER, Vector2(NAN, NAN), clampf(float(event.get("pitch", -1.0)), -1.0, 3.0))
		"note":
			var nt := str(event.get("text", ""))
			if not nt.is_empty() and str(event.get("kind", "info")) in ["info", "good", "bad"]:
				g.notify(nt, str(event.get("kind", "info")))
		"console":
			# the server's answer to the owner console (net/mp_host.gd _admin_console); its toggles mirror here so the
			# HUD and build checks match what the server lets this nation do
			var ct := str(event.get("text", ""))
			var fl = event.get("flags", {})
			if fl is Dictionary:
				g.god_mode = bool(fl.get("god", false))
				g.inf_gold = bool(fl.get("inf_gold", false))
				g.no_cd = bool(fl.get("no_cd", false))
				g.mirv_enabled = bool(fl.get("mirv", true))
			if ct.is_empty():
				g._refresh_arsenal()  # (flags only: a resumed match)
				g._update_hud()
			elif g.console_log != null and g.console_panel != null and g.console_panel.visible:
				g._clog(ct)
				g._refresh_arsenal()
				g._update_hud()
			elif not ct.is_empty():
				g.notify(ct, "info")
		"alliance_request":
			# The replicated request list still delivers the alliance card and its sound.
			g.notify("%s sent you an alliance request" % g._nname(actor), "info")
		"attack":
			g.notify("%s is attacking you" % g._nname(actor), "bad")
		_:
			var text := str(event.get("text", ""))
			var style := str(event.get("kind", "info"))
			if not text.is_empty() and style in ["info", "good", "bad"]:
				g.notify(text, style)
