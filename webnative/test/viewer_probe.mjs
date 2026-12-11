// node test/viewer_probe.mjs <port> [seconds] : joins the game server as a viewer and decodes what it sends with src/variant.js + src/rep.js.
import http from "node:http"; import crypto from "node:crypto"; import zlib from "node:zlib";
import fs from "node:fs";
import { decode, encode } from "../src/variant.js"; import { tilesPacket, nationsPacket, structTimers, falloutPacket, S, C } from "../src/rep.js";
const port = +process.argv[2] || 8190, secs = +process.argv[3] || 6;
const key = crypto.randomBytes(16).toString("base64");
const req = http.request({ host: "127.0.0.1", port, path: process.argv[4] || "/", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" } });
const rec = []; const names = Object.fromEntries(Object.entries(S).map(([k, v]) => [v, k]));
req.on("upgrade", (res, sock, head) => {
  const send = (type, payload) => { const body = Buffer.concat([Buffer.from([type]), Buffer.from(payload)]); const mask = crypto.randomBytes(4); let h;
    if (body.length < 126) h = Buffer.from([0x82, 0x80 | body.length]); else h = Buffer.from([0x82, 0x80 | 126, body.length >> 8, body.length & 255]);
    const m = Buffer.from(body); for (let i = 0; i < m.length; i++) m[i] ^= mask[i & 3]; sock.write(Buffer.concat([h, mask, m])); };
  send(C.JOIN, encode({ name: "webprobe", token: "", party: "", mode: process.env.MODE || "", ranked: false, build: "webnative", flag: "", skin: "", unlocked: [], caps: (process.env.CAPS || "").split(",").filter(Boolean) }));
  let mineN = 0, mineSample = null, evCount = 0, evSample = null, samples = {}, timers = 0, timerSample = null, falloutTiles = 0, lastLists = null, attacked = false, lobbyOn = true, voted = false, owned = null, W = 2000, mine1 = 0, spawned = false, buf = Buffer.from(head || []); let ticks = 0, snapTiles = 0, deltaTiles = 0; const seen = {};
  const onData = (d) => {
    buf = d ? Buffer.concat([buf, d]) : buf;
    while (buf.length >= 2) {
      let len = buf[1] & 0x7f, o = 2; if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); o = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); o = 10; }
      if (buf.length < o + len) break;
      const body = buf.subarray(o, o + len); buf = buf.subarray(o + len); if (process.env.REC) { const l = Buffer.alloc(4); l.writeUInt32LE(body.length); rec.push(l, Buffer.from(body)); }
      const t = body[0], pay = body.subarray(1); seen[names[t] || t] = (seen[names[t] || t] || 0) + 1;
      try {
        if (t === S.HELLO) { const h = decode(pay); console.log("HELLO keys", Object.keys(h).join(","), "map", h.map_tab, h.map_i, "nations", h.nations.length, "my", h.my); }
        else if (t === S.SNAPSHOT) { const r = tilesPacket(zlib.inflateSync(pay)); snapTiles = r.tiles.length; owned = new Set(r.tiles); console.log("SNAPSHOT tiles", snapTiles, "first owners", Array.from(r.owners.slice(0, 5))); }
        else if (t === S.DELTA) { { const r = tilesPacket(zlib.inflateSync(pay)); deltaTiles += r.tiles.length; for (let i = 0; i < r.owners.length; i++) if (r.owners[i] === 1) { mine1++; if (!attacked && process.env.SPAWN) { attacked = true; setTimeout(() => { console.log("attack intent at", r.tiles[i] + 1); send(C.INTENT, encode({ type: "attack", tile: r.tiles[i] + 3, ratio: 0.25, seq: 2 })); }, 3000); } } } }
        else if (t === S.NATIONS) { const n = nationsPacket(zlib.inflateSync(pay)); if (seen.NATIONS === 1) console.log("NATIONS", n.length, JSON.stringify(n[0])); }
        else if (t === S.STATE) { const s = decode(pay); if (seen.STATE === 1) console.log("STATE", JSON.stringify(s).slice(0, 200)); }
        else if (t === S.LOBBY) { const lb = decode(pay); lobbyOn = !!lb.on; if (process.env.VOTE && lb.on && !voted && (lb.humans ?? lb.players) >= (lb.vote_min ?? 2)) { voted = true; send(C.VOTE, encode({ vote: true })); console.log("voted"); } if (seen.LOBBY === 1) console.log("LOBBY", JSON.stringify(lb).slice(0, 240)); }
        else if (t === S.LISTS) { const L = decode(zlib.inflateSync(pay)); lastLists = Object.assign(lastLists || {}, L); for (const k of Object.keys(L)) if (Array.isArray(L[k]) && L[k].length && !samples[k] && k !== "attacks") { const e = L[k][0]; samples[k] = Object.fromEntries(Object.entries(e).map(([a, b]) => [a, b && b.length > 6 ? `${b.constructor.name}(${b.length})` : b])); } }
        else if (t === S.STIMERS) { const a = structTimers(zlib.inflateSync(pay)); timers += a.length; if (!timerSample && a.length) timerSample = a[0]; }
        else if (t === S.FALLOUT) { falloutTiles += falloutPacket(zlib.inflateSync(pay)).tiles.length; }
        else if (t === S.MINE) { const p = decode(pay); const n = nationsPacket(zlib.inflateSync(p[0])); const L = decode(zlib.inflateSync(p[1])); mineN++; if (!mineSample) mineSample = JSON.stringify({ n: n[0], attacks: (L.attacks || []).length, ack: p[2] }); }
        else if (t === S.EVENT) { const e = decode(pay); evCount++; if (e.type === "note" && !evSample) evSample = JSON.stringify(e); }
        else if (t === S.REJECT) console.log("REJECT", JSON.stringify(decode(pay)));
        else if (t === S.TICK) { if (!spawned && owned && !lobbyOn && process.env.SPAWN) { spawned = true; const codes = zlib.inflateSync(fs.readFileSync("../maps/upstream/world.codes.bin")); let tile = -1; for (let q = 700000; q < codes.length; q++) if (codes[q] === 1 && !owned.has(q)) { tile = q; break; } console.log("spawn intent at", tile); send(C.INTENT, encode({ type: "spawn", tile, seq: 1 })); } ticks++; send(C.ACK, encode({ t: pay.readUInt32LE(0) })); }
      } catch (e) { console.log("decode error for", names[t] || t, e.message); }
    }
  };
  sock.on("data", onData); if (buf.length) onData(null);
  setTimeout(() => { if (process.env.REC) fs.writeFileSync(process.env.REC, Buffer.concat(rec)); if (lastLists) for (const k of Object.keys(lastLists)) console.log("LIST", k, lastLists[k].length, lastLists[k].length ? JSON.stringify(lastLists[k][0]).slice(0, 260) : ""); for (const [k, v] of Object.entries(samples)) console.log("SAMPLE", k, JSON.stringify(v).slice(0, 330)); console.log("MINE", mineN, mineSample, "EVENTS", evCount, evSample); console.log("struct timers decoded", timers, JSON.stringify(timerSample), "fallout tiles", falloutTiles); console.log("packets by type", JSON.stringify(seen), "delta tiles", deltaTiles, "owner-1 tiles in deltas", mine1, "ticks", ticks); send(C.LEAVE, encode({})); process.exit(0); }, secs * 1000);
});
req.on("response", (r) => { console.log("HTTP", r.statusCode); process.exit(1); });
req.on("error", (e) => { console.log("error", e.message); process.exit(1); });
req.end();
