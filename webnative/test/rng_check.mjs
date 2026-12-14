// node test/rng_check.mjs : src/sim/rng.js against Godot's own numbers (test/rng_ref.json, made by test/rng_ref.gd)
import fs from "node:fs"; import assert from "node:assert/strict";
import { GodotRng, hashInt, hashPackedInt32, f32 } from "../src/sim/rng.js";
const ref = JSON.parse(fs.readFileSync(new URL("./rng_ref.json", import.meta.url), "utf8"));
let n = 0; const same = (a, b, what) => { n++; assert.equal(a, b, what); };
for (const [x, h] of ref.hash_int) same(hashInt(x), h, "hash(" + x + ")");
let r = new GodotRng(5516); ref.randi_5516.forEach((v, i) => same(r.randi(), v, "randi " + i));
r = new GodotRng(12345); ref.randf_12345.forEach((v, i) => same(r.randf(), f32(v), "randf " + i));
r = new GodotRng(7); ref.randi_range_7.forEach((v, i) => same(r.randiRange(-5, 1000 + i * 37), v, "randi_range " + i));
// randf_range: try unfused, then fused, and use whichever Godot's build matches (GodotRng.FUSED calibration)
const tryRange = (fused) => { GodotRng.FUSED = fused; const q = new GodotRng(99); return ref.randf_range_99.every((v, i) => q.randfRange(0.5 + i * 0.01, 9 + i) === f32(v)); };
const unfused = tryRange(false), fused = tryRange(true); GodotRng.FUSED = false;
assert.ok(unfused || fused, "randf_range matches neither rounding"); n++;
r = new GodotRng(424242, true); same(r.randi(), ref.raw_424242[0], "raw seed 0"); same(r.randi(), ref.raw_424242[1], "raw 1"); same(r.randi(), ref.raw_424242[2], "raw 2"); same(r.stateString(), ref.state_after, "state");
for (const [arr, h] of ref.hash_packed) same(hashPackedInt32(arr), h, "hash(PackedInt32Array " + JSON.stringify(arr) + ")");
console.log(n + " checks; randf_range unfused " + unfused + ", fused " + fused); console.log("RNG_CHECK PASS");
