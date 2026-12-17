// node test/hash_probe.mjs <port> [seconds] (MODE=world|ffa|teams): joins a room, votes to start, applies S_SNAPSHOT / S_DELTA to an owner array and
// compares src/rep.js sampleHash with the host's S_TICK trailing u32 (the desync detector). Prints how many hash ticks agreed.
import http from "node:http"; import crypto from "node:crypto"; import zlib from "node:zlib";
import fs from "node:fs"; import { decode, encode } from "../src/variant.js"; import { tilesPacket, sampleHash, S, C } from "../src/rep.js";
const port = +process.argv[2] || 8190, secs = +process.argv[3] || 40;
const key = crypto.randomBytes(16).toString("base64");
const req = http.request({ host: "127.0.0.1", port, path: process.argv[4] || "/", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" } });
req.on("upgrade", (res, sock, head) => {
  const send = (type, payload) => { const body = Buffer.concat([Buffer.from([type]), Buffer.from(payload)]); const mask = crypto.randomBytes(4); const h = body.length < 126 ? Buffer.from([0x82, 0x80 | body.length]) : Buffer.from([0x82, 0x80 | 126, body.length >> 8, body.length & 255]); const m = Buffer.from(body); for (let i = 0; i < m.length; i++) m[i] ^= mask[i & 3]; sock.write(Buffer.concat([h, mask, m])); };
  send(C.JOIN, encode({ name: "hashprobe", token: "", party: "", mode: process.env.MODE || "", ranked: false, build: "webnative", flag: "", skin: "", unlocked: [], caps: [] }));
  let owner = null, codes = null, W = 0, H = 0, ok = 0, bad = 0, plain = 0, buf = head || Buffer.alloc(0), voted = false, seen = {};
  const onData = (d) => { buf = d ? Buffer.concat([buf, d]) : buf;
    while (buf.length >= 2) { let len = buf[1] & 0x7f, o = 2; if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); o = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); o = 10; } if (buf.length < o + len) break;
      const body = buf.subarray(o, o + len); buf = buf.subarray(o + len); const t = body[0], pay = body.subarray(1); seen[t] = (seen[t] || 0) + 1;
      try {
        if (t === S.HELLO) { const h = decode(pay); W = h.w || h.width || 0; H = h.h || h.height || 0; const idx = JSON.parse(fs.readFileSync("../maps/upstream/index.json")), ids = ["world", "europe", "northamerica", "southamerica", "asia", "africa", "mediterranean", "middleeast", "oceania", "unitedstates"].concat(idx.others.map(String)), id = ids[h.map_i]; codes = zlib.inflateSync(fs.readFileSync(`../maps/upstream/${id}.codes.bin`)); console.log("HELLO map", id, codes.length); }
        else if (t === S.SNAPSHOT || t === S.DELTA) { const r = tilesPacket(zlib.inflateSync(pay)); if (t === S.SNAPSHOT || !owner) owner = new Uint16Array(codes.length); if (t === S.SNAPSHOT) owner.fill(0); for (let i = 0; i < r.tiles.length; i++) owner[r.tiles[i]] = r.owners[i]; }
        else if (t === S.LOBBY) { const lb = decode(pay); if (lb.on && !voted && (lb.humans ?? lb.players) >= (lb.vote_min ?? 1)) { voted = true; send(C.VOTE, encode({ vote: true })); } }
        else if (t === S.TICK) { const dv = new DataView(pay.buffer, pay.byteOffset, pay.byteLength); send(C.ACK, encode({ t: dv.getUint32(0, true) })); if (pay.length >= 8 && owner) { if (sampleHash(owner, dv.getUint32(0, true), codes) === dv.getUint32(4, true)) ok++; else bad++; } else plain++; }
        else if (t === S.REJECT) console.log("REJECT", JSON.stringify(decode(pay)));
      } catch (e) { console.log("decode error", t, e.message); } } };
  sock.on("data", onData); if (buf.length) onData(null);
  setTimeout(() => { console.log("hash ticks agreed", ok, "disagreed", bad, "plain ticks", plain, "packets", JSON.stringify(seen)); process.exit(bad ? 1 : 0); }, secs * 1000);
});
req.on("response", (r) => { console.log("HTTP", r.statusCode); process.exit(1); });
req.on("error", (e) => { console.log("error", e.message); process.exit(1); });
req.end();
