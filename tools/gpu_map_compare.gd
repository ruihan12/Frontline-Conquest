# Draws the same World state with the CPU painter and with the territory shader (client/map/gpu_map.gd) and
# compares the screen pixels. Needs a real renderer:
#   xvfb-run -s "-screen 0 1600x900x24" godot --path . --rendering-driver opengl3 -s tools/gpu_map_compare.gd -- [--out=DIR]
extends SceneTree

var m
var out := "user://gpu_compare"


func _initialize() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--out="): out = a.substr(6)
	DirAccess.make_dir_recursive_absolute(out)
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	m = hs.m
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 40, 5e8)
	m.peace = 0.0
	hs.step(900)
	m.sim_paused = true
	var W: int = m.W
	var H: int = m.H
	# a fallout patch on neutral land and on owned land
	var fx := W / 2 - 40
	var fy := H / 2
	for y in range(fy, fy + 30):
		for x in range(fx, fx + 30):
			var i: int = y * W + x
			if m.owner_map[i] >= 0:
				if m.owner_map[i] > 0: m._set_owner(i, 0)
				m.fallout[i] = 1; m.fallout_list[i] = true
				m._repaint(i)
	# an alliance between the two biggest neighbours of the player, and a hover on a small nation
	var big: Array = []
	for id in range(2, m.nations.size()):
		if m.nations[id].alive and m.nations[id].land > 0: big.append(id)
	big.sort_custom(func(a, b): return m.nations[a].land > m.nations[b].land)
	var a1: int = big[0]
	var a2: int = big[1]
	m.allies[m._akey(a1, a2)] = 1 << 30
	m.allies[m._akey(m.PLAYER, a1)] = 1 << 30
	var small: int = big[big.size() / 2]
	# skins on several owners at once (the GPU atlas): the player's from the Locker, two others' as a join gives them
	var skins: Array = CosmeticsRules.all().filter(func(it) -> bool: return it.kind == "skin")
	m.save.cosmetics.skin = str(skins[0].id)
	m.nations[a1]["cskin"] = str(skins[1].id)
	m.nations[small]["cskin"] = str(skins[skins.size() - 1].id)
	for c in m.get_children():
		if c is CanvasLayer: c.visible = false
	var shots := [[m.PLAYER, 3.0], [m.PLAYER, 2.37], [m.PLAYER, 1.0], [m.PLAYER, 0.45], [a1, 1.6], [small, 4.0], [-1, 5.0]]
	var res := {}
	var lite_only := "--lite-only" in OS.get_cmdline_user_args()
	for mode in (["gpu", "lite"] if lite_only else ["cpu", "gpu"]):
		m.map_force_cpu = mode == "cpu"
		m.gpu_map.set_lite(mode == "lite")
		m._redraw_all()
		print("mode ", mode, " gpu_on=", m._gpu_on())
		for k in shots.size():
			var who: int = shots[k][0]
			var z: float = shots[k][1]
			var ctr: Vector2
			if who == -1: ctr = Vector2(fx + 15, fy + 15) * m.TS
			else:
				var bb: Rect2i = m.nations[who].bb
				ctr = Vector2(bb.position + bb.size / 2) * m.TS
			m.cam.position = ctr
			m.cam.zoom = Vector2(z, z)
			m.surface.set_hover(0)
			if k >= 4: m.surface.set_hover(who)
			m.surface.repaint_between(a1, a2)
			m.surface.repaint_between(m.PLAYER, a1)
			for f in 400:
				m.surface.step()
				m._flush_paint()
				await process_frame
				if m.surface.pending_sweeps() == 0 and not m._paint_pending() and not m.dirty and f > 4: break
			for f in 3: await process_frame
			var img: Image = root.get_viewport().get_texture().get_image()
			img.save_png("%s/%s_%d.png" % [out, mode, k])
			res["%s_%d" % [mode, k]] = img
	var total := 0
	for k in shots.size():
		var a: Image = res["%s_%d" % ["gpu" if lite_only else "cpu", k]]
		var b: Image = res["%s_%d" % ["lite" if lite_only else "gpu", k]]
		var n := 0; var mx := 0; var n2 := 0
		var dimg := Image.create(a.get_width(), a.get_height(), false, Image.FORMAT_RGB8)
		for y in a.get_height():
			for x in a.get_width():
				var ca := a.get_pixel(x, y); var cb := b.get_pixel(x, y)
				var d := maxi(maxi(absi(ca.r8 - cb.r8), absi(ca.g8 - cb.g8)), absi(ca.b8 - cb.b8))
				if d > 0:
					n += 1; mx = maxi(mx, d)
					if d > 2: n2 += 1
					dimg.set_pixel(x, y, Color(1, 0, 0) if d > 2 else Color(1, 1, 0))
		dimg.save_png("%s/diff_%d.png" % [out, k])
		print("shot %d who=%d zoom=%.2f: %d px differ (max %d), %d by more than 2 levels, of %d" % [k, shots[k][0], shots[k][1], n, mx, n2, a.get_width() * a.get_height()])
		total += n2
	print("GPU_COMPARE total_px_gt2=", total)
	quit()
