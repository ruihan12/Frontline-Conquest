# Terrain palette (CUSTOM 2026-12-11, the live RoWorld terrain): UpstreamMaps.terrain_color for the ladder ends,
# shore, sand, snow and impassable bytes.
extends SceneTree
func _initialize() -> void:
	var U = load("res://sim/upstream_maps.gd")
	var ok := true
	# deep ocean, shore water, mag 1 and 14, plains 0/9, highland 10/19, snow, sand, impassable
	var cases := {
		0x00 | 31: "3a678f", 0x40 | 5: "8ab7ce", 1: "517f9d", 14: "3b6890", 15: "3a678f",
		128 | 0: "c5d9ae", 128 | 9: "adcea2", 128 | 10: "d6c2ad", 128 | 19: "e4d7c5", 128 | 25: "dee4e9",
		128 | 64 | 3: "e0d7bc", 128 | 31: "3c3c3c"}
	for b in cases:
		var c: Color = U.terrain_color(b)
		if c.to_html(false) != cases[b]:
			print("MISMATCH byte ", b, " got ", c.to_html(false), " want ", cases[b]); ok = false
	var im: Image = U.preview_image("world", 200, 100)
	print("preview ", im.get_pixel(100, 10).to_html(false), " ", im.get_pixel(5, 5).to_html(false))
	print("TERRAIN_PALETTE ", "PASS" if ok else "FAIL")
	quit(0 if ok else 1)
