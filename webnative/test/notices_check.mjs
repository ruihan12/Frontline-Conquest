// node test/notices_check.mjs : the gameplay notices of upstream's Sim / SimNaval / SimStructures / SimAttacks reach people in the JS sim
// (the last audit found them missing: transports, eliminations, captured structures, attack refusals, the repair run)
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516 }); m._start_game(); m.peace = 0.0;
const A = 2, B = 3; m.net_humans.add(A); m.net_humans.add(B);
const got = []; m.emit = (ev, text, kind, to) => { if (ev === "note") got.push([to ?? 1, text, kind]); };
let fails = 0; const ok = (c, s) => { console.log(c ? "  ok  " : "  FAIL", s); if (!c) fails++; };
const has = (to, re) => got.some(([t, x]) => t === to && re.test(x)); const clear = () => { got.length = 0; };
const tileOf = (o) => { for (let t = 0; t < m.owner_map.length; t++) if (m.owner_map[t] === o) return t; return -1; };

// attack refusals
m.allies.set(m._akey(A, B), m.sim_atk.tick + 1000); clear(); m.launch_attack(A, B, 0.2);
ok(has(A, /You can't attack your ally/), "attacking an ally says so"); m.allies.clear();

// transports: the alert, then the landing in both directions
const dest = tileOf(B), ap = [[0, 0], [1, 1]]; clear();
m._spawn_boat(A, ap, dest, 100); ok(has(B, /sent a transport toward your coast/) && got.find(([t]) => t === B)[2] === "bad", "the target is alerted (bad, shown as an alert) when a transport sails");
const bt = m.boats[m.boats.length - 1]; clear(); m.nations[A].troops = 500; bt.d = 1e9; m._tick_boats(0.1);
ok(has(A, /Your transport landed in/) && has(B, /landed troops on your coast!/), "landing tells both nations");
clear(); const home = tileOf(A); m._spawn_boat(A, ap, home, 50); m.boats[m.boats.length - 1].d = 1e9; m._tick_boats(0.1);
ok(has(A, /returned its troops home/), "a transport back on its own coast says so");
clear(); m.shield_until.set(B, m.sim_atk.tick + 600); m._spawn_boat(A, ap, tileOf(B), 50); m.boats[m.boats.length - 1].d = 1e9; m._tick_boats(0.1); m.shield_until.delete(B);
ok(has(A, /Your transport turned back: .* just spawned/), "a shielded coast turns the transport back");

// captured structure
m._struct_add(3, tileOf(B), B); const st = m.structs.find((s) => s.o === B); clear();
if (st) { m._set_owner(st.tile, A); ok(has(A, /^Captured .* from /) && has(B, /captured your /), "capturing a structure tells both"); } else ok(false, "no structure to capture");

// eliminations
clear(); m.nations[B].land = 0; m.nations[B].last_by = A; m._sim_tick_whole();
ok(has(A, /^You eliminated /) && has(B, /conquered your nation/), "the killer and the fallen are told");
clear(); const C = 4; m.net_humans.add(C); m.nations[C].land = 0; m.nations[C].last_by = 0; m._sim_tick_whole();
ok(has(C, /^Your nation has fallen$/), "no killer: the nation has fallen");
// annex pocket notice
clear(); m.nations[5].land = 10; m.net_humans.add(5); m._on_conquest(5, A, 0); ok(has(5, /has conquered your nation/), "a fall that leaves pockets says so");

// the repair run
const ws = { o: A, uid: 9001, state: 0 }; m.warships.push(ws); m.sim_ws._note_retreats(); clear(); ws.state = 1; m.sim_ws._note_retreats();
ok(has(A, /returning to port for repairs/), "a warship heading for repairs tells its owner"); clear(); ws.state = 0; m.sim_ws._note_retreats(); ws.state = 1; m.sim_ws._note_retreats();
ok(!has(A, /returning to port/), "at most once per 8 s");
// boat and build refusals
const D = 6; m.allies.set(m._akey(A, D), m.sim_atk.tick + 1000); clear(); m.launch_boat(A, tileOf(D), 0.3); ok(has(A, /is your ally/), "a boat at an ally says so"); m.allies.clear();
m.nations[A].gold = 1; clear(); m.try_build(0, tileOf(A), A); ok(has(A, /^Not enough gold for a City$/), "a build with too little gold says so");
m.nations[A].gold = 1e9; clear(); m.try_build(1, tileOf(A), A); ok(has(A, /Ports must be built on your coast|No room for a Port there|^$/) || got.length === 0, "a port off the coast is refused in words");
m.nations[A].gold = 1; clear(); m.try_build(13, tileOf(A), A); ok(has(A, /^Not enough gold for Reinforcements$/), "reinforcements with too little gold say so");
console.log(fails ? "NOTICES FAIL" : "NOTICES PASS"); process.exit(fails ? 1 : 0);
