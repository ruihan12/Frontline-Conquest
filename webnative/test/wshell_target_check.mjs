// node test/wshell_target_check.mjs : a warship shell's record carries where its target is, also after the target died (host/server.js wshellRecords)
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516 }); m.sim_start();
const ws = m.sim_ws; let fails = 0; const ok = (b, s) => { console.log(b ? "  ok  " : "  FAIL", s); if (!b) fails++; };
ok(typeof ws.unit_pos === "function", "sim_ws has unit_pos");
const dead = { kind: "ws", ref: { uid: 7, pos: [123.5, 45.5] } };
const p = ws.unit_pos(dead); ok(p[0] === 123.5 && p[1] === 45.5, "a dead ship keeps its last position");
console.log(fails ? "WSHELL FAIL" : "WSHELL PASS"); process.exit(fails ? 1 : 0);
