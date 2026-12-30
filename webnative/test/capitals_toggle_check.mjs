// node test/capitals_toggle_check.mjs : opts.noCapitals (the solo menu's Capitals Off; a match for friends always) gives a match without capitals that still plays
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
let bad = 0; const ck = (ok, msg) => { if (!ok) { bad++; console.log("FAIL", msg); } };
const run = (opts, ticks) => { const m = new Match(loadMap("world"), { seed: 5516, ...opts }); m.sim_start(); m.begin_shields(); m.peace = 0.0; for (let i = 0; i < ticks; i++) m._sim_tick_whole(); return m; };
const on = run({}, 1500), off = run({ noCapitals: true }, 1500);
ck(on.sim_cap && on.sim_cap.on, "capitals on by default");
ck(off.sim_cap && !off.sim_cap.on, "noCapitals: no capitals");
let alive = 0; for (let id = 1; id < off.nations.length; id++) if (off.nations[id].alive && off.nations[id].land > 0) alive++;
ck(alive > 1, "the capitals-off match plays (" + alive + " nations alive)");
ck(off.capital_knockouts.size === 0, "no capital knockouts");
console.log(bad ? "FAIL" : "PASS", "capitals_toggle_check; hash on/off", on.ownerHash(), off.ownerHash()); process.exit(bad ? 1 : 0);
