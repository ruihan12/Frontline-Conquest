// node test/ruins_blast_check.mjs : an unclaimed ruin (a fallen nation's structure) inside a nuke's outer radius is destroyed; one outside stays
// (owner 2026-12-24, "unclaimed abandoned structures cannot be destroyed by nukes")
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516 }); m.sim_start(); m.peace = 0.0;
let fails = 0; const ok = (b, s) => { console.log(b ? "  ok  " : "  FAIL", s); if (!b) fails++; };
for (let i = 0; i < 160; i++) m._sim_tick_whole();
const N = m.W * m.H, om = m.owner_map, W = m.W;
const own = (o) => { for (let t = 0; t < N; t++) if (om[t] === o) return t; return -1; };
const c0 = own(1), cx = c0 % W, cy = Math.floor(c0 / W);
for (let dy = -25; dy <= 25; dy++) for (let dx = -25; dx <= 25; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= W || y >= m.H) continue; const t = y * W + x; if (om[t] === 0) m._set_owner(t, 1); }
let silo = -1; m.nations[1].gold = 5e7; for (let t = 0; t < N && silo < 0; t++) if (om[t] === 1 && m.build_req(5, t, 1) === "" && m.try_build(5, t, 1)) silo = t;
ok(silo >= 0, "a silo is placed");
const st = m.struct_at.get ? m.struct_at.get(silo) : m.struct_at[silo]; if (st) st.bt = 0.0;
let foe = 2; while (foe < m.nations.length && !(m.nations[foe].alive && own(foe) >= 0)) foe++;
const aim = own(foe), ax = (aim % W) + 0.5, ay = Math.floor(aim / W) + 0.5; m.nations[1].gold = 5e7;
// ruins sit on unowned tiles; land gets claimed within a few ticks of the sim running (a claimed ruin becomes a structure), so the test uses owned tiles (never claimed again): near the aim (inside the blast) and far from it (outside)
const dist = (t) => Math.hypot((t % W) - (aim % W), ((t / W) | 0) - ((aim / W) | 0));
let inT = -1, outT = -1; for (let t = 0; t < N; t++) { if (om[t] <= 0) continue; const d = dist(t); if (inT < 0 && d >= 2 && d <= 12) inT = t; if (outT < 0 && d >= 120 && d <= 140) outT = t; }
ok(inT >= 0 && outT >= 0, "owned tiles found inside and outside the blast");
m.ruins.set(inT, [0, 1]); m.ruins.set(outT, [0, 1]);
const launched = m.launch_nuke(1, 7, aim); ok(launched, "an atom bomb is launched at the aim");
for (let i = 0; i < 600 && m.missiles.length; i++) m._sim_tick_whole();
ok(!m.ruins.has(inT), "a ruin inside the blast is gone");
ok(m.ruins.has(outT), "a ruin 120+ tiles away stays");
console.log(fails ? "RUINS FAIL" : "RUINS PASS"); process.exit(fails ? 1 : 0);
