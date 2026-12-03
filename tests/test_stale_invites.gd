# The invite list shows only the newest connection of one browser / account (net/party_service.gd _stale).
extends SceneTree

var got := {}


func _initialize() -> void:
	var svc = load("res://net/party_service.gd").new(func(peer: int, t: int, d: Variant) -> void:
		if t == 13: got[peer] = d.players.map(func(p) -> String: return p.name))
	svc.on_message(1, {"op": "hello", "name": "Viewer", "dev": "v"})
	svc.on_message(2, {"op": "hello", "name": "", "dev": "aaa"})
	var guest: String = svc.peers[2].name
	var ok: bool = RegEx.create_from_string("^Guest_[A-Z2-9]{5}$").search(guest) != null and got[1] == [guest]
	svc.on_message(3, {"op": "hello", "name": "henry9149", "dev": "aaa"})  # same browser, now logged in
	ok = ok and got[1] == ["henry9149"] and not got[3].has(guest)
	svc.on_message(4, {"op": "hello", "name": "henry9149", "dev": "bbb"})  # same account elsewhere
	ok = ok and got[1] == ["henry9149"]
	svc.peer_left(4)
	ok = ok and got[1] == ["henry9149"]
	svc.peer_left(3)
	ok = ok and got[1] == [guest]  # the older tab is the only one left again
	print("STALE_INVITES_TEST ", "PASS" if ok else "FAIL %s" % str(got))
	quit(0 if ok else 1)
