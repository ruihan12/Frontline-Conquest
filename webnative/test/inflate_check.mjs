// node test/inflate_check.mjs: src/inflate.js against node's zlib on random, repetitive, stored, fixed and dynamic-Huffman data
import zlib from "zlib"; import { inflateSync } from "../src/inflate.js";
let bad = 0, n = 0, rnd = 12345; const r = () => (rnd = (rnd * 1103515245 + 12345) >>> 0) / 4294967296;
const cases = []; for (let i = 0; i < 400; i++) { const len = Math.floor(r() ** 3 * 200000), mode = i % 4, b = Buffer.alloc(len);
  for (let k = 0; k < len; k++) b[k] = mode === 0 ? r() * 256 : mode === 1 ? (k * 7) & 255 : mode === 2 ? (r() < .9 ? 65 : r() * 256) : (k >> 4) & 255; cases.push(b); }
cases.push(Buffer.alloc(0), Buffer.from("a"));
for (const b of cases) for (const lv of [0, 1, 6, 9]) for (const strat of [0, zlib.constants.Z_FIXED]) { n++; try { const z = zlib.deflateSync(b, { level: lv, strategy: strat }); if (Buffer.compare(Buffer.from(inflateSync(new Uint8Array(z))), b)) { bad++; console.log("MISMATCH", b.length, lv, strat); } } catch (e) { bad++; console.log("ERR", b.length, lv, strat, e.message); } }
const z = new Uint8Array(zlib.deflateSync(Buffer.concat(cases.slice(1, 40)))); const t = performance.now(); for (let i = 0; i < 20; i++) inflateSync(z); console.log("speed ms/inflate (", z.length, "B):", ((performance.now() - t) / 20).toFixed(2));
console.log(n, "cases, bad:", bad); process.exit(bad ? 1 : 0);
