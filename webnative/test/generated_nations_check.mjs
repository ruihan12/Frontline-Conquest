// node test/generated_nations_check.mjs : the four maps with no authored nations (Baikal Nuke Wars, More Than Luck, Ommatrypta, Titan) start a match with generated nations (was "generated maps are not ported")
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
let bad = 0; const ck = (ok, msg) => { if (!ok) { bad++; console.log("FAIL", msg); } };
for (const [id, mi] of [["of_baikalnukewars", 20], ["of_morethanluck", 21], ["of_ommatrypta", 22], ["of_titan", 23]]) {
  let m; try { m = new Match(loadMap(id), { seed: 5516, mapIndex: mi }); m.sim_start(); m.begin_shields(); m.peace = 0.0; for (let i = 0; i < 300; i++) m._sim_tick_whole(); } catch (e) { ck(false, id + ": " + e.message); continue; }
  const prot = m.nations.filter((n) => n && n.prot).length, placed = m.nations.filter((n) => n && n.prot && n.spawn_tile >= 0).length;
  ck(prot >= 20 && placed >= prot * 0.5, `${id}: ${prot} generated nations, ${placed} placed`);
}
console.log(bad ? "FAIL" : "PASS", "generated_nations_check"); process.exit(bad ? 1 : 0);
