# Prints Godot's own RandomNumberGenerator / hash() outputs as JSON for test/rng_check.mjs:
# godot --headless --path . -s webnative/test/rng_ref.gd > webnative/test/rng_ref.json
extends SceneTree
func _init() -> void:
	var out := {}
	var r := RandomNumberGenerator.new()
	r.seed = hash(5516)
	var seq := []
	for i in 40: seq.append(r.randi())
	out["randi_5516"] = seq
	r.seed = hash(12345)
	var f := []
	for i in 40: f.append(r.randf())
	out["randf_12345"] = f
	r.seed = hash(7)
	var ir := []
	for i in 40: ir.append(r.randi_range(-5, 1000 + i * 37))
	out["randi_range_7"] = ir
	r.seed = hash(99)
	var fr := []
	for i in 60: fr.append(r.randf_range(0.5 + i * 0.01, 9.0 + i))
	out["randf_range_99"] = fr
	r.seed = 424242
	out["raw_424242"] = [r.randi(), r.randi(), r.randi()]
	out["state_after"] = str(r.state)
	var hs := []
	for x in [0, 1, 2, 5516, 12345, -1, -7, 4294967295, 1 << 40, 123456789012]:
		hs.append([x, hash(x)])
	out["hash_int"] = hs
	var pk := []
	for arr in [[], [1], [1, 2, 3], [0, 0, 0, 0], [5, 4294967295, -1, 100000], [1,2,3,4,5,6,7,8,9,10,11,12,13]]:
		pk.append([arr, hash(PackedInt32Array(arr))])
	out["hash_packed"] = pk
	print("JSON=" + JSON.stringify(out))
	quit()
