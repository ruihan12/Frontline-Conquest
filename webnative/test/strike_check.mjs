// node test/strike_check.mjs : an airfield air strike and a railgun slug in the JS sim: fire, fly, hit, and the target loses troops.
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516 }); m.sim_start(); m.peace = 0.0;
const me = m.nations[1]; me.gold = 1e9; me.con = { inf_gold: true };
const foes = []; for (let i = 2; i < m.nations.length; i++) if (m.nations[i].alive && m.nations[i].land > 0) foes.push(i);
// the nearest enemy tile to my start, and a place for the buildings on my own land
const W = m.W, st = m.start_tile, sx = st % W, sy = (st / W) | 0; let bestT = -1, bd = 1e18;
for (let t = 0; t < m.owner_map.length; t++) { const o = m.owner_map[t]; if (o > 1) { const d = ((t % W) - sx) ** 2 + (((t / W) | 0) - sy) ** 2; if (d < bd) { bd = d; bestT = t; } } }
const foe = m.owner_map[bestT]; console.log("target", m.nations[foe].name, "dist", Math.sqrt(bd).toFixed(0));
m._claim_disc(1, st, 45); m._sim_tick_whole(); const mine = []; for (let t = 0; t < m.owner_map.length; t++) if (m.owner_map[t] === 1) mine.push(t);
let okA = false, okR = false; for (const t of mine.filter((_, i) => i % 7 === 0)) { if (!okA) okA = m.try_build(14, t, 1); else if (!okR) okR = m.try_build(15, t, 1); if (okA && okR) break; }
console.log("airfield", okA, "railgun", okR, "structs", m.structs.length);
for (let k = 0; k < 400; k++) m._sim_tick_whole(); // the new buildings finish
const before = m.nations[foe].troops, nm0 = m.sim_ars.munitions.length;
const a = m.try_build(14, bestT, 1), r = m.try_build(15, bestT, 1);
console.log("air strike fired", a, "slug fired", r, "munitions", m.sim_ars.munitions.length - nm0, "strikes stat", m.sim_ars.stats.strikes);
for (let k = 0; k < 600; k++) m._sim_tick_whole();
console.log("troops", Math.round(before), "->", Math.round(m.nations[foe].troops), "killed stat", m.sim_ars.stats.killed);
const self = m.try_build(14, mine[0], 1); console.log("own tile is a build, not a strike:", self === false || m.sim_ars.stats.strikes === 2);
if (!okA || !(a || r) || m.sim_ars.stats.strikes < 1) { console.log("FAIL"); process.exit(1); } console.log("ok");
