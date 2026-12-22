// node test/strike_intent_check.mjs : an Air Strike / Railgun shot ordered the way the UI orders it ({type:"build", kind:"airstrike"|"slug"}) through
// src/host/server.js: the kind names must map to the airfield / railgun ids (14 / 15, client/game_state.gd BUILD_ID), not to ids with no BUILD_DATA row
// (it was 16 / 19: try_build -> build_cost read BUILD_DATA[19][2] and the offline match's worker died, "Cannot read properties of undefined (reading '2')").
import { Match } from "../src/sim/match.js";
import { Server } from "../src/host/server.js";
import { loadMap } from "./sim_data.mjs";
import { encode } from "../src/variant.js";
import { C } from "../src/rep.js";
const m = new Match(loadMap("world"), { seed: 5516 }); m._start_game(); m.peace = 0.0;
const srv = new Server(m, () => {}, 0);
const send = (t, d) => { const e = encode(d); const b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); srv.onMessage(b); };
send(C.JOIN, { name: "t" });
let sp = -1; for (let i = 0; i < m.owner_map.length && sp < 0; i += 997) if (m.owner_map[i] === 0 && !m._start_too_close(i, 1)) sp = i; // (a pick within 30 tiles of another start is refused)
send(C.INTENT, { type: "spawn", tile: sp, seq: 1 });
for (let i = 0; i < 400; i++) srv.frame(0.1);
m.nations[1].gold = 1e12;
// my tile and the enemy tile closest to it (an air strike has a reach), the airfield on my tile and the railgun beside it
const W = m.W, mine = [], foes = []; for (let i = 0; i < m.owner_map.length; i += 3) { const o = m.owner_map[i]; if (o === 1 && !m.struct_at.has(i)) mine.push(i); else if (o > 1) foes.push(i); }
let a = -1, foe = -1, bd = 1e18; for (const f of foes) for (const t of mine) { const d = Math.abs((f % W) - (t % W)) + Math.abs(((f / W) | 0) - ((t / W) | 0)); if (d < bd) { bd = d; a = t; foe = f; } }
const fin = (k, t) => { m._struct_add(k, t, 1); const st = m.struct_at.get(t); st.bt = 0; return st; };
let r = mine.find((t) => t !== a && !m.struct_at.has(t));
fin(14, a); fin(15, r);
const notes = []; const nt = m.notify_to.bind(m); m.notify_to = (to, text, kind) => { if (to === 1) notes.push(text); return nt(to, text, kind); };
let fails = 0; const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, extra); if (!ok) fails++; };
for (const [kind, label] of [["airstrike", "Air Strike"], ["slug", "Railgun shot"]]) {
  const before = m.sim_ars.stats.strikes; let threw = "";
  try { send(C.INTENT, { type: "build", kind, tile: foe, seq: 9 }); for (let i = 0; i < 5; i++) srv.frame(0.1); } catch (e) { threw = e.message; }
  check(label + " order does not throw", threw === "", threw);
  check(label + " launches a strike", m.sim_ars.stats.strikes > before, `strikes ${before} -> ${m.sim_ars.stats.strikes}; notes: ${JSON.stringify(notes.splice(0))}`);
}
console.log(fails ? "STRIKE_INTENT FAIL" : "STRIKE_INTENT PASS"); process.exit(fails ? 1 : 0);
