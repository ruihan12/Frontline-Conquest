// node test/mrv_check.mjs : the MRV (build id 12) is upstream's Scattershot under its new name: the core flies to the aim and blasts there
// (atom crater, SAMs can shoot it down), and 4..6 warheads fly their own arcs from the silo to 28..46 full-size tiles round the aim,
// each landing 2 ticks after the last. (owner 2026-12-24, "restore the MRV to the upstream physics, keep the name change")
import { Match } from "../src/sim/match.js";
import * as RULES from "../src/sim/rules.js";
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
const n0 = m.missiles.length, launched = m.launch_nuke(1, 12, aim);
const core = m.missiles[n0], whs = m.missiles.slice(n0 + 1);
ok(launched && core && core.nk === RULES.N_MRV && core.mirv_bus === false, "the core is a plain MRV missile (no bus)");
ok(RULES.NUKE_INTERCEPT_P[RULES.N_MRV] === 1.0 && m.sim_ars.interceptable(core) === true, "the core can be intercepted");
ok(Math.abs(core.r - RULES.NUKE_OUTER_FULL[RULES.N_MRV] / m.sim_rules.k_lin) < 1e-6 && RULES.NUKE_OUTER_FULL[RULES.N_MRV] === 30.0, "its blast is an atom bomb's (30)");
ok(whs.length >= 1 && whs.length <= RULES.MRV_MAX && whs.every((w) => w.nk === RULES.N_WARHEAD), `${whs.length} warheads at launch (4-6 minus own / ally land)`);
let ringOk = true; for (const w of whs) { const d = Math.hypot(w.to[0] - ax, w.to[1] - ay); if (d < RULES.MRV_NEAR_FULL - 1.5 || d > RULES.MRV_FAR_FULL + 1.5) ringOk = false; }
ok(ringOk, "they land 28-46 tiles round the aim");
ok(whs.every((w, i) => w.ft >= core.ft + (i + 1) * 2 - 0 && w.lt === core.lt), "each lands 2 ticks after the last, never before the core");
for (let i = 0; i < 600 && m.missiles.length; i++) m._sim_tick_whole();
ok(m.missiles.length === 0, "every missile landed");
console.log(fails ? "MRV FAIL" : "MRV PASS"); process.exit(fails ? 1 : 0);
