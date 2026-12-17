// node test/resume_probe.mjs <port> [path] (MODE=world|ffa|teams): joins a room, votes, plays ~12 s of ticks, drops the socket, and resumes the seat with
// C_JOIN {resume: <token from S_HELLO>} as src/viewer.js does; expects a second S_HELLO and a snapshot, then the match going on. Exit 0 = resumed.
import http from "node:http"; import crypto from "node:crypto"; import zlib from "node:zlib";
import { decode, encode } from "../src/variant.js"; import { S, C } from "../src/rep.js";
const port = +process.argv[2] || 8190, path = process.argv[3] || "/";
function open(first, token, done) {
  const key = crypto.randomBytes(16).toString("base64");
  const req = http.request({ host: "127.0.0.1", port, path, headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" } });
  req.on("upgrade", (res, sock, head) => {
    const send = (type, payload) => { const body = Buffer.concat([Buffer.from([type]), Buffer.from(payload)]); const mask = crypto.randomBytes(4); const h = body.length < 126 ? Buffer.from([0x82, 0x80 | body.length]) : Buffer.from([0x82, 0x80 | 126, body.length >> 8, body.length & 255]); const m = Buffer.from(body); for (let i = 0; i < m.length; i++) m[i] ^= mask[i & 3]; sock.write(Buffer.concat([h, mask, m])); };
    if (first) send(C.JOIN, encode({ name: "resumeprobe", token: "", party: "", mode: process.env.MODE || "", ranked: false, build: "webnative", flag: "", skin: "", unlocked: [], caps: [] })); else send(C.JOIN, encode({ resume: token }));
    let buf = head || Buffer.alloc(0), ticks = 0, snap = 0, hello = null, voted = false, rejected = null;
    const onData = (d) => { buf = d ? Buffer.concat([buf, d]) : buf;
      while (buf.length >= 2) { let len = buf[1] & 0x7f, o = 2; if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); o = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); o = 10; } if (buf.length < o + len) break;
        const body = buf.subarray(o, o + len); buf = buf.subarray(o + len); const t = body[0], pay = body.subarray(1);
        try { if (t === S.HELLO) hello = decode(pay); else if (t === S.SNAPSHOT) snap++; else if (t === S.REJECT) rejected = decode(pay).reason;
          else if (t === S.LOBBY) { const lb = decode(pay); if (lb.on && !voted) { voted = true; send(C.VOTE, encode({ vote: true })); } }
          else if (t === S.TICK) { ticks++; send(C.ACK, encode({ t: new DataView(pay.buffer, pay.byteOffset, pay.byteLength).getUint32(0, true) })); } } catch (e) { console.log("decode error", t, e.message); } } };
    sock.on("data", onData); if (buf.length) onData(null);
    done(() => ({ sock, ticks, snap, hello, rejected }));
  });
  req.on("response", (r) => { console.log("HTTP", r.statusCode); process.exit(1); }); req.on("error", (e) => { console.log("error", e.message); process.exit(1); }); req.end();
}
open(true, "", (get) => setTimeout(() => {
  const a = get(); console.log("first: ticks", a.ticks, "hello", !!a.hello, "resume token", a.hello && typeof a.hello.resume, a.hello && a.hello.resume && a.hello.resume.length, "capital_resume", a.hello && a.hello.capital_resume);
  if (!a.hello || !a.hello.resume) { console.log("no token"); process.exit(1); }
  a.sock.destroy(); console.log("dropped the socket");
  setTimeout(() => open(false, a.hello.resume, (get2) => setTimeout(() => { const b = get2(); console.log("resumed: hello", !!b.hello, "snapshot", b.snap, "ticks after", b.ticks, "rejected", b.rejected, "new token differs", !!(b.hello && b.hello.resume !== a.hello.resume)); process.exit(b.hello && b.snap && b.ticks > 0 ? 0 : 1); }, 4000)), 1500);
}, 14000));
