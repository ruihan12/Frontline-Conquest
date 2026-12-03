# Other people's map names online (owner 2026-12-02, "why are other player names not bold"): every viewer
# draws another person's name black (upstream NameLayer shade_of: humans 0, nations 0.3, tribes 0.4),
# also in the waiting room and the spawn phase. The client GameState kept its owner list per sim tick,
# and the tick doesn't move before the match, so a seat that was still "(open)" when the viewer first
# read it stayed a tribe (0.4 grey) until play began, while its name had already changed.
#   godot --headless --path . -s res://tests/test_net_name_kinds.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _id_named(m, nm: String) -> int:
	for id in range(1, m.nations.size()):
		if str(m.nations[id].name) == nm:
			return id
	return -1

func _shade(st: RWGameState, id: int) -> float:
	var o = st.get_owner(id)
	return NameLayer.shade_of(int(o.kind) if o != null else Defs.KIND_NATION)

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.start_match(0, 0, 8, 1)
	_ok(host.lobby, "the match opens in the waiting room")
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = ca
	clients[2] = cb
	ca.join("Alice")
	# Alice's screen reads every owner before Bob is in (his seat is an "(open)" one)
	var sa := RWGameState.new(ha.m)
	sa.owners()
	cb.join("Bob")
	var sb := RWGameState.new(hb.m)
	var bob_a := _id_named(ha.m, "Bob")
	var alice_b := _id_named(hb.m, "Alice")
	_ok(bob_a > 0 and alice_b > 0, "each viewer lists the other person")
	_ok(_shade(sa, bob_a) == 0.0, "waiting room: Alice draws Bob's name black (%.1f)" % _shade(sa, bob_a))
	_ok(_shade(sb, alice_b) == 0.0, "waiting room: Bob draws Alice's name black (%.1f)" % _shade(sb, alice_b))
	_ok(_shade(sa, 1) == 0.0 and _shade(sb, 1) == 0.0, "each draws their own name black")
	_ok(str(sa.get_owner(bob_a).name) == "Bob", "Alice's owner list has Bob's name (%s)" % str(sa.get_owner(bob_a).name))
	# the spawn phase
	ca.send_vote(true); cb.send_vote(true)
	host.frame(Host.VOTE_START_SECS + 1.0)
	_ok(not host.lobby and hs.m.state == "pick", "the spawn phase is on")
	ca.send_intent({"type": "spawn", "tile": hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)})
	cb.send_intent({"type": "spawn", "tile": hs.m._find_spawn_tile(hs.m.W / 4, hs.m.H / 2)})
	hs.step(3)
	_ok(_shade(sa, bob_a) == 0.0 and _shade(sb, alice_b) == 0.0, "spawn phase: both draw the other's name black")
	# a nation and a tribe keep upstream's greys
	var nat := -1
	var tri := -1
	for id in range(2, ha.m.nations.size()):
		var k: int = ha.m.kind_of(id)
		if k == SimRules.KIND_NATION and nat < 0: nat = id
		if k == SimRules.KIND_TRIBE and tri < 0 and bool(ha.m.nations[id].alive): tri = id
	_ok(nat < 0 or is_equal_approx(_shade(sa, nat), NameLayer.SHADE_NATION), "a nation's name is 0.3 grey")
	_ok(tri < 0 or is_equal_approx(_shade(sa, tri), NameLayer.SHADE_BOT), "a tribe's name is 0.4 grey")
	print("NET_NAME_KINDS_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	hs.m.queue_free(); ha.m.queue_free(); hb.m.queue_free()
	quit(fails)
