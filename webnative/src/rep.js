// Replication decoders (net/rep.gd). Tile packets are zlib(varint count, then count x (varint tile delta, varint owner)); owner 0 = neutral.
// Everything else is zlib(Variant). `inflate` is injected so the same code runs in the browser (DecompressionStream) and in node (zlib).
import { decode } from "./variant.js";

export function varints(u8) {
  let p = 0;
  const next = () => { let v = 0, m = 1, c; do { c = u8[p++]; v += (c & 0x7f) * m; m *= 128; } while (c >= 0x80); return v; };
  return { next, get pos() { return p; } };
}

/** -> { tiles: Int32Array, owners: Uint16Array } (final owner per changed tile, ids in the receiver's space: the viewer is always nation 1) */
export function tilesPacket(raw) {
  const r = varints(raw), n = r.next();
  const tiles = new Int32Array(n), owners = new Uint16Array(n);
  let t = 0;
  for (let i = 0; i < n; i++) { t += r.next(); tiles[i] = t; owners[i] = r.next(); }
  return { tiles, owners };
}

/** S_NATIONS: [[id, troops, gold, alive, bonus_rate, reinf_cd, don_cd, don_gcd, killer], ...] */
export function nationsPacket(raw) {
  return decode(raw).map((e) => ({ id: e[0], troops: e[1], gold: e[2], alive: e[3], bonus: e[4], reinfCd: e[5], donCd: e[6], donGcd: e[7], killer: e[8] }));
}

export const S = { HELLO: 1, SNAPSHOT: 2, DELTA: 3, NATIONS: 4, LISTS: 5, STATE: 6, EVENT: 7, END: 8, NATION_INFO: 9, REJECT: 10, RESULT: 11, TEAMS: 12, PARTY: 13, GO: 14,
  NOTICE: 15, LOBBY: 16, MINE: 18, FALLOUT: 19, STIMERS: 20, RTC: 21, TICK: 22 };
export const C = { JOIN: 1, INTENT: 2, PARTY: 3, VOTE: 4, RTC: 5, ACK: 6, LEAVE: 7, QCHAT: 8, RESYNC: 9 };

/** S_STIMERS: flat float64 [tile, bt, hp, n, n reload stamps, ...] -> [{tile, bt, hp, shots}] */
export function structTimers(raw) {
  const v = new Float64Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength - (raw.byteLength % 8)));
  const out = []; let q = 0;
  while (q + 4 <= v.length) {
    const n = v[q + 3] | 0;
    out.push({ tile: v[q] | 0, bt: v[q + 1], hp: v[q + 2], shots: Array.from(v.subarray(q + 4, q + 4 + n)) });
    q += 4 + n;
  }
  return out;
}
/** S_FALLOUT uses the tile packet layout; the "owner" is 1 where fallout is now, 0 where it ended */
export const falloutPacket = tilesPacket;

/** net/rep.gd sample_hash (CUSTOM, owner 2026-12-07, desync detector): SAMPLE_N tiles picked by `salt` (the tick), their owners folded into 32 bits.
 * The host's owner_map holds -1 on water (map code 0) and 0 on neutral land; the viewer's array holds 0 for both, so `codes` (the map's land codes) tells water.
 * The viewer is nation 1 in its own id space, so no id swap. A value other than the host's S_TICK trailing u32 means a missed or wrong packet. */
export function sampleHash(owner, salt, codes) {
  const n = owner.length; if (!n) return 0;
  let h = 5381; const step = n > 7919 ? 7919 : 1;
  for (let i = 0; i < 4096; i++) { const t = (i * step + salt * 131) % n, o = owner[t] > 0 ? owner[t] : codes && codes[t] === 0 ? -1 : 0; h = (((h * 33) ^ (o + 3) ^ (t & 0xff)) >>> 0); }
  return h;
}
