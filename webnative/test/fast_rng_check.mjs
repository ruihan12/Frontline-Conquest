// node test/fast_rng_check.mjs : the allocation-free GodotRng methods installed on the Luau table against src/sim/rng.js over 300k draws
import { loadModules } from "../src/sim/luart.js"; import mods from "../src/sim/gen/modules.js"; import { install } from "../src/sim/fast_rng.js"; import { GodotRng } from "../src/sim/rng.js";
const { R, require } = loadModules(mods), G = require("Core/GodotRng"); install(G, R);
let bad = 0;
for (const seed of [0, 5516, 123456789, 4294967295]) {
  const ref = new GodotRng(seed, true), lua = G.get("new")(seed, true);
  for (let i = 0; i < 300000; i++) {
    const k = i % 4; let a, b;
    if (k === 0) { a = ref.randi(); b = R.callm(lua, "randi"); } else if (k === 1) { a = ref.randf(); b = R.callm(lua, "randf"); }
    else if (k === 2) { a = ref.randiRange(-5, 1000 + (i % 77)); b = R.callm(lua, "randi_range", -5, 1000 + (i % 77)); } else { a = ref.randfRange(1.5, 9.25); b = R.callm(lua, "randf_range", 1.5, 9.25); }
    if (a !== b) { if (bad++ < 5) console.log("MISMATCH", seed, i, k, a, b); }
  }
  if (ref.stateString() !== R.callm(lua, "state_string")) { bad++; console.log("STATE", seed); }
}
console.log(bad ? "FAST_RNG FAIL" : "FAST_RNG PASS");
process.exit(bad ? 1 : 0);
