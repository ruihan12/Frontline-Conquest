extends SceneTree

const Client = preload("res://net/mp_client.gd")
const Host = preload("res://net/mp_host.gd")

func _initialize() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var g = hs.m
	g.map_force_cpu = true
	var tile: int = hs.start(0, 0, Vector2(0.5, 0.38), 40, 5e7)
	var viewer := Client.new(g, func(_pkt): pass)
	g.net_remote = true
	g._redraw_all()
	var x: int = tile % g.W
	var y: int = tile / g.W
	var chunk: Image = g.chunk_img[(y / g.CH) * g._chunk_cols() + x / g.CW]
	var before := chunk.get_pixel(x % g.CW, y % g.CH)
	viewer.on_message(Host._pack(Host.S_NATION_INFO, [[1, "Team", "#ff0000", true, true]]))
	while g.surface.pending_sweeps() > 0:
		g.surface.step()
		g._flush_paint()
	var after := chunk.get_pixel(x % g.CW, y % g.CH)
	var ok: bool = before != after and abs(after.r - g.surface.tile_color(tile).r) < 0.01
	g.net_remote = false
	g.save.settings["qual_i"] = 1
	var skins: Array = CosmeticsRules.all().filter(func(item): return item.kind == "skin")
	g.nations[1]["cskin"] = skins[0].id
	g._redraw_all()
	ok = ok and g._tile_color_rgb(tile).is_equal_approx(g.surface.tile_color(tile))
	g.fallout[tile] = 1
	g._repaint(tile)
	g._flush_paint()
	var fallout := chunk.get_pixel(x % g.CW, y % g.CH)
	ok = ok and fallout.g > fallout.r and fallout.g > fallout.b
	print("CPU_MAP_COLORS ", "PASS" if ok else "FAIL: CPU recolor, skin or fallout differs")
	quit(0 if ok else 1)
