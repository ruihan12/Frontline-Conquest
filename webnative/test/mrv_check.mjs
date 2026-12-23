// node test/mrv_check.mjs : the MRV (build id 12) is a bus like the MIRV: one missile at launch, it splits two-thirds into its flight
// into 4..6 warheads, the first on the aim and the rest 12..20 full-size tiles round it, each blasting MRV_WARHEAD_FULL;
// the bus can't be shot down. (owner 2026-12-23)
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
ok(launched && m.missiles.length === n0 + 1, "one missile at launch (the bus), no warheads yet");
const bus = m.missiles[n0]; ok(bus.nk === RULES.N_MRV && bus.mirv_bus === true, "it is a bus of kind MRV");
ok(RULES.NUKE_INTERCEPT_P[RULES.N_MRV] === 0.0 && m.sim_ars.interceptable(bus) === false, "the bus can't be intercepted");
const lt = bus.lt, ft = bus.ft, split = lt + RULES.mirv_split_k(ft); let at = -1;
for (let i = 0; i < ft + 3; i++) { m._sim_tick_whole(); if (!m.missiles.includes(bus)) { at = m.sim_atk.tick; break; } }
ok(at === split, `the bus splits two-thirds into its flight (${at} = ${lt} + ${split - lt} of ${ft})`);
const whs = m.missiles.filter((w) => w.nk === RULES.N_WARHEAD && w.lt === at && w.mirv);
ok(whs.length >= 1 && whs.length <= RULES.MRV_MAX, `${whs.length} warheads (at most ${RULES.MRV_MAX})`);
ok(whs.length > 0 && whs[0].to[0] === ax && whs[0].to[1] === ay, "the first is on the aim");
let ringOk = true; for (let i = 1; i < whs.length; i++) { const d = Math.hypot(whs[i].to[0] - ax, whs[i].to[1] - ay); if (d < RULES.MRV_NEAR_FULL - 1.5 || d > RULES.MRV_FAR_FULL + 1.5) ringOk = false; }
ok(ringOk, "the others land 12-20 tiles round the aim");
ok(whs.every((w, i) => Math.abs(w.r - RULES.MRV_WARHEAD_FULL) < 1e-6 && w.from[0] === whs[0].from[0] && w.from[1] === whs[0].from[1]), "all blast 22 tiles and leave from the split point");
for (let i = 0; i < 400 && m.missiles.length; i++) m._sim_tick_whole();
ok(m.missiles.length === 0, "every warhead landed");
console.log(fails ? "MRV FAIL" : "MRV PASS"); process.exit(fails ? 1 : 0);
