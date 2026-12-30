// Offline match worker: the JS sim (src/sim) and its server (src/host/server.js) off the main thread. Messages in: {t:"init", maps, mapId, mapIndex, seed, diff},
// {t:"pkt", u8} (viewer -> server), {t:"speed", x}, {t:"pause", on}. Out: {t:"ready"}, {t:"pkt", u8}, {t:"err", msg}.
import { Match } from "../sim/match.js";
import { Server } from "./server.js";
import { Room } from "./room.js";
import { loadMap } from "../maps.js";

let srv = null, last = 0, timer = 0, multi = false;
// A friend's link has a wire (the loopback to this page has none): their big packets (snapshot, deltas, nations, lists, fallout) are deflated here, in order per friend.
// server.js writes them as zlib "stored" blocks; the raw bytes come back out and CompressionStream makes the real stream (about 6x smaller, measured on a 4-person soak).
const ZTYPES = new Set([2, 3, 4, 5, 19]); // S_SNAPSHOT, S_DELTA, S_NATIONS, S_LISTS, S_FALLOUT
const browserDeflate = async (raw) => { const cs = new CompressionStream("deflate"), w = cs.writable.getWriter(); w.write(raw); w.close(); return new Uint8Array(await new Response(cs.readable).arrayBuffer()); };
export function unstore(z) { // a zlib stream of stored blocks back to its bytes
  const parts = []; let o = 2, n = 0; for (;;) { const fin = z[o] & 1, len = z[o + 1] | (z[o + 2] << 8); parts.push(z.subarray(o + 5, o + 5 + len)); n += len; o += 5 + len; if (fin) break; }
  const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
}
const chains = new Map();
function toFriend(peer, u8) {
  const deflate = globalThis.__deflate || (typeof CompressionStream === "function" ? browserDeflate : null), send = (b) => postMessage({ t: "pkt", peer, u8: b }, [b.buffer]);
  if (!deflate || !ZTYPES.has(u8[0])) { if (!chains.has(peer)) return send(u8); }
  const prev = chains.get(peer) || Promise.resolve();
  const next = prev.then(async () => { let out = u8; if (deflate && ZTYPES.has(u8[0])) { try { const z = await deflate(unstore(u8.subarray(1))); out = new Uint8Array(z.length + 1); out[0] = u8[0]; out.set(z, 1); } catch (e) { out = u8; } } send(out); }).catch(() => {});
  chains.set(peer, next); next.then(() => { if (chains.get(peer) === next) chains.delete(peer); });
}
async function init(m) {
  const meta = (await loadMap(m.maps, m.mapId)), idx = await (await fetch(`${m.maps}/index.json`)).json(), natColors = await (await fetch(new URL("../sim/nat_colors.json", import.meta.url))).json();
  const match = new Match({ meta: meta.meta, codes: meta.codes, tribeNames: idx.tribe_names, natColors }, { seed: m.seed >>> 0, mapIndex: m.mapIndex | 0, diff: m.diff ?? 1, bots: m.bots | 0, color: m.color || "", noCapitals: !!m.multi || m.capitals === false /* CUSTOM (owner 2026-12-30): capitals are a solo toggle (default on); a match for friends has none */ });
  match._start_game();
  if (m.multi) srv = new Room(match, (peer, u8) => (peer ? toFriend(peer, u8) : postMessage({ t: "pkt", peer, u8 }, [u8.buffer])), { maxHumans: m.maxHumans, mapIndex: m.mapIndex | 0 }); // (a match for friends: peer 0 is this page's own player)
  else { match.peace = 0.0; srv = new Server(match, (u8) => postMessage({ t: "pkt", u8 }, [u8.buffer]), m.mapIndex | 0, { attract: !!m.attract }); }
  multi = !!m.multi;
  last = performance.now(); timer = setInterval(() => { const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now; const f0 = performance.now(); try { srv.frame(dt); const ms = performance.now() - f0; if (ms > 250) { const g = srv.g; postMessage({ t: "slow", ms: Math.round(ms), tick: g.ticks_done, missiles: g.missiles.length, traders: g.traders.length, boats: g.boats ? g.boats.length : 0 }); } } catch (e) { clearInterval(timer); postMessage({ t: "err", msg: String(e && e.stack || e) }); } }, 16);
  postMessage({ t: "ready" });
}
self.onmessage = (e) => {
  const m = e.data;
  if (m.t === "init") init(m).catch((err) => postMessage({ t: "err", msg: String(err && err.stack || err) }));
  else if (m.t === "pkt" && srv) { if (multi) srv.onMessage(m.peer | 0, m.u8); else srv.onMessage(m.u8); }
  else if (m.t === "gone" && srv && multi) srv.peerGone(m.peer | 0);
  else if (m.t === "speed" && srv && !multi) srv.speed = Math.max(0.1, Math.min(10, +m.x || 1));
  else if (m.t === "pause" && srv && !multi) srv.paused = !!m.on;
};
