# Owner's geography fixes on the upstream RoWorld maps (tools/mapfix.py; owner custom, docs/LUAU_PORT.md).
# On every map that shows them: ships route Mediterranean -> Red Sea through the Suez Canal and
# Caribbean -> Pacific through the Panama Canal (the route passes the canal's middle, on water only; checked
# with the GDScript nav and with the game's own nav, which runs in Luau when the extension is loaded), each
# canal is one 4-connected channel >= 2 tiles wide from sea to sea (every tile of it in an all-water 2x2
# block), Hainan is its own island, Hawaii's islands are separate land components, the map's json lists
# the fixes, and every nation start is on land at upstream's own x/y (none sits on new water).
#   godot --headless --path . -s res://tests/test_mapfix.gd
# Cases: tests/mapfix_cases.json (python3 tools/mapfix_cases.py). Prints MAPFIX_TEST PASS / FAIL.
extends SceneTree

const SimNavS := preload("res://sim/nav.gd")
const UM := preload("res://sim/upstream_maps.gd")
var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok: fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	var cases: Array = JSON.parse_string(FileAccess.get_file_as_string("res://tests/mapfix_cases.json"))
	var m = load("res://main.tscn").instantiate()
	root.add_child(m)
	await process_frame
	await process_frame
	var n_routes := 0
	var n_isl := 0
	for c: Dictionary in cases:
		var id := str(c.map)
		var k := int(c.k)
		_check(UM.id_at(k) == id, "%s is ORDER[%d]" % [id, k])
		m.map_tab = 0; m.map_i = k
		m.gen_map()
		var W: int = m.W
		var H: int = m.H
		var meta: Dictionary = UM.meta(id)
		var listed: Array = []
		for f: Dictionary in meta.get("mapfix", []): listed.append(str(f.fix))
		var want: Array = c.fixes
		var need: Array = []
		for r: Dictionary in c.routes: need.append(str(r.name))
		for isl: Dictionary in c.islands: need.append(str(isl.name))
		var has_all := true
		for nm: String in need:
			if not listed.has(nm): has_all = false
		_check(has_all and listed.size() >= want.size(), "%s json mapfix lists %s (needs %s)" % [id, str(listed), str(need)])
		_check(W == int(meta.width) and H == int(meta.height) and m.land_total == int(meta.land_tiles),
			"%s native %dx%d, land %d = json land_tiles %d (upstream %d)" % [id, W, H, m.land_total, int(meta.land_tiles), int(meta.get("src_land_tiles", 0))])
		# starts: on land, where upstream put them
		var off := 0
		var moved := 0
		for n: Dictionary in meta.get("nations", []):
			var t: int = int(n.y) * W + int(n.x)
			if m.owner_map[t] == m.WATER: off += 1
			if int(n.x) != int(n.get("src_x", n.x)) or int(n.y) != int(n.get("src_y", n.y)): moved += 1
		_check(off == 0 and moved == 0, "%s %d nation starts on land at upstream's x/y (off land %d, moved %d)" % [id, meta.get("nations", []).size(), off, moved])
		var gd_nav = SimNavS.new()
		gd_nav.build(m.sim_naval.body, W, H)
		for r: Dictionary in c.routes:
			n_routes += 1
			var src := int(r.src)
			var dst := int(r.dst)
			var same: bool = m.sim_naval.body[src] > 0 and m.sim_naval.body[src] == m.sim_naval.body[dst]
			for which: String in ["gdscript", "game"]:
				var nav = gd_nav if which == "gdscript" else m.sim_nav
				var route: PackedInt32Array = PackedInt32Array()
				if same:
					route = gd_nav.find_route_gd(src, dst) if which == "gdscript" else nav.find_route(src, dst)
				var dense: PackedInt32Array = nav.dense(route) if route.size() > 0 else PackedInt32Array()
				var best := 1e9
				var on_land := 0
				for t in dense:
					if m.owner_map[t] != m.WATER: on_land += 1
					best = minf(best, Vector2(t % W - int(r.mid) % W, t / W - int(r.mid) / W).length())
				var path := which
				if which == "game": path += " (luau)" if m.sim_nav.on_luau() else " (gdscript)"
				_check(same and dense.size() > 0 and on_land == 0 and best <= float(r.max_d),
					"%s %s ship route, %s nav: same_body=%s tiles=%d on_land=%d canal_dist=%.1f (max %.1f)" % [
					id, r.name, path, str(same), dense.size(), on_land, best, float(r.max_d)])
			_check(_wide_link(m, r.win, int(r.sea_a), int(r.sea_b)), "%s %s 2-wide 4-connected channel sea to sea" % [id, r.name])
		for isl: Dictionary in c.islands:
			n_isl += 1
			var tiles: Array = isl.tiles
			var ok := true
			var joined := []
			for i in tiles.size():
				if m.owner_map[int(tiles[i])] == m.WATER: ok = false
				for j in range(i + 1, tiles.size()):
					if _connected(m, int(tiles[i]), int(tiles[j])):
						ok = false; joined.append([i, j])
			_check(ok, "%s %s: %d probes on separate land components (joined %s)" % [id, isl.name, tiles.size(), str(joined)])
	_check(n_routes >= 8 and n_isl >= 4, "cases: %d canal routes, %d island groups" % [n_routes, n_isl])
	print("MAPFIX_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(0 if fails == 0 else 1)


# true when land tile b is on the 4-connected land component of a (BFS from a, stops when b is found)
func _connected(m, a: int, b: int) -> bool:
	if m.owner_map[a] == m.WATER or m.owner_map[b] == m.WATER: return false
	var W: int = m.W
	var N: int = m.W * m.H
	var seen := PackedByteArray(); seen.resize(N)
	var q := PackedInt32Array([a]); seen[a] = 1
	var qi := 0
	while qi < q.size():
		var i: int = q[qi]; qi += 1
		if i == b: return true
		var x := i % W
		for j: int in [i - W, i + W, i - 1 if x > 0 else -1, i + 1 if x < W - 1 else -1]:
			if j >= 0 and j < N and not seen[j] and m.owner_map[j] != m.WATER:
				seen[j] = 1; q.append(j)
	return false


# BFS (4-way) over the window's "wide water" (tiles inside an all-water 2x2 block) from sea_a to sea_b
func _wide_link(m, win: Array, a: int, b: int) -> bool:
	var W: int = m.W
	var x0 := int(win[0]); var x1 := int(win[1]); var y0 := int(win[2]); var y1 := int(win[3])
	var w := x1 - x0; var h := y1 - y0
	var wet := PackedByteArray(); wet.resize(w * h)
	for y in h:
		for x in w:
			wet[y * w + x] = 1 if m.owner_map[(y + y0) * W + x + x0] == m.WATER else 0
	var wide := PackedByteArray(); wide.resize(w * h)
	for y in h - 1:
		for x in w - 1:
			var i := y * w + x
			if wet[i] and wet[i + 1] and wet[i + w] and wet[i + w + 1]:
				wide[i] = 1; wide[i + 1] = 1; wide[i + w] = 1; wide[i + w + 1] = 1
	var sa := (a / W - y0) * w + a % W - x0
	var sb := (b / W - y0) * w + b % W - x0
	if sa < 0 or sb < 0 or sa >= w * h or sb >= w * h or not wide[sa] or not wide[sb]: return false
	var seen := PackedByteArray(); seen.resize(w * h)
	var q := PackedInt32Array([sa]); seen[sa] = 1
	var qi := 0
	while qi < q.size():
		var i: int = q[qi]; qi += 1
		if i == sb: return true
		var x := i % w
		for j: int in [i - w, i + w, i - 1 if x > 0 else -1, i + 1 if x < w - 1 else -1]:
			if j >= 0 and j < w * h and wide[j] and not seen[j]:
				seen[j] = 1; q.append(j)
	return false
