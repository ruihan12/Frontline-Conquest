# GPU map (client/map/gpu_map.gd): every owner / fallout change must reach a dirty block (its own or a
# neighbour's apron) before the upload, and after the upload every block's owner / fallout image must equal
# owner_map / fallout. Real attacks over many ticks, a nuke for fallout.
# godot --headless --path . -s tests/test_gpu_map.gd
extends SceneTree

const APRON := GpuMap.APRON
var m
var fails := 0


func _initialize() -> void:
	m = load("res://main.tscn").instantiate()
	m.map_force_gpu = true
	root.add_child(m)
	for _i in 2: await process_frame
	m.map_tab = 0; m.map_i = 0
	m.rng.seed = 777; seed(777)
	m._start_game()
	for _i in 3: await process_frame
	m._redraw_all()
	var gm: GpuMap = m.gpu_map
	_check(gm.active(), "GPU map built under map_force_gpu")
	if not gm.active():
		quit(1)
		return
	gm.upload(1 << 30)
	_check_images("after first upload")
	var P := 2
	for id in range(2, m.nations.size()):
		if m.nations[id].land > 20: P = id; break
	m.nations[P].troops = 5.0e6
	var missed := 0
	var changed := 0
	for k in 400:
		m.sim_atk.begin_tick(); m.sim_atk.run_slice(-1)
		if k % 15 == 0 and m.nations[P].troops > 100.0:
			m.sim_atk.start(P, 0, minf(m.nations[P].troops * 0.2, 200000.0))
		if k == 200:
			var c := Vector2(m.W * 0.5, m.H * 0.5)
			m.sim_ars.nuke_blast(m.PLAYER, c, 8.0, SimRules.N_ATOM)
		if m.luau_link != null: m.luau_link.sync(m)
		m._flush_paint_budget(300)
		if k % 20 != 19: continue  # marks pile up between checks; the check then the upload
		var r := _stale_not_marked()
		missed += r.x
		changed += r.y
		gm.upload(1 << 30)
	_check(changed > 1000, "the run changed tiles (%d)" % changed)
	_check(missed == 0, "every changed tile was in a dirty block (missed %d)" % missed)
	_check_images("after the run")
	var nf := 0
	for v in m.fallout: nf += int(v)
	_check(nf > 0, "the nuke left fallout (%d tiles)" % nf)
	print("GPU_MAP fails=", fails)
	quit(0 if fails == 0 else 1)


func _check(ok: bool, what: String) -> void:
	if ok: print("  ok   ", what)
	else:
		fails += 1
		print("  FAIL ", what)


## (stale tiles in clean blocks, tiles that differ from the uploaded images)
func _stale_not_marked() -> Vector2i:
	var gm: GpuMap = m.gpu_map
	var missed := 0
	var diff := 0
	for k in gm.blocks.size():
		var b: Dictionary = gm.blocks[k]
		var tw: int = int(b.w) + 2 * APRON
		var th: int = int(b.h) + 2 * APRON
		var own: PackedInt32Array = (b.own_img as Image).get_data().to_int32_array()
		var fal: PackedByteArray = (b.fal_img as Image).get_data()
		var x0: int = maxi(int(b.x0) - APRON, 0)
		var x1: int = mini(int(b.x0) - APRON + tw, m.W)
		var c0: int = x0 - (int(b.x0) - APRON)
		for ly in th:
			var y: int = int(b.y0) - APRON + ly
			if y < 0 or y >= m.H: continue
			var r0: int = ly * tw + c0
			var m0: int = y * m.W + x0
			if own.slice(r0, r0 + x1 - x0) == m.owner_map.slice(m0, m0 + x1 - x0) \
					and fal.slice(r0, r0 + x1 - x0) == m.fallout.slice(m0, m0 + x1 - x0):
				continue
			for lx in tw:
				var x: int = int(b.x0) - APRON + lx
				if x < 0 or x >= m.W: continue
				var i: int = y * m.W + x
				if own[ly * tw + lx] != m.owner_map[i] or fal[ly * tw + lx] != m.fallout[i]:
					diff += 1
					if gm.dirty[k] == 0:
						missed += 1
						if missed <= 5: print("  missed tile ", x, ",", y, " block ", k)
	return Vector2i(missed, diff)


func _check_images(when: String) -> void:
	var r := _stale_not_marked()
	_check(r.y == 0, "block images equal owner_map / fallout %s (%d differ)" % [when, r.y])
