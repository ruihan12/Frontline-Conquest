# Prints MapSurface's colours for test/surface_check.mjs: godot --headless --path . -s webnative/test/surface_ref.gd
extends SceneTree
func _init() -> void:
	var MS = load("res://client/map/map_surface.gd")
	var out := []
	for c in [Color8(200, 60, 60), Color8(40, 120, 220), Color8(209, 205, 199), Color8(30, 200, 90)]:
		var f: Color = MS.saturate(c, MS.SATURATION)
		var b: Color = MS.darken(c, MS.BORDER_DARKEN)
		var hk: float = 1.0 + MS.HIGHLIGHT_BRIGHTEN
		var t: float = MS.HIGHLIGHT_BRIGHTEN
		var bh: Color = Color(b.r + (1.0 - b.r) * t, b.g + (1.0 - b.g) * t, b.b + (1.0 - b.b) * t)
		var ft: float = MS.FRIENDLY_TINT
		var rows: Array = [f, Color(MS.contrast(f.r, hk), MS.contrast(f.g, hk), MS.contrast(f.b, hk)), b, bh, Color(b.r * (1.0 - ft), b.g + (1.0 - b.g) * ft, b.b * (1.0 - ft)), Color(bh.r * (1.0 - ft), bh.g + (1.0 - bh.g) * ft, bh.b * (1.0 - ft))]
		var r8 := []
		for r in rows: r8.append([roundi(r.r * 255), roundi(r.g * 255), roundi(r.b * 255)])
		out.append(r8)
	var M = load("res://game/map.gd")
	var tp := []
	for b in [0, 5, 10, 64, 128, 133, 140, 150, 159, 192, 159 + 31 - 159 + 128 + 31]:
		var c: Color = M.terrain_pixel(b)
		tp.append([roundi(c.r * 255), roundi(c.g * 255), roundi(c.b * 255)])
	print("REF ", JSON.stringify({"pal": out, "tp": tp}))
	quit()
