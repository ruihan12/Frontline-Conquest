# Guests without a numbered identity get "Guest_NNNN" from the match server (net/mp_host.gd _guest_number), and the
# waiting room lists the same name the nation carries in the match (owner request 2026-12-02, "show guest numbers").
#   godot --headless --path . -s res://tests/test_guest_numbers.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	var hb = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void:
		if clients.has(peer):
			clients[peer].on_message(pkt))
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = ca
	clients[2] = cb
	var re := RegEx.create_from_string("^Guest_[A-Z2-9]{5}$")
	ca.join("Guest")
	cb.join("Guest")
	var na := str(host.peers[1].name)
	var nb := str(host.peers[2].name)
	_ok(re.search(na) != null and re.search(nb) != null, "two bare guests are numbered (%s, %s)" % [na, nb])
	_ok(na != nb, "their numbers differ")
	host.join(3, "")
	host.join(4, "Player")
	_ok(re.search(str(host.peers[3].name)) != null and re.search(str(host.peers[4].name)) != null,
		"an empty name and the default Player are numbered too (%s, %s)" % [host.peers[3].name, host.peers[4].name])
	host.join(5, "Alice")
	_ok(str(host.peers[5].name) == "Alice", "a real name stays as it is")
	host.join(6, "Guest_0042")
	_ok(str(host.peers[6].name) == "Guest_0042", "an account guest keeps its own number")
	host.join(7, "Guest_0042")
	_ok(re.search(str(host.peers[7].name)) != null and str(host.peers[7].name) != "Guest_0042", "a second Guest_0042 in the room gets a fresh number (%s)" % host.peers[7].name)
	var seen := {}
	for p in host.peers.values():
		seen[str(p.name)] = true
	_ok(seen.size() == host.peers.size(), "every name in the room is different")
	var listed: Array = ha.m.net_lobby.get("names", [])
	_ok(listed.has(na) and listed.has(nb) and not listed.has("Guest"), "the waiting room lists the numbers: %s" % ", ".join(listed))
	_ok(str(hs.m.nations[int(host.peers[1].nid)].name) == na, "the nation (name tag, leaderboard) has the same name")
	var mine: int = int(ha.m.PLAYER)
	_ok(str(ha.m.nations[mine].name) == na, "the guest's own viewer sees its number (%s)" % ha.m.nations[mine].name)
	print("guest numbers: %d failures" % fails)
	quit(1 if fails else 0)
