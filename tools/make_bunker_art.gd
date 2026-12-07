# One-off art generator: adds the Bunker to the map atlases (column 9) and the UI icon, in the RoWorld style
# (white silhouette with a soft shadow on the glyph; the plate is the Defense Post's shape).
#   godot --headless --path . -s res://tools/make_bunker_art.gd
extends SceneTree

const GC := 64
const SC := 112


func _mask() -> Image:
	# a 64x64 coverage mask: a low dome on a wide slab, a slit window and a door cut out
	var m := Image.create(GC, GC, false, Image.FORMAT_L8)
	m.fill(Color(0, 0, 0))
	for y in GC:
		for x in GC:
			var fx := float(x) + 0.5
			var fy := float(y) + 0.5
			var on := false
			# dome: half ellipse centred (32, 42), rx 22, ry 20
			var dx := (fx - 32.0) / 22.0
			var dy := (fy - 42.0) / 20.0
			if fy <= 42.0 and dx * dx + dy * dy <= 1.0:
				on = true
			# slab under it
			if fy > 42.0 and fy <= 50.0 and fx >= 8.0 and fx <= 56.0:
				on = true
			# step ridge on top of the dome
			if fy >= 17.0 and fy <= 25.0 and fx >= 26.0 and fx <= 38.0:
				on = true
			# cut-outs: gun slit and door
			if fy >= 30.0 and fy <= 34.0 and fx >= 18.0 and fx <= 46.0:
				on = false
			if fy >= 40.0 and fy <= 50.0 and fx >= 28.0 and fx <= 36.0:
				on = false
			if on:
				m.set_pixel(x, y, Color(1, 1, 1))
	return m


func _glyph(mask: Image) -> Image:
	var out := Image.create(GC, GC, false, Image.FORMAT_RGBA8)
	out.fill(Color(0, 0, 0, 0))
	for y in GC:
		for x in GC:
			# soft shadow: average of the mask 2 px down-right
			var s := 0.0
			for oy in range(-1, 2):
				for ox in range(-1, 2):
					var sx := x - 2 + ox
					var sy := y - 2 + oy
					if sx >= 0 and sy >= 0 and sx < GC and sy < GC:
						s += mask.get_pixel(sx, sy).r
			s /= 9.0
			var c := mask.get_pixel(x, y).r
			var a := c + (1.0 - c) * s * 0.35
			var shade := 1.0 if c > 0.0 else 0.0
			out.set_pixel(x, y, Color(shade, shade, shade, a))
	return out


func _init() -> void:
	var glyphs := Image.load_from_file("res://assets/rw/map_sprites/glyphs.png")
	var g2 := Image.create(glyphs.get_width() + GC, GC, false, Image.FORMAT_RGBA8)
	g2.fill(Color(0, 0, 0, 0))
	g2.blit_rect(glyphs, Rect2i(0, 0, glyphs.get_width(), GC), Vector2i(0, 0))
	var mask := _mask()
	var gl := _glyph(mask)
	g2.blit_rect(gl, Rect2i(0, 0, GC, GC), Vector2i(glyphs.get_width(), 0))
	g2.save_png("res://assets/rw/map_sprites/glyphs.png")
	var plates := Image.load_from_file("res://assets/rw/map_sprites/plates.png")
	var p2 := Image.create(plates.get_width() + SC, plates.get_height(), false, Image.FORMAT_RGBA8)
	p2.fill(Color(0, 0, 0, 0))
	p2.blit_rect(plates, Rect2i(0, 0, plates.get_width(), plates.get_height()), Vector2i(0, 0))
	for row in 2:  # the Defense Post's plate (column 3), reused for the Bunker (column 9)
		p2.blit_rect(plates, Rect2i(3 * SC, row * SC, SC, SC), Vector2i(plates.get_width(), row * SC))
	p2.save_png("res://assets/rw/map_sprites/plates.png")
	var icon := Image.create(128, 128, false, Image.FORMAT_RGBA8)
	icon.fill(Color(0, 0, 0, 0))
	var big := gl.duplicate()
	big.resize(128, 128, Image.INTERPOLATE_LANCZOS)
	icon.blit_rect(big, Rect2i(0, 0, 128, 128), Vector2i(0, 0))
	icon.save_png("res://assets/rw/ui_icons/bunker.png")
	print("BUNKER_ART done glyphs=", g2.get_size(), " plates=", p2.get_size())
	quit()
