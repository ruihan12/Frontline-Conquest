# Opening-show screenshots: xvfb-run -a -s "-screen 0 1456x760x24" godot --path . --resolution 1456x760 --script tests/crate_opening_shot.gd -- --out=DIR
extends SceneTree
func _initialize() -> void:
	var out := "/tmp/shot"
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--out="): out = a.substr(6)
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	for _f in 10: await process_frame
	m.shots_dir = out
	if m.client.title != null: m.client.title.finish_show()
	for _f in 40: await process_frame
	m.save.stars = 400000
	m.save.cosmetics.owned = {}
	var cr = m.client.crates
	cr.open()
	for _f in 20: await process_frame
	cr._start_open(1)
	var op = cr._opening
	var n := 0
	var last := ""
	var tapped := false
	var t0 := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < 14000 and op.phase != "choose":
		await process_frame
		var ph: String = op.phase
		if ph == "idle" and not tapped and op._t > 2.2:
			op._tap(); tapped = true
		if ph != last or (Time.get_ticks_msec() - t0) % 900 < 30:
			if n < 14:
				m._shot("c_%02d_%s.png" % [n, ph]); n += 1
			last = ph
	for _f in 40: await process_frame
	m._shot("c_99_choose.png")
	print("CRATE_OPENING_SHOT done ", n)
	quit(0)
