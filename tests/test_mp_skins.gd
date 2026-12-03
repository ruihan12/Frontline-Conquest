# Skins in multiplayer, as upstream (owner 2026-12-02 "multiplayer doesn't show cosmetics"; upstream c422466
# MatchServer.cosmetics_map / OP.COSMETICS, MapSurface loads every owner's skin):
#  - every person's equipped skin goes with their join (C_JOIN "skin"), reaches every viewer (S_HELLO nations
#    [..., flag, skin], S_NATION_INFO [..., flag, skin]) and is drawn on their land; a made-up id wears none
#  - an account's skin and flag come from the account server (verify-session "cosmetics"), not the client's word;
#    a guest (or a join with no session) wears the default skin whatever its browser sent (owner 2026-12-02
#    "Defaults for guests") and keeps its browser's flag (owner 2026-12-03)
#  - bot players wear a skin BOT_SKIN_SHARE of the time, common and rare skins only (MatchServer._dress_bots)
#  - the GPU map draws every owner's skin (atlas + palette PAL_SKIN row), the same tiles as the CPU path
#   godot --headless --path . -s res://tests/test_mp_skins.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const NetRep = preload("res://net/rep.gd")

var fails := 0


## mp_node with the account server answered here.
class FakeNode extends "res://net/mp_node.gd":
	var answers := {}  # token -> verify-session reply

	func _api(path: String, body: Dictionary, done: Callable) -> void:
		if path == "/internal/verify-session" and answers.has(str(body.get("token", ""))):
			done.call(true, answers[str(body.token)])
		else:
			done.call(false, {})


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	create_timer(240).timeout.connect(func() -> void:
		print("MP_SKINS_TEST FAIL timeout")
		quit(1))
	_run.call_deferred()


func _skins() -> Array:
	var out: Array = []
	for it: Dictionary in CosmeticsRules.all():
		if it.kind == "skin":
			out.append(str(it.id))
	return out


func _run() -> void:
	var skins := _skins()
	var s1: String = skins[0]
	var s2: String = skins[1]
	var s3: String = skins[2]
	_check(CosmeticsRules.is_skin(s1) and not CosmeticsRules.is_skin("flag_fr") and not CosmeticsRules.is_skin(""), "a skin item is a skin, anything else isn't")
	# bot players: about 4 % wear a skin, common or rare
	var worn := 0
	var bad := 0
	for i in 20000:
		var s := CosmeticsRules.bot_skin()
		if s != "":
			worn += 1
			var it = CosmeticsRules.item(s)
			if it == null or it.kind != "skin" or not (it.rarity in ["common", "rare"]):
				bad += 1
	var share := float(worn) / 20000.0
	_check(share > 0.03 and share < 0.05 and bad == 0, "bot players wear a skin %.1f %% of the time (upstream 4 %%), common and rare only" % (share * 100.0))

	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async()
	# single player: the Locker's skin on the player, bot players dressed
	var m = hs.m
	m.save.cosmetics.skin = s1
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	await process_frame
	_check(m.skin_id_of(m.PLAYER) == s1 and m.skin_of(m.PLAYER) != null, "solo: the player wears the Locker's skin")
	var ids: Array = m.add_bot_players(40)
	var keyed := true
	for id in ids:
		if not m.nations[int(id)].has("cskin"): keyed = false
	_check(keyed, "every bot player was dressed with a skin or none")
	m.nations[int(ids[0])]["cskin"] = s2
	_check(m.skin_id_of(int(ids[0])) == s2 and m.skin_of(int(ids[0])).id == s2, "a bot player's skin is drawn (skin_of is no longer the player's only)")
	m.nations[int(ids[1])]["cskin"] = "flag_fr"
	m.nations[int(ids[2])]["cskin"] = s3  # (three skins at least, whatever the bot dressing dealt)
	_check(m.skin_id_of(int(ids[1])) == "" and m.skin_of(int(ids[1])) == null, "a flag id in the skin slot wears none")

	# the GPU map: every skinned owner in the palette's PAL_SKIN row and the atlas, same tiles as the CPU path
	var gm := GpuMap.new(m)
	gm._build_palette()
	var atlas: Image = gm._skin_tex.get_image()
	var pal: Image = gm._pal_img
	var checked := 0
	var wrong := 0
	var unskinned_ok := true
	for o in range(1, m.nations.size()):
		var pe: Color = pal.get_pixel(o, GpuMap.PAL_SKIN)
		var p: Dictionary = m.surface._palette(o)
		if not p.has("bits"):
			if pe.g != 0.0: unskinned_ok = false
			continue
		var y0 := int(pe.r); var w := int(pe.g); var h := int(pe.b); var sc := int(pe.a)
		for k in 400:
			var x: int = (k * 37 + o * 11) % m.W
			var y: int = (k * 53 + o * 7) % m.H
			var cpu: int = p.bits[((y >> int(p.sc)) % int(p.mh)) * int(p.mw) + ((x >> int(p.sc)) % int(p.mw))]
			var gpu: int = 1 if atlas.get_pixel((x >> sc) % w, y0 + (y >> sc) % h).r > 0.002 else 0
			checked += 1
			if cpu != gpu: wrong += 1
	_check(gm.skin_rows.size() >= 3 and checked >= 1200 and wrong == 0, "GPU atlas: %d skins, %d tiles looked up as the CPU path does (%d differ)" % [gm.skin_rows.size(), checked, wrong])
	_check(unskinned_ok, "owners without a skin have none in the palette")
	_check(not gm._pal_changed(), "the palette signature holds while nobody changes skin")
	m.nations[int(ids[3])]["cskin"] = s1 if m.skin_id_of(int(ids[3])) != s1 else s2
	_check(gm._pal_changed(), "a nation putting a skin on rebuilds the palette")

	# multiplayer: each person's skin goes with their join and reaches every viewer
	hs.m.save.cosmetics.skin = s3  # the server's own Locker must not leak onto a joined player
	ha.m.save.cosmetics.skin = s1
	hb.m.save.cosmetics.skin = s2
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
	_check(hs.m.skin_id_of(na) == s1 and hs.m.skin_id_of(nb) == s2, "the host holds each person's skin")
	_check(ha.m.skin_id_of(ha.m.PLAYER) == s1 and hb.m.skin_id_of(hb.m.PLAYER) == s2, "each viewer wears their own")
	_check(hb.m.skin_id_of(NetRep.swap_id(na, nb)) == s1, "Bob sees Alice's skin (in his hello)")
	_check(ha.m.skin_id_of(NetRep.swap_id(nb, na)) == s2, "Alice sees Bob's skin (sent when he joined)")
	var cc := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(3, pkt))
	clients[3] = cc
	ha.m.save.cosmetics.skin = "nope"
	cc.join("Eve")
	if host.peers.has(3):
		_check(hs.m.skin_id_of(int(host.peers[3].nid)) == "", "a join with a made-up skin wears none")

	# the match server with the account service: an account's skin and flag are its saved Locker's
	var hd = load("res://sim/headless_sim.gd").new(self)
	await hd.ready_async()
	var host2 := Host.new(hd.m, func(_peer: int, _pkt: PackedByteArray) -> void: pass)
	host2.lobby_enabled = false
	host2.start_match(0, 0, 8, 1)
	var node := FakeNode.new()
	node.g = hd.m
	node.host = host2
	node._last_args = [0, 0, 8]
	node.server_peers[21] = true
	node.server_peers[22] = true
	node.server_peers[23] = true
	node.server_peers[24] = true
	node.answers["acc"] = {"guest": false, "account_id": 5, "username": "henry9149", "unlocked": ["mega", "reinf"], "cosmetics": {"skin": s2, "flag": "flag_cn"}}
	node.answers["guest"] = {"guest": true, "name": "Guest_0001"}
	node.answers["old"] = {"guest": false, "account_id": 6, "username": "older", "unlocked": ["mega", "reinf"]}
	node._gate_join(21, {"name": "x", "token": "acc", "skin": s3, "flag": "flag_fr"})
	node._gate_join(22, {"name": "y", "token": "guest", "skin": s1, "flag": "flag_de"})
	node._gate_join(23, {"name": "z", "token": "old", "skin": s3, "flag": "flag_jp"})
	node._gate_join(24, {"name": "w", "skin": s1, "flag": "flag_it"})
	var n21: int = host2.peers[21].nid if host2.peers.has(21) else -1
	var n22: int = host2.peers[22].nid if host2.peers.has(22) else -1
	var n23: int = host2.peers[23].nid if host2.peers.has(23) else -1
	var n24: int = host2.peers[24].nid if host2.peers.has(24) else -1
	_check(n21 > 0 and hd.m.skin_id_of(n21) == s2 and hd.m.flag_of(n21) == "flag_cn", "an account wears its saved skin and flag, not what its client sent")
	_check(n22 > 0 and hd.m.skin_id_of(n22) == "" and hd.m.flag_of(n22) == "flag_de", "a guest wears the default skin and its browser's flag")
	_check(n24 > 0 and hd.m.skin_id_of(n24) == "" and hd.m.flag_of(n24) == "flag_it", "a join with no session: default skin, its flag")
	_check(n23 > 0 and hd.m.skin_id_of(n23) == s3 and hd.m.flag_of(n23) == "flag_jp", "an older account server (no cosmetics): the client's, as before")
	node.free()
	print("MP_SKINS_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
