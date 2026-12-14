# Title menu (owner 2026-12-02: "Left to help" and "Add it under party"):
#  - the dock's Account button sits left of the help button
#  - the party panel's HOST / JOIN BY ADDRESS row: closed at first, opens the address field, JOIN asks for the
#    address, CANCEL while connecting, Host on this PC (desktop builds); wired to net/net_lobby_model.gd, so a
#    join by address really connects (ENet for host:port, WebSocket for ws:// / wss://) and CANCEL drops it
#   godot --headless --path . -s res://tests/test_party_address.gd
extends SceneTree

var fails := 0


func _ok(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	create_timer(30).timeout.connect(func() -> void:
		print("PARTY_ADDRESS FAIL timeout")
		quit(1))
	_run.call_deferred()


func _run() -> void:
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	await process_frame
	await process_frame
	var title: TitleScreen = m.client.title
	# Account left of help, both in the dock's first row after PLAY SOLO
	var row: Node = title._help.get_parent()
	_ok(title._account_btn.get_parent() == row, "Account and help share the dock row")
	_ok(title._account_btn.get_index() + 1 == title._help.get_index(), "Account sits just left of help (%d, %d)" % [title._account_btn.get_index(), title._help.get_index()])
	_ok(title._solo.get_index() < title._account_btn.get_index(), "PLAY SOLO stays first")

	var p: PartyPanel = title.party
	p.bind(PartyModel.new("You"))
	await process_frame
	_ok(p._addr_toggle != null and p._addr_toggle.visible, "the row is in the party panel")
	_ok(p._addr_toggle.text == "HOST / JOIN BY ADDRESS", "desktop label (%s)" % p._addr_toggle.text)
	_ok(not p._addr_box.visible, "closed at first")
	var h0 := p._panel.get_combined_minimum_size().y
	p._addr_toggle.pressed.emit()
	await process_frame
	_ok(p.addr_open and p._addr_box.visible and p._addr_toggle.button_pressed, "the row opens the address section")
	_ok(p._panel.get_combined_minimum_size().y > h0, "the panel grows to fit it")
	_ok(p._host_btn.visible and not p._host_btn.disabled, "Host on this PC (desktop build)")
	_ok(p.host_pc.get_connections().size() > 0, "Host is wired to the lobby model")
	_ok(p.join_address.get_connections().size() > 0 and p.cancel_join.get_connections().size() > 0, "join and cancel are wired")

	# an empty field asks for nothing
	var asked: Array = []
	p.join_address.connect(func(a: String) -> void: asked.append(a))
	p._addr_join.pressed.emit()
	_ok(asked.is_empty() and not p.addr_busy, "empty field: nothing")

	# host:port connects over ENet; CANCEL drops it
	p._addr_edit.text = "127.0.0.1:1"
	p._addr_join.pressed.emit()
	await process_frame
	_ok(asked == ["127.0.0.1:1"], "JOIN asks for the typed address")
	_ok(p.addr_busy and p._addr_join.text == "CANCEL" and p._addr_status.text == "Connecting…" and not p._addr_edit.editable, "connecting: CANCEL, status, field locked")
	var node: Node = m.get_node_or_null("MPNode")
	_ok(node != null and node.role == "client" and node._ws_url == "", "a client connection over ENet")
	p._addr_join.pressed.emit()
	await process_frame
	await process_frame
	_ok(not p.addr_busy and p._addr_join.text == "JOIN" and p._addr_edit.editable, "CANCEL ends it")
	_ok(m.get_node_or_null("MPNode") == null, "and drops the connection")

	# ws:// connects over WebSocket
	p._addr_edit.text = "ws://127.0.0.1:9/ws"
	p._addr_join.pressed.emit()
	await process_frame
	node = m.get_node_or_null("MPNode")
	_ok(node != null and node._ws_url == "ws://127.0.0.1:9/ws", "ws:// uses WebSocket")
	p._addr_join.pressed.emit()
	await process_frame
	await process_frame
	_ok(not p.addr_busy and m.get_node_or_null("MPNode") == null, "CANCEL again")

	# HOW HOSTING WORKS (owner 2026-12-14): the help overlay, scrolled to its hosting section
	var hud = m.client
	_ok(p._help_btn != null and p._help_btn.is_visible_in_tree(), "HOW HOSTING WORKS is in the address section")
	p._help_btn.pressed.emit()
	for _i in 4: await process_frame
	_ok(hud.help.is_open and hud.help.visible, "it opens the help overlay")
	var card: Control = hud.help._cards.get("hosting")
	_ok(card != null and hud.help._scroll.scroll_vertical > 0, "scrolled to the hosting card (%d)" % (hud.help._scroll.scroll_vertical if hud.help._scroll else -1))
	var cy: float = card.global_position.y - hud.help._scroll.global_position.y if card else -1.0
	_ok(cy >= 0.0 and cy < 40.0, "the card sits at the top of the view (%.0f px)" % cy)
	hud.help.close()
	for _i in 2: await process_frame

	p._addr_toggle.pressed.emit()
	await process_frame
	_ok(not p._addr_box.visible, "the row closes it again")

	# Host on this PC really hosts (ENet, port 8070) and starts the match on this PC
	p._addr_toggle.pressed.emit()
	p._host_btn.pressed.emit()
	for i in 30:
		await process_frame
	node = m.get_node_or_null("MPNode")
	_ok(node != null and node.role == "server" and node.local_player, "HOST ON THIS PC hosts a match")
	_ok(not title.visible or title.modulate.a < 1.0, "the title gives way to the match")
	print("PARTY_ADDRESS ", "PASS" if fails == 0 else "FAIL %d" % fails)
	quit(0 if fails == 0 else 1)
