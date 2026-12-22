// node test/sim_run.mjs [ticks] : runs the JS sim and prints the owner hash and state every 500 ticks (target: seed 5516, 6000 ticks, owner 2271659563; was 2865149703 before a fallen capital's structures went to the conqueror)
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const want = Number(process.argv[2] || 6000), m = new Match(loadMap("world"), { seed: 5516 });
m.sim_start(); m.peace = 0.0; const t0 = Date.now(); let worst = 0;
for (let i = 1; i <= want; i++) {
  const t = Date.now(); m._sim_tick_whole(); worst = Math.max(worst, Date.now() - t);
  if (i % 500 === 0 || i === want) { let alive = 0; for (let id = 1; id < m.nations.length; id++) if (m.nations[id].alive && m.nations[id].land > 0) alive++; console.log("tick", i, "hash", m.ownerHash(), "alive", alive, "structs", m.structs.length, "attacks", m.attacks.length, "boats", m.boats.length, "traders", m.traders.length, "elapsed s", ((Date.now() - t0) / 1000).toFixed(0), "worst ms", worst); }
}
