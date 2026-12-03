# Main-thread cost of the territory paint, CPU painter vs the GPU map (client/map/gpu_map.gd), on the same
# World match (seed 5516): warm up, then per tick paint everything that changed (CPU: tile colours + chunk
# uploads; GPU: block marks + owner / fallout uploads) and time it. Needs a real renderer:
#   xvfb-run -a -s "-screen 0 1600x900x24" godot --path . --rendering-driver opengl3 -s tools/paint_bench.gd -- --mode=gpu [--block=256x64] [--warm=3000] [--ticks=300]
extends SceneTree

var m


func _initialize() -> void:
	var mode := "gpu"
	var warm := 3000
	var ticks := 300
	var block := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--mode="): mode = a.substr(7)
		elif a.begins_with("--warm="): warm = int(a.substr(7))
		elif a.begins_with("--ticks="): ticks = int(a.substr(8))
		elif a.begins_with("--block="): block = a.substr(8)
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	m = hs.m
	m.map_force_cpu = mode == "cpu"
	if block != "":
		m.gpu_map.BW = int(block.get_slice("x", 0))
		m.gpu_map.BH = int(block.get_slice("x", 1))
		m.gpu_map.free_blocks()  # (rebuilt at the new size by the next _redraw_all)
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 40, 5e8)
	m.nations[m.PLAYER].troops = 1.0e7  # stays alive through the warm-up
	m._redraw_all()
	hs.step(warm)
	m._flush_paint()
	m._redraw_all()
	_paint_all()
	# (software GL here: drawing the map would dominate; the uploads still run with the sprites hidden)
	if m._gpu_on(): m.gpu_map.set_visible(false)
	for sp in m.chunk_sp:
		if sp != null: sp.visible = false
	for _i in 5: await process_frame
	var us := 0
	var worst := 0
	var tiles := 0
	for k in ticks:
		var d0: int = m._paint_pending_count()
		hs.step(1)
		tiles += m._paint_pending_count() - d0  # (CPU mode only: the GPU map marks at once)
		var t0 := Time.get_ticks_usec()
		_paint_all()
		var e := Time.get_ticks_usec() - t0
		us += e
		worst = maxi(worst, e)
		await process_frame
	var blk := ""
	if m._gpu_on(): blk = " block=%dx%d blocks=%d uploads=%d" % [m.gpu_map.BW, m.gpu_map.BH, m.gpu_map.blocks.size(), m.gpu_map.uploads]
	print("PAINT_BENCH mode=%s gpu_on=%s%s ticks=%d tiles/tick=%.0f paint ms/tick avg=%.2f worst=%.2f" % [
		mode, str(m._gpu_on()), blk, ticks, float(tiles) / ticks, us / 1000.0 / ticks, worst / 1000.0])
	quit(0)


## Everything that changed, painted and uploaded now (what the frames would spread out).
func _paint_all() -> void:
	if m._gpu_on():
		m._flush_paint_budget(0)
		m.gpu_map.upload(1 << 30)
		return
	m._flush_paint()
	for k in m.chunk_dirty.size():
		if m.chunk_dirty[k] == 1:
			m.chunk_tex[k].update(m.chunk_img[k])
			m.chunk_dirty[k] = 0
