// node test/bots_check.mjs : bot players in the JS sim: 30 bots join a world match, spawn, play 600 ticks, and grow without errors.
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516, bots: 30 }); m.sim_start(); m.peace = 0.0;
const bots = m.nations.map((n, i) => (n && n.bot ? i : 0)).filter(Boolean), smart = bots.filter((i) => m.nations[i].skill === 1);
console.log("bots", bots.length, "smart", smart.length, "names", bots.slice(0, 4).map((i) => m.nations[i].name).join(","), "solo", m.is_solo());
const t0 = bots.reduce((a, i) => a + m.nations[i].land, 0);
for (let k = 0; k < 600; k++) m._sim_tick_whole();
const t1 = bots.reduce((a, i) => a + m.nations[i].land, 0), alive = bots.filter((i) => m.nations[i].alive).length;
console.log("bot land", t0, "->", t1, "alive", alive, "shields", m.shield_until.size);
if (bots.length !== 30 || smart.length !== 2 || t1 <= t0) { console.log("FAIL"); process.exit(1); } console.log("ok");
