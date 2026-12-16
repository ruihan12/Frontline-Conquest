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
const N = m.W * m.H, om = m.owner_map, W = m.W;
const firstOwned = (o, from = 0) => { for (let t = from; t < N; t++) if (om[t] === o) return t; return -1; };
const act = (i) => {
  if (i % 100 === 20) { let tgt = -1; for (let t = 0; t < N; t++) if (om[t] === 0 && ((t % W > 0 && om[t - 1] === 1) || (t % W < W - 1 && om[t + 1] === 1) || (t >= W && om[t - W] === 1) || (t < N - W && om[t + W] === 1))) { tgt = t; break; } if (tgt >= 0) console.log("ACT", i, "attack", tgt, m.intent_attack(1, tgt, 0.5)); }
  if (i === 150) { m.nations[1].gold = 5000000.0; for (const k of [0, 1, 2, 5, 4, 3]) { let from = 0; for (let tr = 0; tr < 60; tr++) { const t = firstOwned(1, from); if (t < 0) break; if (m.try_build(k, t, 1)) { console.log("ACT", i, "build", k, t); break; } from = t + 1; } } }
  if (i === 300) console.log("ACT", i, "ally", m.propose_alliance(1, 2));
  if (i === 400) { const t5 = firstOwned(5); if (t5 >= 0) console.log("ACT", i, "boat", t5, m.launch_boat(1, t5, 0.3)); }
  if (i === 1000) { m.nations[1].gold = 9000000.0; const t3 = firstOwned(3); if (t3 >= 0) console.log("ACT", i, "nuke", t3, m.launch_nuke(1, 7, t3)); }
};
for (let i = 1; i <= want; i++) {
  if (process.env.PLAYER) act(i - 1);
  t = Date.now(); m._sim_tick_whole(); const ms = Date.now() - t; const g = ticks[i - 1]; if (!g) break; g.state = [g.troops, g.gold, g.alive, g.structs, g.attacks, g.boats, g.traders].join(" ");
  const ok = [chk("hash@" + i, m.ownerHash(), g.hash), chk("rng@" + i, m.rng.stateString(), g.rng), chk("state@" + i, state(), g.state)].every(Boolean);
  console.log("tick", i, ms + " ms", ok ? "ok" : "DIVERGED"); if (!ok) { console.log("js", m.ownerHash(), m.rng.stateString(), state()); console.log("godot", g.hash, g.rng, g.state); process.exit(1); }
}
console.log("SIM_CHECK PASS", want, "ticks");
