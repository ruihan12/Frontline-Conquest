// node test/level_cap_check.mjs : upgrading a structure that is at the level cap (999) is refused and costs no gold; one below the cap upgrades and pays
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
import * as RULES from "../src/sim/rules.js";
let bad = 0; const ck = (ok, msg) => { if (!ok) { bad++; console.log("FAIL", msg); } };
const m = new Match(loadMap("world"), { seed: 5516, noCapitals: true }); m.sim_start(); m.begin_shields(); m.peace = 0.0;
for (let i = 0; i < 4000 && !m.structs.some((s) => s.o > 1 && s.k === 0 && (s.bt ?? 0) <= 0); i++) m._sim_tick_whole();
let city = null; for (const st of m.structs) if (st.k === 0 && st.o > 1) { city = st; break; }
if (!city) { for (const st of m.structs) if (st.o > 1) { city = st; break; } }
ck(!!city, "a structure to upgrade"); const o = city.o, k = city.k; city.bt = 0;
m.nations[o].gold = 1e15;
city.level = RULES.LEVEL_CAP; let g0 = m.nations[o].gold, ok = m.try_build(k, city.tile, o);
ck(!ok && city.level === RULES.LEVEL_CAP && m.nations[o].gold === g0, `at the cap: refused (${ok}), level ${city.level}, gold spent ${g0 - m.nations[o].gold}`);
city.level = RULES.LEVEL_CAP - 1; g0 = m.nations[o].gold; ok = m.try_build(k, city.tile, o);
ck(ok && city.level === RULES.LEVEL_CAP && m.nations[o].gold < g0, `one below the cap: upgraded (${ok}), level ${city.level}, gold spent ${g0 - m.nations[o].gold}`);
console.log(bad ? "FAIL" : "PASS", "level_cap_check"); process.exit(bad ? 1 : 0);
