# Prints var_to_bytes of sample values as hex, for webnative/test/variant.test.mjs (the JS codec must read what Godot writes).
#   godot --headless --path . -s res://tests/dump_variants.gd
extends SceneTree

func _initialize() -> void:
	var samples := {
		"nil": null, "t": true, "i": 42, "neg": -7, "big": 5000000000, "f": 1.5, "f32": 0.1,
		"s": "héllo", "s2": "abc", "v2": Vector2(1.5, -2.0),
		"arr": [1, "two", 3.25, [4, 5], {"k": 6}],
		"dict": {"map_tab": 0, "map_i": 3, "nations": [["Alaska", "#ff0000", false, true, 1, 0, true, "us", ""]], "my": 2, "name": "henry9149"},
		"pba": PackedByteArray([1, 2, 3, 4, 5]), "pi32": PackedInt32Array([1, -2, 300000]), "pf32": PackedFloat32Array([1.0, 2.5]),
		"pf64": PackedFloat64Array([1.25, -3.5]), "pstr": PackedStringArray(["a", "bc"]), "pi64": PackedInt64Array([5000000000, 1]),
	}
	var out := {}
	for k in samples:
		out[k] = var_to_bytes(samples[k]).hex_encode()
	print("VARIANTS ", JSON.stringify(out))
	quit(0)
