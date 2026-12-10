// Replay files (net/replay_rec.gd): "FCR1", then chunks of [u32 packed][u32 raw][zstd]; a raw chunk is a run of [u32 length][packet].
// The packets are what one viewer of the match received, so playing them through the viewer's own packet handler replays the match.
import { decompress } from "./fzstd.js";
export function parseReplay(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = [];
  if (String.fromCharCode(...u8.subarray(0, 4)) !== "FCR1") throw new Error("not a replay file");
  let o = 4;
  while (o + 8 <= u8.length) {
    const packed = dv.getUint32(o, true), raw = dv.getUint32(o + 4, true); o += 8; if (o + packed > u8.length) break; // a cut file ends where it ends
    const r = decompress(u8.subarray(o, o + packed), new Uint8Array(raw)); o += packed;
    const rv = new DataView(r.buffer, r.byteOffset, r.byteLength);
    for (let p = 0; p + 4 <= r.length;) { const n = rv.getUint32(p, true); p += 4; if (p + n > r.length) break; out.push(r.subarray(p, p + n)); p += n; }
  }
  return out;
}
/** url: a code (16 letters/digits, served at /replays/<code>.fcr) or a full URL */
export async function loadReplay(src) {
  const url = /^[a-z0-9]{16}$/.test(src) ? `${new URLSearchParams(location.search).get("replays") || "/replays"}/${src}.fcr` : src;
  const r = await fetch(url); if (!r.ok) throw new Error(`replay ${r.status}`);
  return parseReplay(await r.arrayBuffer());
}
/** feeds packets to onPacket in order, one tick (up to and incl. each S_TICK=22) per step; speed 0 pauses */
export function createPlayer(packets, onPacket, onProgress) {
  let i = 0, speed = 1, timer = 0, busy = false, ticks = 0; const total = packets.filter((p) => p[0] === 22).length || 1;
  const step = async () => {
    if (busy) return; busy = true;
    try { while (i < packets.length) { const p = packets[i++]; await onPacket(p[0], p.subarray(1)); if (p[0] === 22) { ticks++; break; } } }
    finally { busy = false; }
    onProgress && onProgress(ticks, total, i >= packets.length);
    if (i < packets.length && speed > 0) timer = setTimeout(step, 100 / speed);
  };
  return {
    get speed() { return speed; }, ticks: () => ticks, total,
    setSpeed(s) { const was = speed; speed = s; clearTimeout(timer); if (s > 0 && i < packets.length) timer = setTimeout(step, was > 0 ? 100 / s : 0); },
    start() { step(); },
  };
}
