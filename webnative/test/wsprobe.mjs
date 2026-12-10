// node test/wsprobe.mjs <port> [path] : a bare WebSocket client (node 16 has none) that connects the way Godot's WebSocketMultiplayerPeer
// does (no subprotocol: the server drops one) and prints the first frames the server sends. Used to learn the framing for src/net.js.
import http from "node:http"; import crypto from "node:crypto";
const port = +process.argv[2] || 8190, path = process.argv[3] || "/";
const key = crypto.randomBytes(16).toString("base64");
const req = http.request({ host: "127.0.0.1", port, path, headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" } });
req.on("response", (r) => { console.log("HTTP", r.statusCode); process.exit(1); });
req.on("upgrade", (res, sock) => {
  console.log("upgrade ok");
  let buf = Buffer.alloc(0); const t0 = Date.now();
  sock.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      let len = buf[1] & 0x7f, o = 2; if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); o = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); o = 10; }
      if (buf.length < o + len) break;
      const op = buf[0] & 0x0f, body = buf.subarray(o, o + len); buf = buf.subarray(o + len);
      console.log(`+${Date.now() - t0}ms opcode ${op} len ${len} first bytes ${body.subarray(0, 12).toString("hex")}`);
    }
  });
  sock.on("close", () => { console.log("closed"); process.exit(0); });
  setTimeout(() => { console.log("done"); process.exit(0); }, +process.argv[4] || 4000);
});
req.on("error", (e) => { console.log("error", e.message); process.exit(1); });
req.end();
