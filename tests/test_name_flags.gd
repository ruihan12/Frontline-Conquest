# Flags beside names, as upstream (owner request 2026-11-28 "flags and avatars next to player names like upstream",
# 2026-11-29 "Flags only"): the flag equipped in the Locker shows left of the name on the map and in the
# leaderboard, for the local player, for other people (sent with their join, NameLayer/Leaderboard read the
# match's cosmetics map upstream) and for BOT_FLAG_SHARE of bot players (MatchServer._dress_bots).
#   godot --headless --path . -s res://tests/test_name_flags.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const NetRep = preload("res://net/rep.gd")
var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _run() -> void:
	# the items
	_check(CosmeticsRules.is_flag("flag_fr") and not CosmeticsRules.is_flag("nope") and not CosmeticsRules.is_flag(""), "a flag item is a flag, anything else isn't")
	_check(CosmeticsRules.flag_texture("flag_fr") != null and CosmeticsRules.flag_texture("nope") == null, "a flag item has its picture")
	# bot players: about 8 % wear a flag, any flag
	var worn := 0
	var bad := 0
	var kinds := {}
	for i in 20000:
		var f := CosmeticsRules.bot_flag()
		if f != "":
			worn += 1
			kinds[f] = true
			if not CosmeticsRules.is_flag(f):
				bad += 1
	var share := float(worn) / 20000.0
	_check(share > 0.07 and share < 0.09 and bad == 0, "bot players wear a flag %.1f %% of the time (upstream 8 %%), all real flags" % (share * 100.0))
	_check(kinds.size() >= RWCosmetics.FLAGS.size() - 10, "and pick from any flag (%d of %d seen in ~1600 picks)" % [kinds.size(), RWCosmetics.FLAGS.size()])
	# single player: the local player's comes from the Locker, a bot player's from its dressing
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async()
	var m = hs.m
	m.save.cosmetics.flag = "flag_de"
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	await process_frame
	_check(m.flag_of(m.PLAYER) == "flag_de", "solo: the player wears the flag equipped in the Locker")
	_check(m.flag_of(0) == "" and m.flag_of(m.nations.size()) == "", "neutral and out-of-range ids wear none")
	m.save.cosmetics.flag = "skin_bogus"
	_check(m.flag_of(m.PLAYER) == "", "an equipped id that isn't a flag shows none")
	var ids: Array = m.add_bot_players(40)
	var dressed := 0
	var all_keyed := true
	for id in ids:
		if not m.nations[int(id)].has("cflag"):
			all_keyed = false
		if m.flag_of(int(id)) != "":
			dressed += 1
	_check(all_keyed and dressed < 40, "every bot player was dressed, %d of 40 wear a flag" % dressed)
	# multiplayer: each person's flag goes with their join and reaches every viewer
	hs.m.save.cosmetics.flag = "flag_de"  # the server's own Locker must not leak onto a joined player
	ha.m.save.cosmetics.flag = "flag_fr"
	hb.m.save.cosmetics.flag = "flag_jp"
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = ca
	clients[2] = cb
	ca.join("Alice")
	cb.join("Bob")
	var na: int = host.peers[1].nid
	var nb: int = host.peers[2].nid
	_check(hs.m.flag_of(na) == "flag_fr" and hs.m.flag_of(nb) == "flag_jp", "the host holds each person's flag (%s, %s)" % [hs.m.flag_of(na), hs.m.flag_of(nb)])
	_check(ha.m.flag_of(ha.m.PLAYER) == "flag_fr" and hb.m.flag_of(hb.m.PLAYER) == "flag_jp", "each viewer wears their own")
	_check(hb.m.flag_of(NetRep.swap_id(na, nb)) == "flag_fr", "Bob sees Alice's flag (in his hello)")
	_check(ha.m.flag_of(NetRep.swap_id(nb, na)) == "flag_jp", "Alice sees Bob's flag (sent when he joined)")
	var cc := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(3, pkt))
	clients[3] = cc
	ha.m.save.cosmetics.flag = "nope"
	cc.join("Eve")
	if host.peers.has(3):
		_check(hs.m.flag_of(int(host.peers[3].nid)) == "", "a join with a made-up flag wears none")
	# the map and the leaderboard draw it
	var nl: String = load("res://client/map/name_layer.gd").source_code
	_check(nl.find("CosmeticsRules.flag_texture(") >= 0 and nl.find("roundf(tsz * 0.78)") >= 0 and nl.find("roundf(fh_ts * 1.5)") >= 0 and nl.find("3.0 * sc") >= 0, "the map name line is [flag] name, upstream's sizes")
	var lb: String = load("res://client/ui/leaderboard.gd").source_code
	_check(lb.find("Vector2(18, 12)") >= 0 and lb.find("CosmeticsRules.flag_texture(fid)") >= 0, "the leaderboard row shows the flag (18x12, fit) before the name")
	var gs: String = load("res://client/game_state.gd").source_code
	_check(gs.find("o[\"cflag\"] = g.flag_of(id)") >= 0, "the owner rows carry it")
	print("NAME_FLAGS_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
