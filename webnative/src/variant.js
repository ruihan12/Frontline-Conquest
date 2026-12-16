// Godot 4 Variant binary codec (var_to_bytes / bytes_to_var), the subset the match protocol uses:
// null, bool, int (32/64), float (32/64), String, Vector2, Color, Array, Dictionary, Packed{Byte,Int32,Int64,Float32,Float64,String,Vector2}Array.
// Layout (core/io/marshalls.cpp): u32 header = type | flags << 16 (flag 1 = 64-bit int/float), then the payload; all little endian,
// strings and byte arrays padded to 4 bytes. Objects are never sent (Godot refuses them without allow_objects).
export const T = { NIL: 0, BOOL: 1, INT: 2, FLOAT: 3, STRING: 4, VECTOR2: 5, VECTOR2I: 6, COLOR: 20, STRING_NAME: 21, DICTIONARY: 27, ARRAY: 28,
  PBA: 29, PI32: 30, PI64: 31, PF32: 32, PF64: 33, PSTR: 34, PV2: 35 };
const dec = new TextDecoder(), enc = new TextEncoder();

export function decode(buf, off = 0) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = off;
  const pad = (n) => (4 - (n & 3)) & 3;
  const str = () => { const n = dv.getUint32(p, true); p += 4; const s = dec.decode(u8.subarray(p, p + n)); p += n + pad(n); return s; };
  function val() {
    const h = dv.getUint32(p, true); p += 4;
    const type = h & 0xff, big = (h >> 16) & 1;
    switch (type) {
      case T.NIL: return null;
      case T.BOOL: { const v = dv.getUint32(p, true) !== 0; p += 4; return v; }
      case T.INT: if (big) { const v = Number(dv.getBigInt64(p, true)); p += 8; return v; } else { const v = dv.getInt32(p, true); p += 4; return v; }
      case T.FLOAT: if (big) { const v = dv.getFloat64(p, true); p += 8; return v; } else { const v = dv.getFloat32(p, true); p += 4; return v; }
      case T.STRING: case T.STRING_NAME: return str();
      case T.VECTOR2: { const v = [dv.getFloat32(p, true), dv.getFloat32(p + 4, true)]; p += 8; return v; }
      case T.VECTOR2I: { const v = [dv.getInt32(p, true), dv.getInt32(p + 4, true)]; p += 8; return v; }
      case T.COLOR: { const v = [0, 4, 8, 12].map((o) => dv.getFloat32(p + o, true)); p += 16; return v; }
      case T.DICTIONARY: { const n = dv.getUint32(p, true) & 0x7fffffff; p += 4; const d = {}; for (let i = 0; i < n; i++) { const k = val(); d[k] = val(); } return d; }
      case T.ARRAY: { const n = dv.getUint32(p, true) & 0x7fffffff; p += 4; const a = new Array(n); for (let i = 0; i < n; i++) a[i] = val(); return a; }
      case T.PBA: { const n = dv.getUint32(p, true); p += 4; const v = u8.slice(p, p + n); p += n + pad(n); return v; }
      case T.PI32: { const n = dv.getUint32(p, true); p += 4; const v = new Int32Array(n); for (let i = 0; i < n; i++) v[i] = dv.getInt32(p + i * 4, true); p += n * 4; return v; }
      case T.PI64: { const n = dv.getUint32(p, true); p += 4; const v = new Array(n); for (let i = 0; i < n; i++) v[i] = Number(dv.getBigInt64(p + i * 8, true)); p += n * 8; return v; }
      case T.PF32: { const n = dv.getUint32(p, true); p += 4; const v = new Float32Array(n); for (let i = 0; i < n; i++) v[i] = dv.getFloat32(p + i * 4, true); p += n * 4; return v; }
      case T.PF64: { const n = dv.getUint32(p, true); p += 4; const v = new Float64Array(n); for (let i = 0; i < n; i++) v[i] = dv.getFloat64(p + i * 8, true); p += n * 8; return v; }
      case T.PSTR: { const n = dv.getUint32(p, true); p += 4; const v = []; for (let i = 0; i < n; i++) v.push(str().replace(/\0+$/, "")); return v; } // (packed strings carry their NUL in the length)
      case T.PV2: { const n = dv.getUint32(p, true); p += 4; const v = new Float32Array(n * 2); for (let i = 0; i < n * 2; i++) v[i] = dv.getFloat32(p + i * 4, true); p += n * 8; return v; }
      default: throw new Error("variant type " + type + " at " + (p - 4));
    }
  }
  const out = val();
  return out;
}

// JS values to Variant: integers as INT (64-bit when outside i32), other numbers FLOAT64 ({f:x} forces a float, {i:x} an int), strings, arrays, plain objects as Dictionary.
const keyBytes = new Map(); // (dictionary keys repeat in every packet: their UTF-8 is made once)
export function encode(v) {
  let buf = new Uint8Array(1024), dv = new DataView(buf.buffer), o = 0; // one growing buffer (the old version made a small array per value)
  const room = (n) => { if (o + n > buf.length) { let sz = buf.length * 2; while (sz < o + n) sz *= 2; const nb = new Uint8Array(sz); nb.set(buf.subarray(0, o)); buf = nb; dv = new DataView(buf.buffer); } };
  const u32 = (n) => { room(4); dv.setUint32(o, n >>> 0, true); o += 4; };
  const raw = (u8) => { const pad = (4 - (u8.length & 3)) & 3; room(u8.length + pad); buf.set(u8, o); o += u8.length; if (pad) buf.fill(0, o, o + pad); o += pad; };
  const str = (x) => { u32(T.STRING); let s = keyBytes.get(x); if (!s) { s = enc.encode(x); if (x.length < 40 && keyBytes.size < 4096) keyBytes.set(x, s); } u32(s.length); raw(s); };
  const put = (x) => {
    if (x === null || x === undefined) return u32(T.NIL);
    if (typeof x === "boolean") { u32(T.BOOL); return u32(x ? 1 : 0); }
    if (typeof x === "number") {
      if (Number.isInteger(x)) {
        if (x >= -2147483648 && x <= 2147483647) { u32(T.INT); room(4); dv.setInt32(o, x, true); o += 4; }
        else { u32(T.INT | (1 << 16)); room(8); dv.setBigInt64(o, BigInt(x), true); o += 8; }
        return;
      }
      u32(T.FLOAT | (1 << 16)); room(8); dv.setFloat64(o, x, true); o += 8; return;
    }
    if (typeof x === "string") return str(x);
    if (x instanceof Uint8Array) { u32(T.PBA); u32(x.length); return raw(x); }
    if (Array.isArray(x)) { u32(T.ARRAY); u32(x.length); for (const e of x) put(e); return; }
    if (typeof x === "object") {
      const ks = Object.keys(x);
      if (ks.length === 1 && ks[0] === "f") { u32(T.FLOAT | (1 << 16)); room(8); dv.setFloat64(o, x.f, true); o += 8; return; }
      u32(T.DICTIONARY); u32(ks.length);
      for (const k of ks) { str(k); put(x[k]); } return;
    }
    throw new Error("cannot encode " + typeof x);
  };
  put(v);
  return buf.slice(0, o);
}
