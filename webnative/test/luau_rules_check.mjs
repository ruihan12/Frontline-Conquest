// node test/luau_rules_check.mjs : transpiled Luau Rules (src/sim/gen) against src/sim/rules.js (itself checked against Godot)
import assert from "node:assert/strict";
import { loadModules } from "../src/sim/luart.js";
import mods from "../src/sim/gen/modules.js";
import * as J from "../src/sim/rules.js";
const { R, require } = loadModules(mods);
const L = require("Core/Rules"); let n = 0, ulp = 0;
const eq = (a, b, w) => { n++; if (Object.is(a, b) || a === b) return; if (/maxt|grow|pop/.test(w) && Math.abs(a - b) <= Math.abs(b) * 3e-16) { ulp++; return; } assert.fail(`${w}: ${a} vs ${b}`); };
for (const k of [1.0, 0.5, 2.0, 1.3, 0.7]) {
  const l = L.get("new")(k), j = new J.SimRules(k);
  for (const scale of [false, true]) {
    R.callm(l, "set_troop_scale", scale); j.set_troop_scale(scale);
    for (let kind = 0; kind < 3; kind++) for (let diff = 0; diff < 3; diff++) {
      eq(R.callm(l, "start_troops", kind, diff), j.start_troops(kind, diff), "start");
      for (const t of [0, 1, 50, 3000, 250000]) for (const c of [0, 3]) eq(R.callm(l, "max_troops", kind, t, c, diff), j.max_troops(kind, t, c, diff), `maxt${k}.${kind}.${diff}.${t}.${c}`);
      for (const tr of [0, 500, 25000, 1e6, 3e6]) for (const cap of [1000, 60000, 2e6]) {
        eq(R.callm(l, "troop_growth", kind, tr, cap, diff), j.troop_growth(kind, tr, cap, diff), "grow");
        eq(R.callm(l, "troop_growth_applied", kind, tr, cap, diff), j.troop_growth_applied(kind, tr, cap, diff), "growa");
      }
    }
  }
  R.callm(l, "set_troop_scale", false); j.set_troop_scale(false);
  for (let kind = 0; kind < 3; kind++) { eq(R.callm(l, "gold_per_tick", kind), j.gold_per_tick(kind), "gold"); eq(R.callm(l, "conquer_gold", kind, 12345), j.conquer_gold(kind, 12345), "conq"); }
  for (const s of [1, 50, 1000, 120000, 900000]) eq(R.callm(l, "large_territory_bonus", s, 0.7), j.large_territory_bonus(s, 0.7), "ltb");
  for (const lv of [0, 1, 2, 5, 40, 999]) { eq(R.callm(l, "sam_range", lv), j.sam_range(lv), "sam"); eq(R.callm(l, "artillery_range", lv), j.artillery_range(lv), "art"); eq(R.callm(l, "airfield_range", lv), j.airfield_range(lv), "air"); for (const t of [0, 10, 44, 45, 90]) eq(R.callm(l, "sam_range_at", lv, t), j.sam_range_at(lv, t), "samat"); }
}

// vectors: nuke_arc / munition_arc / nuke_arc_at / nuke_radii
{
  const l = L.get("new")(1.0), j = new J.SimRules(1.0); let m = 0;
  for (const [sx, sy, dx, dy] of [[100.5, 200.5, 900.5, 300.5], [10.5, 10.5, 1500.5, 700.5], [5.5, 500.5, 6.5, 501.5]]) {
    const sp = R.Vector2.new(sx, sy), dp = R.Vector2.new(dx, dy);
    const la = R.callm(l, "nuke_arc", 1000, sp, dp), ja = j.nuke_arc(1000, [Math.fround(sx), Math.fround(sy)], [Math.fround(dx), Math.fround(dy)]);
    eq(la.get("length"), ja.length, "arc length"); m++;
    for (const s of [0, 0.1, 0.5, 0.77, 1]) { const a = L.get("nuke_arc_at")(la, s), b = J.nuke_arc_at(ja, s); eq(a.x, b[0], "arc x"); eq(a.y, b[1], "arc y"); m++; }
  }
  console.log(m + " arcs");
}
console.log(`${n} checks (${ulp} one-ulp pow diffs)`); console.log("LUAU_RULES PASS");
