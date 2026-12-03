# The owner console in an online match: the viewer sends each match command with its signed token, the host runs it on
# the owner's own nation (net/mp_host.gd _admin_console, game/shop.gd console_sim) and answers in the console log.
# Someone else's token, a bad signature or a guest get nothing. Signs with a throwaway key (AdminConsole.test_pub).
#   godot --headless --path . -s res://tests/test_console_online.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const AdminConsoleC = preload("res://net/admin_console.gd")
var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _init() -> void:
	OS.set_environment("NO_CAPITALS", "1")  # written before capitals; tests/test_capitals.gd covers them
	var key := Crypto.new().generate_rsa(2048)
	AdminConsoleC.test_pub = key.save_to_string(true)
	var payload := "console|henry9149|%d" % int(Time.get_unix_time_from_system() + 3600.0)
	var hc := HashingContext.new()
	hc.start(HashingContext.HASH_SHA256)
	hc.update(payload.to_utf8_buffer())
	var sig := Marshalls.raw_to_base64(Crypto.new().sign(HashingContext.HASH_SHA256, hc.finish(), key))
	_ok(AdminConsoleC.check(payload, sig) == "henry9149", "the throwaway token checks out")

	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	clients[1] = ca
	clients[2] = cb
	cb.join("Bob")  # (first in: Bob takes nation 1, so the owner's nation is not the host's PLAYER)
	ca.join("henry9149")
	host.peers[1].account = 7
	host.peers[2].account = 8
	var g = hs.m
	var me: int = host.peers[1].nid
	var bob: int = host.peers[2].nid
	_ok(me != g.PLAYER and bob == g.PLAYER, "the owner plays nation %d, Bob nation %d" % [me, bob])
	var ta: int = g._find_spawn_tile(g.W / 2, g.H / 2)
	var tb: int = g._find_spawn_tile(g.W / 4, g.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": tb})
	g.state = "play"; g.deploy_t = 0.0; g.peace = 0.0
	g.begin_shields()
	hs.step(20)
	g._claim_blob(me, ta, 30)
	hs.step(2)
	_ok(g.nations[me].land > 0 and ha.m.state == "play", "both placed, the match is on")

	# the owner's viewer: the console with the saved token
	var v = ha.m
	v.save["settings"] = v.save.get("settings", {})
	v.save.settings["admin_token"] = {"payload": payload, "sig": sig}
	v.console_tile = ta
	v.toggle_console()
	_ok(v.console_panel.visible, "the owner opens the console online")
	var send := func(c: String) -> String:
		var before: int = v.console_log.get_parsed_text().length()
		v.run_console_cmd(c)
		return v.console_log.get_parsed_text().substr(before)

	var out: String = send.call("gold 123456")
	_ok(is_equal_approx(g.nations[me].gold, 123456.0), "gold runs on the owner's nation on the server (%s)" % g.nations[me].gold)
	_ok(out.find("123") >= 0, "and the answer shows in the console (%s)" % out.strip_edges().replace("\n", " | "))
	send.call("gold +4")
	_ok(is_equal_approx(g.nations[me].gold, 123460.0), "gold +4 adds")
	send.call("troops 50000")
	_ok(is_equal_approx(g.nations[me].troops, 50000.0), "troops sets troops")
	var bob_gold: float = g.nations[bob].gold

	send.call("god")
	_ok(g.con_on(me, "god") and not g.god_mode, "god turns on for the owner's nation only, not the host's player")
	_ok(v.god_mode, "the viewer mirrors the server's god toggle")
	g.nations[me].gold = 0.0
	hs.step(2)
	_ok(g.nations[me].gold >= 999e6, "god mode keeps the owner's gold full on the server")
	_ok(absf(g.nations[bob].gold - bob_gold) < 1e6, "and Bob's gold is untouched (%s)" % g.nations[bob].gold)
	send.call("god")
	_ok(not g.con_on(me, "god") and not g.nations[me].has("con"), "god again turns it off")
	send.call("inf_gold")
	_ok(g.con_on(me, "inf_gold"), "inf_gold on the owner's nation")
	send.call("inf_gold")
	send.call("no_cd")
	_ok(g.con_on(me, "no_cd") and v.no_cd, "no_cd on the owner's nation (and mirrored)")
	send.call("no_cd")

	var land0: int = g.nations[me].land
	v.console_tile = ta + 35
	send.call("claim 10")
	v.console_tile = ta
	_ok(g.nations[me].land > land0, "claim takes land at the owner's cursor (%d to %d)" % [land0, g.nations[me].land])

	for pair in [["city", 0], ["silo", 5], ["sam", 4], ["defense", 3], ["factory", 2]]:
		var c0 := 0
		for st in g.structs:
			if int(st.k) == pair[1] and int(st.o) == me: c0 += 1
		out = send.call("spawn %s 2" % pair[0])
		var c1 := 0
		for st in g.structs:
			if int(st.k) == pair[1] and int(st.o) == me: c1 += 1
		_ok(c1 == c0 + 1, "spawn %s builds one for the owner on the server (%s)" % [pair[0], out.strip_edges().replace("\n", " | ")])
	var ws0: int = g.warships.size()
	send.call("spawn warship")
	_ok(g.warships.size() == ws0 + 1 and int(g.warships[ws0].o) == me, "spawn warship on the server, the owner's")
	hs.step(3)
	_ok(ha.m.structs.size() > 0, "the spawned buildings reach the viewer (%d)" % ha.m.structs.size())

	var et := -1
	for t in g.W * g.H:
		if g.owner_map[t] == bob:
			et = t
			break
	var bl0: int = g.nations[bob].land
	v.console_tile = et
	out = send.call("nuke hydrogen")
	v.console_tile = ta
	_ok(g.nations[bob].land < bl0, "nuke hydrogen hits Bob's land at once (%d to %d; %s)" % [bl0, g.nations[bob].land, out.strip_edges().replace("\n", " | ")])

	send.call("nation Bob gold 77")
	_ok(is_equal_approx(g.nations[bob].gold, 77.0), "nation <name> gold on the server")
	out = send.call("nation Bob color 1")
	_ok(out.find("Online") >= 0, "nation fields other than gold/troops/alive/prot are refused online")
	send.call("peace 20")
	_ok(absf(g.peace - g.elapsed - 20.0) < 0.01, "peace sets the match's peace timer")
	send.call("peace 0")
	send.call("mirv")
	_ok(not g.mirv_enabled and not v.mirv_enabled, "mirv toggles it for the match (and the viewer's HUD)")
	send.call("mirv")

	out = send.call("speed 5")
	_ok(out.find("doesn't work") >= 0 and is_equal_approx(g.sim_speed, hs.m.sim_speed), "speed stays offline-only (%s)" % out.strip_edges().replace("\n", " | "))
	out = send.call("boat_speed = 99")
	_ok(out.find("doesn't work") >= 0 and g.boat_speed < 99.0, "no assignments online")
	out = send.call("help")
	_ok(out.find("spawn") >= 0, "help runs on the viewer")

	# someone else, a bad signature, a guest: nothing happens
	var g0: float = g.nations[bob].gold
	host.on_message(2, PackedByteArray([Host.C_INTENT]) + var_to_bytes({"type": "console", "cmd": "gold 999", "payload": payload, "sig": sig, "tile": -1}))
	_ok(is_equal_approx(g.nations[bob].gold, g0), "the owner's token from Bob's seat does nothing")
	var bad := sig.substr(0, sig.length() - 8) + "AAAAAAA="
	var m0: float = g.nations[me].gold
	host.on_message(1, PackedByteArray([Host.C_INTENT]) + var_to_bytes({"type": "console", "cmd": "gold 5", "payload": payload, "sig": bad, "tile": -1}))
	_ok(is_equal_approx(g.nations[me].gold, m0), "a bad signature does nothing")
	host.peers[1].account = 0
	host.on_message(1, PackedByteArray([Host.C_INTENT]) + var_to_bytes({"type": "console", "cmd": "gold 5", "payload": payload, "sig": sig, "tile": -1}))
	_ok(is_equal_approx(g.nations[me].gold, m0), "a guest seat does nothing")
	host.peers[1].account = 7

	print("CONSOLE_ONLINE_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	AdminConsoleC.test_pub = ""
	for h in [hs, ha, hb]:
		h.m.queue_free()
	quit(fails)
