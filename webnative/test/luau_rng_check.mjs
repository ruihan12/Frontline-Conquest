// node test/luau_rng_check.mjs : the transpiled Luau GodotRng (src/sim/gen) against Godot's numbers (test/rng_ref.json)
import fs from "node:fs"; import assert from "node:assert/strict";
import { loadModules } from "../src/sim/luart.js";
import rng from "../src/sim/gen/GodotRng.js";
const ref = JSON.parse(fs.readFileSync(new URL("./rng_ref.json", import.meta.url), "utf8"));
const { R, require } = loadModules({ "Core/GodotRng": rng });
const G = require("Core/GodotRng");
const call = (o, m, ...a) => R.callm(o, m, ...a);
let n = 0; const same = (a, b, w) => { n++; assert.equal(a, b, w); };
for (const [x, h] of ref.hash_int) same(G.get("hash_int")(x), h, "hash " + x);
let r = G.get("new")(5516); ref.randi_5516.forEach((v, i) => same(call(r, "randi"), v, "randi " + i));
r = G.get("new")(12345); ref.randf_12345.forEach((v, i) => same(call(r, "randf"), Math.fround(v), "randf " + i));
r = G.get("new")(7); ref.randi_range_7.forEach((v, i) => same(call(r, "randi_range", -5, 1000 + i * 37), v, "randi_range " + i));
r = G.get("new")(424242, true); same(call(r, "randi"), ref.raw_424242[0], "raw0"); same(call(r, "randi"), ref.raw_424242[1], "raw1");
console.log(n + " checks"); console.log("LUAU_RNG PASS");
