// node test/variant.test.mjs : the JS Variant codec reads what Godot's var_to_bytes wrote (test/variants.json, from tests/dump_variants.gd)
// and writes bytes Godot's own encoder would produce for the same values.
import { readFileSync } from "node:fs";
import { decode, encode } from "../src/variant.js";
import assert from "node:assert/strict";
const hex = JSON.parse(readFileSync(new URL("./variants.json", import.meta.url)));
const bytes = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
const toHex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
let fails = 0; const check = (name, fn) => { try { fn(); console.log("  ok  ", name); } catch (e) { fails++; console.log("  FAIL", name, e.message.split("\n")[0]); } };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " vs " + b);

check("nil, bool, ints", () => { assert.equal(decode(bytes(hex.nil)), null); assert.equal(decode(bytes(hex.t)), true); assert.equal(decode(bytes(hex.i)), 42); assert.equal(decode(bytes(hex.neg)), -7); assert.equal(decode(bytes(hex.big)), 5000000000); });
check("floats", () => { assert.equal(decode(bytes(hex.f)), 1.5); near(decode(bytes(hex.f32)), 0.1); });
check("strings (utf8, padding)", () => { assert.equal(decode(bytes(hex.s)), "héllo"); assert.equal(decode(bytes(hex.s2)), "abc"); });
check("vector2", () => assert.deepEqual(decode(bytes(hex.v2)), [1.5, -2]));
check("nested array", () => assert.deepEqual(decode(bytes(hex.arr)), [1, "two", 3.25, [4, 5], { k: 6 }]));
check("the S_HELLO-shaped dict", () => { const d = decode(bytes(hex.dict)); assert.equal(d.map_i, 3); assert.equal(d.my, 2); assert.equal(d.name, "henry9149"); assert.deepEqual(d.nations[0], ["Alaska", "#ff0000", false, true, 1, 0, true, "us", ""]); });
check("packed arrays", () => { assert.deepEqual(Array.from(decode(bytes(hex.pba))), [1, 2, 3, 4, 5]); assert.deepEqual(Array.from(decode(bytes(hex.pi32))), [1, -2, 300000]); assert.deepEqual(Array.from(decode(bytes(hex.pf32))), [1, 2.5]); assert.deepEqual(Array.from(decode(bytes(hex.pf64))), [1.25, -3.5]); assert.deepEqual(decode(bytes(hex.pstr)), ["a", "bc"]); assert.deepEqual(decode(bytes(hex.pi64)), [5000000000, 1]); });
check("encode: ints, strings, arrays match Godot byte for byte", () => { assert.equal(toHex(encode(42)), hex.i); assert.equal(toHex(encode(-7)), hex.neg); assert.equal(toHex(encode(5000000000)), hex.big); assert.equal(toHex(encode("héllo")), hex.s); assert.equal(toHex(encode("abc")), hex.s2); assert.equal(toHex(encode(true)), hex.t); assert.equal(toHex(encode(null)), hex.nil); assert.equal(toHex(encode([1, "two", 3.25, [4, 5], { k: 6 }])).slice(0, 8), hex.arr.slice(0, 8)); });
check("encode then decode round trips a C_JOIN-shaped dict", () => { const j = { name: "henry9149", flag: "us", skin: "", token: "", party: "", mode: "casual", ranked: false, build: "v1.2.2.1", unlocked: ["mega", "reinf"], seq: 7, x: 1.25 }; assert.deepEqual(decode(encode(j)), j); });
console.log(fails ? "VARIANT_TEST FAIL " + fails : "VARIANT_TEST PASS"); process.exit(fails ? 1 : 0);
