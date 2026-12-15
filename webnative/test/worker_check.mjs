// node test/worker_check.mjs : src/host/worker.js with a stand-in browser (fetch from the repo's files, DecompressionStream via zlib, postMessage collected)
import fs from "node:fs"; import zlib from "node:zlib";
const maps = new URL("../../maps/upstream", import.meta.url).pathname, out = [];
const rd = (u) => fs.readFileSync(String(u).replace("file://", ""));
globalThis.fetch = async (u) => { const p = String(u); let buf; try { buf = rd(p); } catch (e) { return { ok: false, status: 404 }; } return { ok: true, status: 200, json: async () => JSON.parse(buf), body: { pipeThrough: () => ({ __inflate: buf }) } }; };
globalThis.DecompressionStream = class {};
globalThis.Response = class { constructor(b) { this.b = b; } async arrayBuffer() { const z = zlib.inflateSync(this.b.__inflate); return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength); } };
globalThis.self = globalThis; globalThis.postMessage = (m) => out.push(m);
await import("../src/host/worker.js");
const { encode, decode } = await import("../src/variant.js"); const { C, S } = await import("../src/rep.js");
const send = (t, d) => { const e = encode(d), b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); self.onmessage({ data: { t: "pkt", u8: b } }); };
self.onmessage({ data: { t: "init", maps, mapId: process.env.WMAP || "world", mapIndex: 0, seed: 5516, diff: 2, bots: 9, color: "#e53935" } });
const until = async (f, ms = 20000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); } };
await until(() => out.some((m) => m.t === "ready" || m.t === "err")); if (out.some((m) => m.t === "err")) { console.log(out.find((m) => m.t === "err").msg); process.exit(1); }
send(C.JOIN, { name: "t" }); await until(() => out.some((m) => m.t === "pkt" && m.u8[0] === S.STATE));
const hello = decode(out.find((m) => m.t === "pkt" && m.u8[0] === S.HELLO).u8.subarray(1)); console.log("hello", hello.nations.length, "nations; map_i", hello.map_i);
send(C.INTENT, { type: "spawn", tile: 761000, seq: 1 });
await until(() => out.some((m) => m.t === "pkt" && m.u8[0] === S.TICK && new DataView(m.u8.buffer, m.u8.byteOffset + 1, 4).getUint32(0, true) > 80), 40000);
const st = [...out].reverse().find((m) => m.t === "pkt" && m.u8[0] === S.STATE); console.log("state", decode(st.u8.subarray(1)).state, "packets", out.length, out.some((m) => m.t === "err") ? "ERR " + out.find((m) => m.t === "err").msg : "no errors");
process.exit(0);
