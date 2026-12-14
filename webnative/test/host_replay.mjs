// node test/host_replay.mjs <out.fcr> [ticks] : plays a match through src/host/server.js and writes every packet a viewer got as an FCR1 file (zstd raw blocks),
// so test/viewer_smoke.mjs <out.fcr> runs the real viewer over this server's output.
import fs from "node:fs";
import { Match } from "../src/sim/match.js";
import { Server } from "../src/host/server.js";
import { loadMap } from "./sim_data.mjs";
import { encode } from "../src/variant.js";
import { C } from "../src/rep.js";
const out = process.argv[2], want = Number(process.argv[3] || 400);
const m = new Match(loadMap("world"), { seed: 5516 }); m._start_game(); m.peace = 0.0;
const pk = []; const srv = new Server(m, (u8) => pk.push(u8.slice()), 0);
const send = (t, d) => { const e = encode(d), b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); srv.onMessage(b); };
send(C.JOIN, { name: "t" }); send(C.INTENT, { type: "spawn", tile: m._find_spawn_tile((m.W * 0.5) | 0, (m.H * 0.38) | 0), seq: 1 });
for (let i = 0; i < 60; i++) srv.frame(0.1);
m.nations[1].gold = 3e6; send(C.INTENT, { type: "build", kind: "city", tile: m.start_tile, seq: 2 });
for (let i = 0; i < want; i++) { srv.frame(0.1); if (i === 50) send(C.INTENT, { type: "attack", tile: m.start_tile + 5, ratio: 0.4, seq: 3 }); }
let n = 0; for (const p of pk) n += 4 + p.length; const raw = new Uint8Array(n), dv = new DataView(raw.buffer); let o = 0;
for (const p of pk) { dv.setUint32(o, p.length, true); raw.set(p, o + 4); o += 4 + p.length; }
const blocks = []; for (let p = 0; p < raw.length; p += 131072) { const part = raw.subarray(p, Math.min(raw.length, p + 131072)), last = p + 131072 >= raw.length, h = new Uint8Array(3); const v = (part.length << 3) | (last ? 1 : 0); h[0] = v & 255; h[1] = (v >> 8) & 255; h[2] = (v >> 16) & 255; blocks.push(h, part); }
const head = new Uint8Array(9); head.set([0x28, 0xb5, 0x2f, 0xfd, 0xa0]); new DataView(head.buffer).setUint32(5, raw.length, true);
const z = Buffer.concat([head, ...blocks]), chunk = Buffer.alloc(8); chunk.writeUInt32LE(z.length, 0); chunk.writeUInt32LE(raw.length, 4);
fs.writeFileSync(out, Buffer.concat([Buffer.from("FCR1"), chunk, z])); console.log("packets", pk.length, "bytes", z.length + 12, "ticks", srv.ntick);
