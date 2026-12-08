# The owner console's god mode in an online match does in play what it does solo: the server keeps the owner's
# gold and troops full, lets them build Arsenal items they haven't unlocked, fires silos with no cooldown, and only
# for the owner's nation; the viewer's HUD mirrors it, also after a reconnect. Throwaway signing key.
#   godot --headless --path . -s res://tests/test_console_god_online.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const AdminConsoleC = preload("res://net/admin_console.gd")
var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _count(g, k: int, o: int) -> int:
	var c := 0
	for st in g.structs:
		if int(st.k) == k and int(st.o) == o:
			c += 1
	return c


func _init() -> void:
	var key := Crypto.new().generate_rsa(2048)
	AdminConsoleC.test_pub = key.save_to_string(true)
	var payload := "console|henry9149|%d" % int(Time.get_unix_time_from_system() + 3600.0)
	var hc := HashingContext.new()
	hc.start(HashingContext.HASH_SHA256)
	hc.update(payload.to_utf8_buffer())
	var sig := Marshalls.raw_to_base64(Crypto.new().sign(HashingContext.HASH_SHA256, hc.finish(), key))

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
	# the headless sim loads the machine's real user://save.json and join() sends its unlocked list, so a save with
	# art, air or rail on it (other tests write one) made the "never unlocked" check below fail; start from none
	ha.m.save["unlocked"] = []
	hb.m.save["unlocked"] = []
	cb.join("Bob")  # (Bob takes nation 1, the host's PLAYER, so the owner's god is the per-nation one)
	ca.join("henry9149")
	host.peers[1].account = 7
	host.peers[2].account = 8
	var g = hs.m
	var me: int = host.peers[1].nid
	var bob: int = host.peers[2].nid
	var ta: int = g._find_spawn_tile(g.W / 2, g.H / 2)
	var tb: int = g._find_spawn_tile(g.W / 4, g.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": tb})
	g.state = "play"; g.deploy_t = 0.0; g.peace = 0.0
	g.begin_shields()
	hs.step(20)
	g._claim_blob(me, ta, 30)
	hs.step(2)
	_ok(me != g.PLAYER and g.nations[me].land > 0 and ha.m.state == "play", "the owner (nation %d) is in a running match" % me)

	var v = ha.m
	v.save["settings"] = v.save.get("settings", {})
	v.save.settings["admin_token"] = {"payload": payload, "sig": sig}
	v.console_tile = ta
	v.toggle_console()
	var locked: Array = g.nations[me].get("unlocked", [])
	_ok(not ("rail" in locked), "the owner hasn't unlocked the Railgun on the server (%s)" % str(locked))
	v.run_console_cmd("god")
	_ok(g.con_on(me, "god") and not g.con_on(bob, "god"), "god is on for the owner's nation only")
	_ok(v.god_mode and v.is_avail(15), "the viewer mirrors it: every build shows as available")

	# troops and gold stay full on the server through losses and spending
	g.nations[me].troops = 10.0
	g.nations[me].gold = 0.0
	hs.step(1)
	_ok(g.nations[me].troops >= g.troop_cap(me) - 1.0, "troops back to the cap the next tick (%d / %d)" % [g.nations[me].troops, g.troop_cap(me)])
	_ok(g.nations[me].gold >= 999e6, "gold back to full")
	hs.step(3)
	_ok(ha.m.nations[ha.m.PLAYER].gold >= 999e6, "the viewer sees its gold full (%s)" % ha.m.nations[ha.m.PLAYER].gold)

	# a locked Arsenal item builds anyway (solo god does the same)
	var rail0 := _count(g, 15, me)
	var spot := -1
	for d in [3, -3, 3 * g.W, -3 * g.W, 6, -6]:
		if g.owner_map[ta + d] == me:
			spot = ta + d
			break
	ca.send_intent({"type": "build", "kind": "railgun", "tile": spot})
	hs.step(1)
	_ok(_count(g, 15, me) == rail0 + 1, "a Railgun the owner never unlocked builds under god")
	var gold_after: float = g.nations[me].gold
	hs.step(1)
	_ok(g.nations[me].gold >= 999e6 and gold_after > 0.0, "and the gold is full again")

	# a silo fires bomb after bomb with no cooldown
	v.run_console_cmd("spawn silo")
	_ok(_count(g, 5, me) >= 1, "a silo for the owner")
	hs.step(1)
	var et := -1
	for t in g.W * g.H:
		if g.owner_map[t] == bob:
			et = t
			break
	var m0: int = g.missiles.size()
	for _i in 3:
		ca.send_intent({"type": "nuke", "kind": "atom", "tile": et})
	hs.step(1)
	_ok(g.missiles.size() - m0 >= 3, "one silo launches 3 atom bombs back to back (%d)" % (g.missiles.size() - m0))

	# Bob (the host's PLAYER, no god) still pays and waits
	var bg0: float = g.nations[bob].gold
	g.nations[bob].gold = 0.0
	hs.step(1)
	_ok(g.nations[bob].gold < 1e6, "Bob gets no god gold")
	g.nations[bob].gold = bg0

	# reconnect: the viewer's HUD gets the toggle back with the snapshot
	host.transport_lost(1)
	clients[3] = ca
	ca.send = func(pkt: PackedByteArray) -> void: host.on_message(3, pkt)
	ca.resume()
	_ok(host.peers.has(3) and host.peers[3].nid == me, "the owner resumes the same nation")
	_ok(v.god_mode and g.con_on(me, "god"), "after a resume god is still on and the viewer shows it")
	host.peers[3].account = 7
	v.run_console_cmd("god")
	_ok(not g.con_on(me, "god") and not v.god_mode, "god again turns it off for both")
	g.nations[me].gold = 0.0
	hs.step(1)
	_ok(g.nations[me].gold < 1e6, "and the gold no longer refills")

	print("CONSOLE_GOD_ONLINE_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	AdminConsoleC.test_pub = ""
	for h in [hs, ha, hb]:
		h.m.queue_free()
	quit(fails)
