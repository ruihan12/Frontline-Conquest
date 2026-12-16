# The crate opening show (client/ui/crate_opening.gd, upstream CrateOpening): land, idle until tapped, build, burst, the
# card flies out and flips, then WEAR IT / OPEN ANOTHER / DONE. One crate plays the show; the x10 pack keeps its card grid.
#   godot --headless --path . -s res://tests/test_crate_opening.gd
extends SceneTree

var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _until(cr, want: String, frames := 1500) -> bool:
	for _f in frames:
		await process_frame
		if cr.phase == want:
			return true
	return false

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	var cr = m.client.crates
	m.save.stars = 100000
	m.save.cosmetics.owned = {}
	cr.open()
	await process_frame
	cr._start_open(1)
	var op = cr._opening
	_ok(op != null and op.is_open and op.item_id != "", "one crate starts the show (%s)" % (op.item_id if op != null else "-"))
	op.pace = 0.1  # ten times faster
	_ok(await _until(op, "idle"), "the chest lands and waits to be tapped")
	var stars_before := int(m.save.stars)
	for _f in 20: await process_frame
	_ok(op.phase == "idle", "it never opens by itself")
	op._tap()
	_ok(await _until(op, "build"), "tapped: it builds up")
	_ok(await _until(op, "burst"), "the lid bursts open")
	_ok(await _until(op, "card"), "the card flies out")
	op._tap()
	_ok(await _until(op, "choose"), "the card flips and the choices come (%s)" % op.item_id)
	_ok(op._row.visible and op._wear_b.text == "WEAR IT" and op._again_b.visible, "WEAR IT and ANOTHER are there")
	_ok(op._name_l.text == str(CosmeticsRules.item(op.item_id).name), "the card names the item (%s)" % op._name_l.text)
	op._wear_b.pressed.emit()
	await process_frame
	var it = CosmeticsRules.item(op.item_id)
	_ok(str(m.save.cosmetics.get(it.kind, "")) == op.item_id and op._wear_b.text == "WEARING", "WEAR IT puts it on")
	var first: String = op.item_id
	op._again_b.pressed.emit()
	await process_frame
	_ok(op.is_open and op.item_id != first and op.phase != "choose", "ANOTHER opens the next crate (%s)" % op.item_id)
	_ok(int(m.save.stars) <= stars_before - CosmeticsRules.CRATE_COST, "and costs its price")
	op.close()
	_ok(not op.is_open and not op.visible, "DONE closes it")
	# the x10 pack: the same show, a card for each of the ten items, a tap for the next
	m.save.stars = 400000
	m.save.cosmetics.owned = {}
	cr._start_open(10)
	_ok(op.is_open and op.pack_n == 10 and op._queue.size() == 10, "the x10 pack plays the same show with ten cards")
	op.pace = 0.1
	_ok(await _until(op, "idle"), "the pack's chest lands and waits")
	op._tap()
	var seen := {}
	for i in 10:
		_ok(await _until(op, "card"), "card %d flies out" % (i + 1))
		op._tap()
		seen[op.item_id] = true
		if i < 9:
			_ok(await _until(op, "next"), "card %d shown, waiting for a tap" % (i + 1))
			op._tap()
	_ok(await _until(op, "choose"), "the last card brings the choices")
	_ok(seen.size() == 10, "ten different items were shown (%d)" % seen.size())
	_ok(op._again_b.text.begins_with("ANOTHER ×10"), "ANOTHER is another x10 (%s)" % op._again_b.text)
	op.close()
	print("CRATE_OPENING_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails > 0 else 0)
