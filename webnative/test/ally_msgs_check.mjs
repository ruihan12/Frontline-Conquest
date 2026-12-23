// node test/ally_msgs_check.mjs : the alliance notices of upstream SimState / Sim (and game/diplomacy.gd) reach the players in the JS sim
import { Match } from "../src/sim/match.js";
import { loadMap } from "./sim_data.mjs";
const m = new Match(loadMap("world"), { seed: 5516 }); m._start_game(); m.peace = 0.0;
const got = []; m.notify_to = (to, text) => got.push([to, text]);
let fails = 0; const ok = (c, s) => { console.log(c ? "  ok  " : "  FAIL", s); if (!c) fails++; };
const has = (to, re) => got.some(([t, x]) => t === to && re.test(x)); const A = 2, B = 3;
m.propose_alliance(A, B); ok(has(A, /Alliance request sent to/), "request sent notice");
m.ally_reply(B, A, false); ok(has(A, /declined your alliance/), "declined notice");
m.ally_requests.set(A * 1024 + B, m.sim_atk.tick - 1e6); m.step_diplomacy ? m.step_diplomacy() : null;
m.form_alliance(A, B); ok(has(A, /You are now allied with/) && has(B, /You are now allied with/), "allied notice to both");
m.allies.set(m._akey(A, B), m.sim_atk.tick + 10); ok(m.extend_alliance(A, B) === "asked" && has(B, /wants to renew your alliance/), "renewal asked notice");
ok(m.extend_alliance(B, A) === "renewed" && has(A, /was renewed/) && has(B, /was renewed/), "renewed notice");
m.end_alliance(A, B, 0, true); ok(has(A, /has expired/) && has(B, /has expired/), "expired notice");
m.form_alliance(A, B); m.break_alliance(A, B); ok(has(A, /you are a traitor for 45 s/) && has(B, /betrayed you!/), "betrayal notices (traitor, victim)");
console.log(fails ? "ALLY_MSGS FAIL" : "ALLY_MSGS PASS"); process.exit(fails ? 1 : 0);
