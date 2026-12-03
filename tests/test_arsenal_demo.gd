# The Arsenal's gameplay previews, as upstream UI/ArsenalDemo.luau (owner request 2026-11-28 "animated Arsenal
# previews like upstream"): each item's scene builds on its map piece and plays its loop (the numbers it shows are
# upstream's), and the Arsenal's detail shows it with the render as a sticker in the corner.
#   godot --headless --path . -s res://tests/test_arsenal_demo.gd
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _vis(d: ArsenalDemo) -> int:
	var n := 0
	for g in d._parts:
		if g.vis:
			n += 1
	return n


func _run() -> void:
	await process_frame
	var host := Control.new()
	root.add_child(host)
	var pv := Vector2(470, 228)
	_check(ArsenalDemo.make("nope", pv) == null, "an item with no scene has no demo")
	var atlas: Texture2D = load(ArsenalDemo.MAPS_PATH)
	_check(atlas != null and atlas.get_size() == Vector2(980, 368), "the map atlas is upstream's size (980x368)")
	for key in ArsenalDemo.KEYS:
		var d := ArsenalDemo.make(key, pv)
		host.add_child(d)
		_check(d != null and d.has_map(), "%s: builds on its map piece" % key)
		var counts := {}
		for i in 43:
			d.step(i * 0.1)
			counts[_vis(d)] = true
		_check(counts.size() >= 3, "%s: its scene changes through the loop (%d different frames)" % [key, counts.size()])
		var r: Rect2 = d._map_atlas.region
		_check(r.size.x <= 192.0 and r.size.y <= 88.0 and r.size.x / r.size.y > 2.0, "%s: the map window keeps the scene's shape (%s)" % [key, str(r.size)])
	# mega: the city goes with the hit, the troops drop by upstream's 26.4K
	var mega := ArsenalDemo.make("mega", pv)
	host.add_child(mega)
	mega.step(1.0)
	_check(mega.p.city.vis and mega.p.troops.text == "48.0K", "mega: before the hit the city stands, 48.0K troops")
	_check(mega.p.missile.vis and mega.p.reticle.vis, "mega: the missile flies under the reticle")
	mega.step(2.0)
	_check(not mega.p.city.vis and mega.p.troops.text == "21.6K", "mega: after it the city is gone, 21.6K (%s)" % mega.p.troops.text)
	_check(mega.p.cloud.vis, "mega: the mushroom cloud rises")
	mega.step(1.55)
	_check(mega._off != Vector2.ZERO, "mega: the scene shakes at the hit")
	mega.step(4.19)
	_check(mega.p.troops.text == "21.6K", "mega: the loop ends on the loss")
	mega.step(4.2)
	_check(mega.p.troops.text == "48.0K" and mega.p.city.vis, "mega: and starts over")
	# reinforce: three drops, +2.0K each, and the border advances through the frames
	var rein := ArsenalDemo.make("reinforce", pv)
	host.add_child(rein)
	rein.step(0.5)
	_check(rein.p.mine_label.text == "18.0K" and int(rein.p.map_frame) == 1, "reinforce: 18.0K before the drops, first frame")
	rein.step(1.5)
	_check(rein.p.mine_label.text == "24.0K", "reinforce: 24.0K after three drops (%s)" % rein.p.mine_label.text)
	rein.step(3.5)
	_check(int(rein.p.map_frame) == 9, "reinforce: the border has advanced to the last frame (%d)" % int(rein.p.map_frame))
	_check(rein.p.troops.text == "42.6K", "reinforce: the nation lost 5.4K (%s)" % rein.p.troops.text)
	# stars2x: the payout doubles under the stamp
	var st := ArsenalDemo.make("stars2x", pv)
	host.add_child(st)
	st.step(1.0)
	_check(st.p.pay.text == "+1,440" and not st.p.stamp.vis, "stars2x: +1,440 before the stamp")
	st.step(2.5)
	_check(st.p.pay.text == "+2,880" and st.p.stamp.vis, "stars2x: +2,880 with the 2X stamp (%s)" % st.p.pay.text)
	# reload2x: the rapid silo fires twice for the normal one's once
	var rl := ArsenalDemo.make("reload2x", pv)
	host.add_child(rl)
	_check(is_equal_approx(rl.loop, 5.6), "reload2x: its loop is 5.6 s")
	var shots := [0, 0]
	var was := [false, false]
	for i in 56:
		rl.step(i * 0.1)
		for j in 2:
			var on: bool = rl.p.rows[j].shot.vis
			if on and not was[j]:
				shots[j] += 1
			was[j] = on
	_check(shots[0] == 2 and shots[1] == 4, "reload2x: 2 normal shots and 4 rapid ones a loop (%s)" % str(shots))
	# artillery: four shells, each 2.88 % of what is left
	var art := ArsenalDemo.make("artillery", pv)
	host.add_child(art)
	art.step(4.0)
	_check(art.p.troops.text == "42.7K", "artillery: four shells take 48.0K to 42.7K (%s)" % art.p.troops.text)
	# railgun: one shot, 1.92K
	var rg := ArsenalDemo.make("railgun", pv)
	host.add_child(rg)
	rg.step(1.4)
	_check(rg.p.beam.vis and rg.p.troops.text == "46.1K", "railgun: the beam crosses, 46.1K (%s)" % rg.p.troops.text)
	# the Arsenal's detail: the demo plays in the preview, the render a sticker in the top left corner
	var ui = load("res://client/ui/arsenal.gd")
	var src: String = ui.source_code
	_check(src.find("ArsenalDemo.make(") >= 0, "the Arsenal's detail makes the demo")
	_check(src.find("Vector2(8.0, 6.0) if demo != null") >= 0 and src.find("0.36 if demo != null") >= 0 and src.find("0.28 if demo != null") >= 0, "the sticker sits at the corner, 0.36 of the height, 0.28 of the width at most")
	print("ARSENAL_DEMO_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails else 0)
