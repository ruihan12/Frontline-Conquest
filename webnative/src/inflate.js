// Synchronous zlib inflate (RFC 1950/1951). The browser's DecompressionStream needs several main-thread task hops per call; while the page draws
// frames each hop waits behind a frame (measured: 2 ms idle, ~60 ms with a busy page), a tick's 3-5 packets then took longer than the host's 100 ms
// tick, the acks ran late and the host held the viewer back. This runs in the same call, a few KB takes well under 1 ms.
const LB = new Uint16Array([3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258]);
const LE = new Uint8Array([0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0]);
const DB = new Uint16Array([1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577]);
const DE = new Uint8Array([0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13]);
const CL = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

function build(lens, n) { // canonical Huffman: counts per length + symbols sorted by code
  const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(n);
  for (let i = 0; i < n; i++) count[lens[i]]++;
  count[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
  for (let i = 0; i < n; i++) if (lens[i]) sym[offs[lens[i]]++] = i;
  return { count, sym };
}
let FIXL = null, FIXD = null;

export function inflateSync(src) {
  let pos = 2; // zlib header (CMF, FLG); no preset dictionary is used by the host
  if (src.length < 2 || (src[0] & 15) !== 8 || ((src[0] << 8) | src[1]) % 31) throw new Error("bad zlib header");
  if (src[1] & 32) throw new Error("zlib dictionary");
  let out = new Uint8Array(Math.max(1024, src.length * 4)), op = 0, bitbuf = 0, bitcnt = 0;
  const need = (n) => { if (op + n > out.length) { const o = new Uint8Array(Math.max(out.length * 2, op + n)); o.set(out.subarray(0, op)); out = o; } };
  const bits = (n) => {
    while (bitcnt < n) { if (pos >= src.length) throw new Error("inflate: truncated"); bitbuf |= src[pos++] << bitcnt; bitcnt += 8; }
    const v = bitbuf & ((1 << n) - 1); bitbuf >>>= n; bitcnt -= n; return v;
  };
  const decode = (h) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1); const c = h.count[len];
      if (code - c < first) return h.sym[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error("inflate: bad code");
  };
  let last;
  do {
    last = bits(1); const type = bits(2);
    if (type === 0) {
      bitbuf = 0; bitcnt = 0; // stored: byte aligned
      if (pos + 4 > src.length) throw new Error("inflate: truncated");
      const len = src[pos] | (src[pos + 1] << 8); pos += 4;
      if (pos + len > src.length) throw new Error("inflate: truncated");
      need(len); out.set(src.subarray(pos, pos + len), op); op += len; pos += len;
    } else if (type === 1 || type === 2) {
      let hl, hd;
      if (type === 1) {
        if (!FIXL) { const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288); FIXL = build(l, 288); FIXD = build(new Uint8Array(30).fill(5), 30); }
        hl = FIXL; hd = FIXD;
      } else {
        const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4, lens = new Uint8Array(320);
        for (let i = 0; i < ncode; i++) lens[CL[i]] = bits(3);
        const cl = build(lens.subarray(0, 19), 19); lens.fill(0);
        for (let i = 0; i < nlen + ndist;) {
          const s = decode(cl);
          if (s < 16) lens[i++] = s;
          else { let prev = 0, rep; if (s === 16) { if (!i) throw new Error("inflate: bad repeat"); prev = lens[i - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7); if (i + rep > nlen + ndist) throw new Error("inflate: bad repeat"); while (rep--) lens[i++] = prev; }
        }
        hl = build(lens.subarray(0, nlen), nlen); hd = build(lens.subarray(nlen, nlen + ndist), ndist);
      }
      for (;;) {
        const s = decode(hl);
        if (s < 256) { need(1); out[op++] = s; }
        else if (s === 256) break;
        else {
          const i = s - 257; if (i >= 29) throw new Error("inflate: bad length");
          const len = LB[i] + bits(LE[i]), d = decode(hd); if (d >= 30) throw new Error("inflate: bad distance");
          const dist = DB[d] + bits(DE[d]); if (dist > op) throw new Error("inflate: distance too far");
          need(len); for (let k = 0; k < len; k++, op++) out[op] = out[op - dist];
        }
      }
    } else throw new Error("inflate: bad block");
  } while (!last);
  return out.slice(0, op);
}
