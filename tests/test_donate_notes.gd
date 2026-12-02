# Donations reach the receiver's notification feed (owner report 2026-12-02, "gold donos dont show up as notifications";
# upstream Sim.donate: "<name> sent you <n> troops", MSG_GOOD). Solo and over the in-process multiplayer pipe.
#   godot --headless --path . -s res://tests/test_donate_notes.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _has_note(m, part: String) -> bool:
	for n in m.notes:
		if str(n.text).contains(part):
			return true
	return false

func _texts(m) -> String:
	var out: Array[String] = []
	for n in m.notes:
		out.append(str(n.text))
	return " | ".join(out)

func _init() -> void:
	# --- solo: the player and an AI ally
	var so = load("res://sim/headless_sim.gd").new(self)
	await so.ready_async()
	so.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	await process_frame
	so.step(20)
	var g = so.m
	var me: int = int(g.PLAYER)
	var ai := 2
	for id in range(2, g.nations.size()):
		if int(g.nations[id].land) > 0:
			ai = id
			break
	g.form_alliance(me, ai)
	g.notes.clear()
	g.nations[ai].gold = 40000.0
	g.donate_gold(ai, me, 0.25)
	_ok(_has_note(g, "%s sent you %s gold" % [g.nations[ai].name, UITheme.fmt_num(10000.0)]), "solo: the player sees an ally's gold gift (%s)" % _texts(g))
	g.notes.clear()
	g.nations[ai].troops = 3000.0
	g.donate(ai, me, 0.5)
	_ok(_has_note(g, "%s sent you %s troops" % [g.nations[ai].name, UITheme.fmt_troops(1500.0)]), "solo: the player sees an ally's troop gift (%s)" % _texts(g))
	g.notes.clear()
	g.nations[me].gold = 2000.0
	g.donate_gold(me, ai, 0.25)
	_ok(float(g.nations[me].gold) == 2000.0 and _has_note(g, "Not enough gold to donate"), "solo: a gift under the floor says why instead of nothing (%s)" % _texts(g))
	var gg = g
	_ok(float(gg.GOLD_DONATE_MIN) == 1000.0, "the radial reads the sim's floor through the game node")
	g.notes.clear()
	g.nations[me]["don_cd"] = 0.0
	g.nations[me].troops = 50.0
	g.donate(me, ai, 1.0)
	_ok(float(g.nations[me].troops) == 0.0 and _has_note(g, "Donated %s troops" % UITheme.fmt_troops(50.0)), "solo: a small troop gift goes through, as upstream (%s)" % _texts(g))

	# --- multiplayer: two people on a host, allied
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async()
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
	var na: int = int(host.peers[1].nid)
	var nb: int = int(host.peers[2].nid)
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	var tb: int = hs.m._find_spawn_tile(hs.m.W / 4, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": tb})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(10)
	hs.m.form_alliance(na, nb)
	hs.step(5)
	ha.m.notes.clear(); hb.m.notes.clear()
	host.peers[1].note_budget = 6.0; host.peers[2].note_budget = 6.0
	hs.m.nations[na].gold = 40000.0
	ca.send_intent({"type": "donate_gold", "target": nb})
	_ok(float(hs.m.nations[nb].gold) >= 10000.0, "mp: the gold moved on the host")
	_ok(_has_note(hb.m, "Alice sent you %s gold" % UITheme.fmt_num(10000.0)), "mp: the receiver's viewer gets the gold line (%s)" % _texts(hb.m))
	_ok(_has_note(ha.m, "Donated %s gold to Bob" % UITheme.fmt_num(10000.0)), "mp: the sender's viewer gets its own line (%s)" % _texts(ha.m))
	hb.m.notes.clear()
	var tr: float = float(hs.m.nations[na].troops)
	ca.send_intent({"type": "donate", "target": nb, "troops": floorf(tr * 0.25)})
	_ok(_has_note(hb.m, "Alice sent you"), "mp: the receiver's viewer gets the troop line (%s)" % _texts(hb.m))
	print("donate notes: %d failures" % fails)
	quit(1 if fails else 0)
