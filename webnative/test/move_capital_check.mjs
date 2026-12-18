// node test/move_capital_check.mjs : the JS sim's move_capital (sim/capitals.gd move_capital) on a fresh match
import { Match } from "../src/sim/match.js"; import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516 }); m.sim_start(); m.peace = 0.0;
let bad = 0; const ok = (c, w) => { if (!c) bad++; console.log(c ? "  ok  " : "  FAIL", w); };
const c = m.sim_cap, me = 1, t0 = c.caps.get(me).tile, om = m.owner_map, N = om.length;
const own = (avoid) => { for (let t = 0; t < N; t++) if (om[t] === me && !m.struct_at.has(t) && !avoid.includes(t)) return t; return -1; };
const t1 = own([t0]); m._struct_add(0, t1, me); m.struct_at.get(t1).bt = 0.0;
ok(c.move_capital(me, t1) === "Wait for the first minute to end", "no move in the first minute");
for (let i = 0; i < 620; i++) m._sim_tick_whole();
m.nations[me].gold = 1e6; ok(c.move_capital(me, t1) === "Not enough gold" && c.caps.get(me).tile === t0, "5M gold needed");
m.nations[me].gold = 6e6; ok(c.move_capital(me, t0) === "That is already your capital", "not onto itself");
const t2 = own([t0, t1]); m._struct_add(1, t2, me); m.struct_at.get(t2).bt = 0.0; ok(c.move_capital(me, t2) === "Pick one of your own cities", "only a city");
ok(c.move_capital(me, t1) === "" && c.caps.get(me).tile === t1 && c.by_tile.get(t1) === me && !c.by_tile.has(t0), "moved");
ok(Math.abs(m.nations[me].gold - 1e6) < 1, "5M paid"); ok(c.is_capital_struct(m.struct_at.get(t1)) && !c.is_capital_struct(m.struct_at.get(t0)), "new city is the capital");
m.nations[me].gold = 9e6; ok(c.move_capital(me, t0) === "Wait a moment before moving the capital again", "cooldown");
for (let i = 0; i < 610; i++) m._sim_tick_whole(); m.nations[me].gold = 9e6; c.caps.get(me).shield = false; ok(c.move_capital(me, t0) === "Your capital's shield is spent", "spent shield"); c.caps.get(me).shield = true;
ok(c.move_capital(me, t0) === "" && c.caps.get(me).tile === t0, "and back");
for (let i = 0; i < 5; i++) m._sim_tick_whole(); ok(m.nations[me].alive && c.caps.has(me), "still standing");
console.log(bad ? "MOVE_CAPITAL FAIL" : "MOVE_CAPITAL PASS"); process.exit(bad ? 1 : 0);
