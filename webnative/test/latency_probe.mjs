// node test/latency_probe.mjs <host> <port> <path> [secs] [tls=1]: joins a World-style room, spawns, then sends an attack intent every 2 s and prints how long until the host's S_MINE acknowledges it
// (what ?netmeter=1 calls "order"), plus the gap between ticks. Run it against 127.0.0.1 and against the tunnel to see what the network path adds.
import http from "node:http"; import https from "node:https"; import crypto from "node:crypto";
import { decode, encode } from "../src/variant.js"; import { S, C } from "../src/rep.js";
const [host, port, path = "/ws2", secs = 40, tls = ""] = process.argv.slice(2), lib = tls ? https : http, key = crypto.randomBytes(16).toString("base64");
const req = lib.request({ host, port: +port, path, headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" } });
req.on("upgrade", (res, sock, head) => {
  const send = (type, payload) => { const body = Buffer.concat([Buffer.from([type]), Buffer.from(payload)]); const mask = crypto.randomBytes(4); const hd = body.length < 126 ? Buffer.from([0x82, 0x80 | body.length]) : Buffer.from([0x82, 0xfe, body.length >> 8, body.length & 255]); const m = Buffer.from(body); for (let i = 0; i < m.length; i++) m[i] ^= mask[i & 3]; sock.write(Buffer.concat([hd, mask, m])); };
  send(C.JOIN, encode({ name: "latprobe", token: "", party: "", mode: path === "/ws3" ? "teams" : path === "/ws2" ? "world" : "", ranked: false, build: "webnative", flag: "", skin: "", unlocked: [], caps: [] }));
  let buf = head || Buffer.alloc(0), seq = 0, voted = false, spawned = false, playing = false; const sent = new Map(), rtts = [], gaps = []; let lastTick = 0;
  const onData = (d) => { buf = d ? Buffer.concat([buf, d]) : buf;
    for (;;) { if (buf.length < 2) break; let len = buf[1] & 0x7f, o = 2; if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); o = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); o = 10; } if (buf.length < o + len) break;
      const body = buf.subarray(o, o + len); buf = buf.subarray(o + len); const t = body[0], pay = body.subarray(1), now = performance.now();
      try {
        if (t === S.LOBBY) { const lb = decode(pay); if (lb.on && !voted) { voted = true; send(C.VOTE, encode({ vote: true })); } }
        else if (t === S.STATE) { const st = decode(pay); playing = st.state === "play"; if (st.state === "pick" && !spawned) { spawned = true; send(C.INTENT, encode({ type: "spawn", tile: 761000 + Math.floor(Math.random() * 400) * 2000 % 400000, seq: ++seq })); } }
        else if (t === S.TICK) { const tk = new DataView(pay.buffer, pay.byteOffset, pay.byteLength).getUint32(0, true); send(C.ACK, encode({ t: tk })); if (lastTick) gaps.push(now - lastTick); lastTick = now; }
        else if (t === S.MINE) { const a = decode(pay), ack = a[2]; for (const [q, t0] of sent) if (q <= ack) { rtts.push(now - t0); sent.delete(q); } }
      } catch (e) { /* ignore */ } } };
  sock.on("data", onData); if (buf.length) onData(null);
  const iv = setInterval(() => { if (spawned && playing) { const q = ++seq; sent.set(q, performance.now()); send(C.INTENT, encode({ type: "attack", tile: 750000 + q, ratio: 0.1, seq: q })); } }, 2000);
  setTimeout(() => { clearInterval(iv); const p = (a, f) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length * f)].toFixed(0) : "-"); console.log(`${host}:${port}${path}  order->ack ms: n=${rtts.length} p50=${p(rtts, 0.5)} p90=${p(rtts, 0.9)} max=${p(rtts, 0.999)}  tick gap ms: n=${gaps.length} p50=${p(gaps, 0.5)} p90=${p(gaps, 0.9)} max=${p(gaps, 0.999)}`); process.exit(0); }, secs * 1000);
});
req.on("response", (r) => { console.log("HTTP", r.statusCode); process.exit(1); });
req.on("error", (e) => { console.log("ERR", e.message); process.exit(1); });
req.end();
