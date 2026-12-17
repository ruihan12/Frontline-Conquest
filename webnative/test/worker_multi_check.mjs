// node test/worker_multi_check.mjs : src/host/worker.js in a match for friends (a Room: peer 0 this page, peer 7 a friend)
// (from worker_check.mjs) src/host/worker.js with a stand-in browser (fetch from the repo's files, DecompressionStream via zlib, postMessage collected)
import fs from "node:fs"; import zlib from "node:zlib";
const maps = new URL("../../maps/upstream", import.meta.url).pathname, out = [];
const rd = (u) => fs.readFileSync(String(u).replace("file://", ""));
globalThis.fetch = async (u) => { const p = String(u); let buf; try { buf = rd(p); } catch (e) { return { ok: false, status: 404 }; } return { ok: true, status: 200, json: async () => JSON.parse(buf), body: { pipeThrough: () => ({ __inflate: buf }) } }; };
globalThis.DecompressionStream = class {};
globalThis.Response = class { constructor(b) { this.b = b; } async arrayBuffer() { const z = zlib.inflateSync(this.b.__inflate); return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength); } };
globalThis.__deflate = async (raw) => new Uint8Array(zlib.deflateSync(raw)); // (node 16 has no CompressionStream)
globalThis.self = globalThis; globalThis.postMessage = (m) => out.push(m);
await import("../src/host/worker.js");
const { encode, decode } = await import("../src/variant.js"); const { C, S } = await import("../src/rep.js");
const send = (peer, t, d) => { const e = encode(d), b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); self.onmessage({ data: { t: "pkt", peer, u8: b } }); };
self.onmessage({ data: { t: "init", maps, mapId: "world", mapIndex: 0, seed: 5516, diff: 1, bots: 6, multi: true, maxHumans: 3 } });
const until = async (f, ms = 20000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); } };
await until(() => out.some((m) => m.t === "ready" || m.t === "err")); if (out.some((m) => m.t === "err")) { console.log(out.find((m) => m.t === "err").msg); process.exit(1); }
send(0, C.JOIN, { name: "host" }); send(7, C.JOIN, { name: "ann" });
await until(() => out.some((m) => m.u8 && m.peer === 7 && m.u8[0] === S.STATE) && out.some((m) => m.u8 && !m.peer && m.u8[0] === S.STATE));
const hl = (peer) => decode(out.find((m) => m.u8 && (m.peer || 0) === peer && m.u8[0] === S.HELLO).u8.subarray(1));
console.log("host my", hl(0).my, "ann my", hl(7).my, "ann sees", hl(7).nations[0][0]);
let bad = 0; if (hl(0).my !== 1 || hl(7).my < 2 || hl(7).nations[0][0] !== "ann") { bad++; console.log("FAIL seats"); }
send(0, C.INTENT, { type: "spawn", tile: 761000, seq: 1 }); send(7, C.INTENT, { type: "spawn", tile: 761060, seq: 1 });
await until(() => out.some((m) => m.u8 && m.peer === 7 && m.u8[0] === S.TICK && new DataView(m.u8.buffer, m.u8.byteOffset + 1, 4).getUint32(0, true) > 60), 40000);
const lastState = (peer) => decode([...out].reverse().find((m) => m.u8 && (m.peer || 0) === peer && m.u8[0] === S.STATE).u8.subarray(1)).state;
console.log("states", lastState(0), lastState(7)); if (lastState(7) !== "play") { bad++; console.log("FAIL not in play"); }
{ const { tilesPacket } = await import("../src/rep.js"); const snap = out.find((m) => m.u8 && m.peer === 7 && m.u8[0] === S.SNAPSHOT).u8, own = out.find((m) => m.u8 && !m.peer && m.u8[0] === S.SNAPSHOT).u8;
  const r = tilesPacket(new Uint8Array(zlib.inflateSync(snap.subarray(1)))); console.log("friend snapshot", snap.length, "bytes deflated vs", own.length, "stored for the host; tiles", r.tiles.length); if (!(snap.length < own.length / 2) || r.tiles.length < 100) { bad++; console.log("FAIL deflate"); }
  const order = out.filter((m) => m.u8 && m.peer === 7).map((m) => m.u8[0]); if (order[0] !== S.HELLO || order[1] !== S.SNAPSHOT) { bad++; console.log("FAIL order", order.slice(0, 4)); } }
self.onmessage({ data: { t: "gone", peer: 7 } }); send(0, C.INTENT, { type: "build", kind: "city", tile: 761000, seq: 2 });
console.log(out.some((m) => m.t === "err") ? "ERR " + out.find((m) => m.t === "err").msg : bad ? "WORKER_MULTI FAIL" : "WORKER_MULTI PASS"); process.exit(bad ? 1 : 0);
