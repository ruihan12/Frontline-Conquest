// node test/sim_check.mjs [ticks] : the JS sim against Godot's seeded match (test/sim_trace.txt from test/sim_trace.gd)
import { Match } from "../src/sim/match.js";
import { loadMap, loadTrace } from "./sim_data.mjs";
const want = Number(process.argv[2] || 5);
const { t0, ticks } = loadTrace(process.env.TRACE || "sim_trace.txt"); const m = new Match(loadMap("world"), { seed: 5516 });
let t = Date.now(); m.sim_start(); m.peace = 0.0; console.log("start ms", Date.now() - t);
let bad = 0; const chk = (what, a, b) => { if (String(a) !== String(b)) { bad++; console.log("MISMATCH", what, "js", a, "godot", b); return false; } return true; };
chk("W", m.W, t0.W); chk("land_total", m.land_total, t0.land_total); chk("nations", m.nations.length, t0.n); chk("start", m.start_tile, t0.start);
chk("owner hash", m.ownerHash(), t0.hash); chk("rng after start", Number(m.rng.stateString()), t0.rng);
const state = () => {
  let tr = 0, gd = 0, alive = 0;
  for (let id = 1; id < m.nations.length; id++) { const n = m.nations[id]; tr += n.troops * ((id % 13) + 1); gd += n.gold * ((id % 7) + 1); if (n.alive && n.land > 0) alive++; }
  return [tr.toFixed(4), gd.toFixed(4), alive, m.structs.length, m.attacks.length, m.boats.length, m.traders.length].join(" ");
};
if (bad) { console.log("SIM_CHECK FAIL at start"); process.exit(1); }
for (let i = 1; i <= want; i++) {
  t = Date.now(); m._sim_tick_whole(); const ms = Date.now() - t; const g = ticks[i - 1]; if (!g) break; g.state = [g.troops, g.gold, g.alive, g.structs, g.attacks, g.boats, g.traders].join(" ");
  const ok = [chk("hash@" + i, m.ownerHash(), g.hash), chk("rng@" + i, m.rng.stateString(), g.rng), chk("state@" + i, state(), g.state)].every(Boolean);
  console.log("tick", i, ms + " ms", ok ? "ok" : "DIVERGED"); if (!ok) { console.log("js", m.ownerHash(), m.rng.stateString(), state()); console.log("godot", g.hash, g.rng, g.state); process.exit(1); }
}
console.log("SIM_CHECK PASS", want, "ticks");
