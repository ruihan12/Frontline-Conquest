// node test/capital_flush_check.mjs : SimCapitals.flush puts back a capital's safe zone after a nuke it absorbed. It threw "g.fallout_t.delete is not a function"
// (fallout_t is a Float32Array) and stopped the offline sim for good, so the game froze; the GDScript twin erased by value and shifted the heat array.
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516 }); m.sim_start(); m.peace = 0.0; for (let i = 0; i < 700; i++) m._sim_tick_whole();
const c = m.sim_cap; let fails = 0; const ok = (b, s) => { console.log(b ? "  ok  " : "  FAIL", s); if (!b) fails++; };
const [id, cap] = [...c.caps][0]; const t = cap.tile;
m.fallout[t] = 1; m.fallout_list.add ? m.fallout_list.add(t) : m.fallout_list.set(t, true); m.fallout_hot.set(t, true);
c._zones.set(id, [[t, m.owner_map[t], 0, null]]); c._absorbed.set(id, true);
let threw = ""; try { c.flush(); } catch (e) { threw = e.message; }
ok(threw === "", "flush does not throw " + threw);
ok(m.fallout[t] === 0 && !m.fallout_hot.has(t), "the tile's fallout and glow entry are cleared");
console.log(fails ? "CAPITAL_FLUSH FAIL" : "CAPITAL_FLUSH PASS"); process.exit(fails ? 1 : 0);
