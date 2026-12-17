// node test/room_soak.mjs [ticks] : a hosted match for 4 people with random intents for a few thousand ticks; every 100 ticks each view's territory must equal the sim's (in its own id space)
import { Match } from "../src/sim/match.js";
import { Room } from "../src/host/room.js";
import { loadMap } from "./sim_data.mjs";
import { encode } from "../src/variant.js";
import { S, C, tilesPacket } from "../src/rep.js";
import zlib from "node:zlib";
const TICKS = +process.argv[2] || 3000, inflate = (u8) => new Uint8Array(zlib.inflateSync(u8));
const m = new Match(loadMap("world"), { seed: 77, bots: 20 }); m._start_game();
const P = 4, own = [...Array(P)].map(() => new Int32Array(m.W * m.H)), bytes = new Array(P).fill(0), pend = [...Array(P)].map(() => []);
const room = new Room(m, (p, u8) => { bytes[p] += u8.length; if (u8[0] === S.SNAPSHOT || u8[0] === S.DELTA) { if (u8[0] === S.SNAPSHOT) own[p].fill(0); const r = tilesPacket(inflate(u8.subarray(1))); for (let i = 0; i < r.tiles.length; i++) own[p][r.tiles[i]] = r.owners[i]; } }, { maxHumans: P });
const send = (p, t, d) => { const e = encode(d), b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); room.onMessage(p, b); };
for (let p = 0; p < P; p++) send(p, C.JOIN, { name: "p" + p });
const N = [...room.seats.values()].map((s) => s.nid), sw = (id, my) => (my <= 1 || id <= 0 ? id : id === 1 ? my : id === my ? 1 : id);
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
const land = []; for (let i = 0; i < m.W * m.H; i += 997) if (m.owner_map[i] === 0) land.push(i);
for (let p = 0; p < P; p++) send(p, C.INTENT, { type: "spawn", tile: land[Math.floor(rnd() * land.length)], seq: 1 });
let bad = 0, checks = 0, t0 = Date.now(), seq = 2;
for (let i = 0; i < 60; i++) room.frame(0.1);
for (let tick = 0; tick < TICKS && !room.ended; tick++) {
  if (tick % 7 === 0) { const p = Math.floor(rnd() * P), n = m.nations[N[p]], k = rnd(); const t = Math.floor(rnd() * m.W * m.H);
    if (k < 0.5) send(p, C.INTENT, { type: "attack", tile: t, ratio: 0.2 + rnd() * 0.4, seq: seq++ });
    else if (k < 0.7) { n.gold += 1e6; send(p, C.INTENT, { type: "build", kind: ["city", "port", "factory", "defense", "sam"][Math.floor(rnd() * 5)], tile: t, seq: seq++ }); }
    else if (k < 0.8) { n.gold += 5e6; send(p, C.INTENT, { type: "nuke", kind: "atom", tile: t, seq: seq++ }); }
    else if (k < 0.9) send(p, C.INTENT, { type: "ally_request", target: 1 + Math.floor(rnd() * P), seq: seq++ });
    else send(p, C.INTENT, { type: "boat", tile: t, ratio: 0.3, seq: seq++ }); }
  room.frame(0.1);
  if (tick % 100 === 99 && !room.ended) { for (let p = 0; p < P; p++) { let d = 0; for (let j = 0; j < own[p].length; j++) if (own[p][j] !== (m.owner_map[j] > 0 ? sw(m.owner_map[j], N[p]) : 0)) d++; checks++; if (d) { bad++; console.log(`tick ${tick} view ${p}: ${d} tiles differ`); } } }
}
const sec = (Date.now() - t0) / 1000;
console.log(`ticks ${m.ticks_done} state ${m.state} ended ${room.ended} checks ${checks} bad ${bad} in ${sec.toFixed(0)} s, ${(sec / Math.max(1, m.ticks_done) * 1000).toFixed(1)} ms/tick; kB per person per sec (game time): ${bytes.map((b) => (b / 1024 / (m.ticks_done / 10)).toFixed(0)).join(" ")}`);
console.log(bad ? "ROOM_SOAK FAIL" : "ROOM_SOAK PASS");
