# godot --headless --path . -s tests/test_progress_sync.gd
extends SceneTree

const Sync := preload("res://net/progress_sync.gd")

class Main extends Node:
	var save := {"settings": {"session_token": "tok", "api_base": "https://x.test/v1"}, "stars": 7,
		"cosmetics": {"owned": {"a": true}, "skin": "a", "flag": "", "opened": 0, "last": ""}, "stats": {"wins": 1}, "unlocked": ["mega", "reinf"]}
	var writes := 0
	func write_save_file() -> void:
		writes += 1

var fails := 0
var server_data = {}
var user := "Commander_1"
var puts: Array = []


func _check(c: bool, label: String) -> void:
	if not c:
		fails += 1
		print("FAIL " + label)


func _reply(data: Dictionary, status := 200) -> Array:
	return [HTTPRequest.RESULT_SUCCESS, status, JSON.stringify(data).to_utf8_buffer()]


func _transport(url: String, _h: PackedStringArray, method: int, body: String) -> Array:
	await process_frame
	if url.ends_with("/me"):
		return _reply({"username": user})
	if url.ends_with("/admin/token"):
		return _reply({}, 403)
	if url.ends_with("/progress"):
		if method == HTTPClient.METHOD_PUT:
			server_data = JSON.parse_string(body).data
			puts.append(server_data)
			return _reply({"ok": true})
		return _reply({"data": server_data})
	return _reply({}, 404)


func _init() -> void:
	var m := Main.new()
	root.add_child(m)
	var s := Sync.new()
	m.add_child(s)
	s.setup(m, _transport)

	# server empty: baseline pushed, local kept
	await s.pull()
	_check(m.save.stars == 7, "empty server keeps local stars")
	await s.flush()
	_check(puts.size() == 1 and puts[0].stars == 7, "baseline pushed")
	_check(m.save.settings.progress_owner == "Commander_1", "owner set")

	# change + push
	m.save.stars = 20
	s.mark_dirty()
	await s.flush()
	_check(server_data.stars == 20, "change pushed")

	# server copy wins on login
	server_data = {"stars": 500, "unlocked": ["mega"], "cosmetics": {"owned": {"z": true}}, "stats": {"wins": 9}}
	await s.pull()
	_check(m.save.stars == 500, "server stars win")
	_check(m.save.unlocked == ["mega"], "server unlocks taken as they are (nothing owned by default since 2026-12-06)")
	_check(m.save.cosmetics.owned.has("z") and m.save.cosmetics.has("skin"), "cosmetics merged with defaults")

	# logout resets
	m.save.settings.erase("session_token")
	s.on_logout()
	_check(m.save.stars == 0 and not m.save.settings.has("progress_owner"), "logout resets progress")
	_check(m.save.unlocked.is_empty(), "a fresh guest owns no Arsenal item")

	# other account's local progress is not inherited
	m.save.settings["session_token"] = "t2"
	m.save.settings["progress_owner"] = "Someone"
	m.save.stars = 99
	server_data = {}
	user = "Other"
	await s.pull()
	_check(m.save.stars == 0, "foreign local progress reset")

	# guest: no sync
	var m2 := Main.new()
	m2.save.settings = {"session_token": "g", "guest_session": true}
	root.add_child(m2)
	var s2 := Sync.new()
	m2.add_child(s2)
	s2.setup(m2, _transport)
	var before := puts.size()
	await s2.pull()
	m2.save.stars = 5
	s2.mark_dirty()
	await s2.flush()
	_check(puts.size() == before and m2.save.stars == 5, "guest never syncs")

	# a server with a wallet: Stars and unlocks are the server's, changed by operations only
	await _wallet_part()

	print("progress sync: %d failures" % fails)
	quit(1 if fails else 0)


# ---- server-held wallet ----
var w_stars := 1000
var w_unlocked := ["mega", "reinf"]
var w_solo := 0
var w_seen := {}
var w_offline := false
var w_ops := 0
var w_puts: Array = []


func _wallet_view() -> Dictionary:
	return {"stars": w_stars, "unlocked": w_unlocked.duplicate(), "solo_left": 25000 - w_solo}


func _wallet_transport(url: String, _h: PackedStringArray, method: int, body: String) -> Array:
	await process_frame
	if w_offline:
		return [HTTPRequest.RESULT_CANT_CONNECT, 0, PackedByteArray()]
	if url.ends_with("/me"):
		return _reply({"username": "Wallet_1"})
	if url.ends_with("/admin/token"):
		return _reply({}, 403)
	if url.ends_with("/progress"):
		if method == HTTPClient.METHOD_PUT:
			w_puts.append(JSON.parse_string(body).data)
			return _reply({"ok": true})
		return _reply({"data": {"stars": w_stars, "unlocked": w_unlocked, "cosmetics": {"owned": {}}}, "wallet": _wallet_view()})
	if url.ends_with("/wallet"):
		if method == HTTPClient.METHOD_GET:
			return _reply(_wallet_view())
		var o: Dictionary = JSON.parse_string(body)
		if w_seen.has(o.op_id):
			return _reply(_wallet_view().merged({"result": w_seen[o.op_id], "repeat": true}))
		w_ops += 1
		var res := {"op": o.op, "ok": false}
		if o.op == "solo":
			var got := mini(int(o.stars), 25000 - w_solo)
			w_stars += got; w_solo += got
			res.merge({"ok": true, "credited": got, "asked": int(o.stars)}, true)
		elif o.op == "buy":
			var cost := {"reload": 10000, "rail": 500000}.get(str(o.id), -1) as int
			if cost >= 0 and w_stars >= cost and not w_unlocked.has(o.id):
				w_stars -= cost; w_unlocked.append(o.id); res.ok = true
		w_seen[o.op_id] = res
		return _reply(_wallet_view().merged({"result": res}))
	return _reply({}, 404)


func _wallet_part() -> void:
	var m := Main.new()
	m.save.settings = {"session_token": "w1", "api_base": "https://x.test/v1"}
	m.save.stars = 999999  # a doctored local save
	root.add_child(m)
	var s := Sync.new()
	m.add_child(s)
	s.setup(m, _wallet_transport)
	var results: Array = []
	s.wallet_changed.connect(func(r: Dictionary) -> void: results.append(r))
	await s.pull()
	_check(m.save.stars == 1000, "wallet: the server's Stars replace a doctored local number (%d)" % m.save.stars)
	await s.flush()
	_check(not w_puts.is_empty() and not w_puts[-1].has("stars") and not w_puts[-1].has("unlocked"), "wallet: Stars and unlocks are not pushed with the progress")
	# a solo match pays 30,000: the server caps the day at 25,000
	m.save.stars += 30000
	s.wallet_op({"op": "solo", "stars": 30000})
	for i in 10: await process_frame
	_check(m.save.stars == 26000 and results.size() == 1 and int(results[0].credited) == 25000, "wallet: solo Stars capped (%d)" % m.save.stars)
	# a buy the server refuses (too expensive) is taken back
	m.save.unlocked.append("rail")
	s.wallet_op({"op": "buy", "id": "rail"})
	for i in 10: await process_frame
	_check(not m.save.unlocked.has("rail") and m.save.stars == 26000, "wallet: a refused buy is undone")
	# offline: the operation waits in the save and goes once the server answers
	w_offline = true
	m.save.unlocked.append("reload"); m.save.stars -= 10000
	s.wallet_op({"op": "buy", "id": "reload"})
	for i in 10: await process_frame
	_check((m.save.wallet_q as Array).size() == 1 and m.save.unlocked.has("reload"), "wallet: offline buy waits in the save")
	w_offline = false
	var ops0 := w_ops
	await s.flush()
	for i in 10: await process_frame
	_check(w_ops == ops0 + 1 and (m.save.wallet_q as Array).is_empty() and m.save.unlocked.has("reload") and m.save.stars == 16000, "wallet: it goes through once back online (%d)" % m.save.stars)
	# after an online match the wallet is read again
	w_stars += 4000
	await s.refresh_wallet()
	_check(m.save.stars == 20000, "wallet: refresh after an online match")
	# a gift from the owner console changes the server's wallet while this player is just sitting there
	w_stars += 500
	s._process(31.0)
	for i in 10: await process_frame
	_check(m.save.stars == 20500, "wallet: an outside change shows within half a minute (%d)" % m.save.stars)
	w_stars += 100
	s._notification(Node.NOTIFICATION_WM_WINDOW_FOCUS_IN)
	s._process(0.1)
	for i in 10: await process_frame
	_check(m.save.stars == 20600, "wallet: and at once when the player comes back to the tab (%d)" % m.save.stars)
