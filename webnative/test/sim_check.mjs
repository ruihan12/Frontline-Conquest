// node test/sim_check.mjs [ticks] : the JS sim against Godot's seeded match (test/sim_trace.txt from test/sim_trace.gd)
import { Match } from "../src/sim/match.js";
import { loadMap, loadTrace } from "./sim_data.mjs";
const { t0, ticks } = loadTrace(); const m = new Match(loadMap("world"), { seed: 5516 });
const t = Date.now(); m.sim_start(); console.log("start ms", Date.now() - t);
let bad = 0; const chk = (what, a, b) => { if (a !== b) { bad++; console.log("MISMATCH", what, "js", a, "godot", b); } };
chk("W", m.W, t0.W); chk("land_total", m.land_total, t0.land_total); chk("nations", m.nations.length, t0.n); chk("start", m.start_tile, t0.start);
chk("owner hash", m.ownerHash(), t0.hash);
t0.nations.forEach((e, i) => { const n = m.nations[i + 1]; if (!n) return; if (n.name !== e[0] || n.land !== e[1] || n.troops !== e[2] || (n.spawn_tile ?? -1) !== e[3] || n.alive !== e[4]) { if (bad++ < 8) console.log("nation", i + 1, e, n.name, n.land, n.troops, n.spawn_tile, n.alive); } });
let colBad = 0; t0.nations.forEach((e, i) => { const n = m.nations[i + 1]; if (n && (n.color.r * 255 | 0) !== parseInt(e[5].slice(0, 2), 16) && Math.abs(Math.round(n.color.r * 255) - parseInt(e[5].slice(0, 2), 16)) > 1) colBad++; });
console.log("colour red differs on", colBad, "nations");
console.log(bad ? "SIM_CHECK FAIL (" + bad + ")" : "SIM_CHECK PASS (start)");
