# The owner console's stars edit says whether the server took it (owner 2026-12-03: edits never reached the VM).
#   godot --headless --path . -s res://tests/test_console_wallet.gd
extends SceneTree


func _init() -> void:
	var h = load("res://sim/headless_sim.gd").new(self)
	await h.ready_async()
	var m = h.m
	var fails := 0
	m.progress_sync = null
	var log := RichTextLabel.new()
	root.add_child(log)
	m.console_log = log
	m.run_console_cmd("stars 5")
	if int(m.save.stars) != 5 or not log.get_parsed_text().contains("Not signed in"):
		fails += 1
	m._cons_wallet_saved({"op": "admin", "stars": 12345})
	m._cons_wallet_failed(403)
	var text := log.get_parsed_text()
	if not text.contains("Server saved") or not text.contains("not an admin"):
		fails += 1
	var P = load("res://net/progress_sync.gd")
	var p = P.new()
	if not p.has_signal("admin_failed"):
		fails += 1
	p.free()
	print("CONSOLE_WALLET_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails > 0 else 0)
