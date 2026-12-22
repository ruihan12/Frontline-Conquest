// node test/conquest_check.mjs : when a nation falls (owner 2026-12-22): its structures are not handed to the conqueror, they become ruins anyone
// can claim by taking the tile (same level, finished), and the attackers' troops go on into the neutral land instead of home. Mirrors sim/capitals.gd _wipe.
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
import { Server } from "../src/host/server.js";
import { decode } from "../src/variant.js";
import { inflateSync } from "../src/inflate.js";
const m = new Match(loadMap("world"), { seed: 5516 }); m.sim_start(); m.peace = 0.0; for (let i = 0; i < 700; i++) m._sim_tick_whole();
let fails = 0; const ok = (c, s) => { console.log(c ? "  ok  " : "  FAIL", s); if (!c) fails++; };
const W = m.W, om = m.owner_map, c = m.sim_cap;
// a victim with a non-capital structure, and an attacker whose land touches the victim's
let v = 0, a = 0, vt = -1;
for (const st of m.structs) { const o = st.o; if (o > 1 && m.nations[o].alive && !c.is_capital_struct(st)) { // its owner as the victim; an alive neighbour as the attacker
  const n = m.nations[o], bb = n.bb; let found = 0; for (let y = bb.y; y < bb.y + bb.h && !found; y++) for (let x = bb.x; x < bb.x + bb.w; x++) { const i = y * W + x; if (om[i] !== o) continue; for (const d of [1, -1, W, -W]) { const j = i + d; if (j >= 0 && j < om.length && om[j] > 0 && om[j] !== o && m.nations[om[j]].alive) { found = om[j]; break; } } if (found) break; }
  if (found) { v = o; a = found; vt = st.tile; break; } } }
ok(v > 0 && a > 0, `victim ${v}, attacker ${a}, a structure on tile ${vt}`);
const vStructs = m.structs.filter((s) => s.o === v && !c.is_capital_struct(s)).map((s) => [s.tile, s.k, s.level ?? 1]);
m.nations[a].troops += 1e6; const troopsBefore = m.nations[a].troops; const atk = m.sim_atk.start(a, v, 200000); m.nations[a].troops -= 0; 
ok(!!m.sim_atk.attack_between(a, v), "an attack on the victim runs");
const sent = atk ? atk.troops : 0;
const aLandBefore = m.nations[a].land;
c._wipe(v, a);
ok(om[vt] === 0 || om[vt] === a, "the victim's structure tile is not the conqueror's by right: neutral now (" + om[vt] + ")");
ok(om[vt] === 0 && !m.struct_at.has(vt), "the structure is not standing for the conqueror");
ok(m.ruins.size >= 1 && m.ruins.has(vt), `ruins recorded (${m.ruins.size}) including the tile`);
const carried = m.sim_atk.attack_between(a, 0);
ok(!!carried && carried.troops > 0, "the attack goes on, now at neutral land, troops " + (carried ? Math.round(carried.troops) : 0) + " of " + Math.round(sent));
ok(!m.sim_atk.attack_between(a, v), "no attack on the fallen nation is left");
// the viewer is told: the lists packet carries the ruins (tile, kind, level) so they draw as grey plates
{ const srv = new Server(m, () => {}, 0); const pkt = srv.listsPkt(["structs", "ruinlist"]); const L = decode(inflateSync(pkt));
  const rl = L.ruinlist || []; const r0 = rl.find((r) => r.tile === vt);
  ok(rl.length === m.ruins.size && !!r0, `ruinlist on the wire: ${rl.length} of ${m.ruins.size}, tile ${vt} ${r0 ? "kind " + r0.k + " level " + r0.level : "missing"}`); }
// anyone takes the tile: the structure comes back for them, same level, finished
const [t0, k0, l0] = vStructs.find((s) => s[0] === vt); m._set_owner(vt, a);
const cs = m.struct_at.get(vt); ok(!!cs && cs.o === a && cs.k === k0 && (cs.level ?? 1) === l0 && cs.bt === 0, `claimed by the taker: kind ${cs && cs.k}/${k0}, level ${cs && cs.level}/${l0}, finished ${cs && cs.bt === 0}`);
ok(!m.ruins.has(vt), "the ruin is used up");
console.log(fails ? "CONQUEST FAIL" : "CONQUEST PASS"); process.exit(fails ? 1 : 0);
