# Quick chat (owner request 2026-12-07): presets only, allies or everybody, a rate limit, pings, bad input.
#   godot --headless --path . -s res://tests/test_quick_chat.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
var failures := 0
var inbox := {}  # peer -> [event dicts]


func check(ok: bool, description: String) -> void:
	print(("ok   " if ok else "FAIL ") + description)
	if not ok:
		failures += 1


func _qchats(peer: int) -> Array:
	return inbox.get(peer, []).filter(func(e: Dictionary) -> bool: return e.get("type", "") == "qchat")


func _init() -> void:
	var sim = load("res://sim/headless_sim.gd").new(self)
	await sim.ready_async()
	var game = sim.m
	var host := Host.new(game, func(peer: int, packet: PackedByteArray) -> void:
		if packet.size() > 1 and packet[0] == Host.S_EVENT:
			var ev = bytes_to_var(packet.slice(1))
			if ev is Dictionary:
				if not inbox.has(peer):
					inbox[peer] = []
				inbox[peer].append(ev))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var a := host.join(10, "Alice", 1)
	var b := host.join(20, "Bob", 2)
	var c := host.join(30, "Carol", 3)
	game.state = "play"
	game.form_alliance(a, b)
	check(QuickChat.PHRASES.size() == 16 and QuickChat.valid(0) and QuickChat.valid(15) and not QuickChat.valid(16) and not QuickChat.valid(-1) and not QuickChat.valid("x"), "16 preset phrases; ids outside them are invalid")
	# an ally-only phrase with a ping: the sender and the ally hear it, the third player does not
	var tile: int = game._find_spawn_tile(game.W / 2, game.H / 2)
	host.on_message(10, Host._pack(Host.C_QCHAT, {"id": 0, "tile": tile}))
	check(_qchats(10).size() == 1 and _qchats(20).size() == 1 and _qchats(30).is_empty(), "Help! goes to the sender and the ally only")
	var got: Dictionary = _qchats(20)[0] if _qchats(20).size() > 0 else {}
	check(int(got.get("id", -1)) == 0 and int(got.get("tile", -2)) == tile and int(got.get("actor", 0)) > 0, "the ally gets the phrase id, the ping tile and the sender")
	# an `all` phrase reaches everybody
	host.on_message(10, Host._pack(Host.C_QCHAT, {"id": 9, "tile": tile}))
	check(_qchats(20).size() == 2 and _qchats(30).size() == 1, "Thanks goes to everybody")
	check(int(_qchats(30)[0].get("tile", 0)) == -1, "a phrase that doesn't ping carries no tile")
	# the rate limit: a burst of 3, then it waits
	host.on_message(10, Host._pack(Host.C_QCHAT, {"id": 1, "tile": tile}))
	var before := _qchats(10).size()
	host.on_message(10, Host._pack(Host.C_QCHAT, {"id": 1, "tile": tile}))
	check(_qchats(10).size() == before, "past the burst of 3 the next phrase is dropped")
	# nothing else gets through
	host.on_message(20, Host._pack(Host.C_QCHAT, {"id": 99}))
	host.on_message(20, Host._pack(Host.C_QCHAT, {"id": "Help!"}))
	host.on_message(20, Host._pack(Host.C_QCHAT, {"id": 9, "tile": 99999999999}))
	check(_qchats(30).size() == 2, "bad ids are ignored; a valid phrase with a huge tile still goes out (Carol has 2)")
	var last: Dictionary = _qchats(30)[_qchats(30).size() - 1]
	check(int(last.get("tile", 0)) == -1, "a tile outside the map is not forwarded")
	var seen := _qchats(10).size()
	host.on_message(999, Host._pack(Host.C_QCHAT, {"id": 9}))
	check(_qchats(10).size() == seen and _qchats(30).size() == 2, "a stranger's packet does nothing")
	print("QUICK_CHAT ", "PASS" if failures == 0 else "FAIL")
	quit(0 if failures == 0 else 1)
