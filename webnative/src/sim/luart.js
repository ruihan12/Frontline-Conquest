// Runtime for the JS the Luau transpiler (tools/luau2js.mjs) writes: Luau tables, buffers, bit32, table / math / string,
// metatables, multiple returns. nil is undefined. Numbers are doubles as in Luau.
const f32 = Math.fround;

export class LT {
  constructor() { this.a = []; this.h = null; this.mt = null; }
  getRaw(k) {
    if (typeof k === "number") { const a = this.a; if (k >= 1 && k <= a.length && (k | 0) === k) return a[k - 1]; }
    return this.h === null ? undefined : this.h.get(k);
  }
  get(k) {
    let v = this.getRaw(k);
    if (v === undefined && this.mt !== null) {
      const ix = this.mt.getRaw("__index");
      if (ix instanceof LT) return ix.get(k);
      if (typeof ix === "function") return ix(this, k);
    }
    return v;
  }
  set(k, v) {
    if (typeof k === "number") {
      const a = this.a, n = a.length;
      if ((k | 0) === k) {
        if (k >= 1 && k <= n) {
          if (v === undefined && k === n) { a.pop(); while (a.length && a[a.length - 1] === undefined) a.pop(); }
          else a[k - 1] = v;
          return;
        }
        if (k === n + 1 && v !== undefined) {
          a.push(v);
          const h = this.h;
          if (h !== null && h.size) { for (let nk = a.length + 1; h.has(nk); nk++) { a.push(h.get(nk)); h.delete(nk); } }
          return;
        }
      }
    }
    if (this.h === null) { if (v === undefined) return; this.h = new Map(); }
    if (v === undefined) this.h.delete(k); else this.h.set(k, v);
  }
  len() { return this.a.length; }
  *pairs() {
    const a = this.a;
    for (let i = 0; i < a.length; i++) if (a[i] !== undefined) yield [i + 1, a[i]];
    if (this.h !== null) for (const [k, v] of this.h) yield [k, v];
  }
}

class MR extends Array { constructor(n) { super(n); } } // (sized: new MR(n) and index fill, about 4x faster than push)
export class Buf {
  constructor(n, u8) { this.u8 = u8 || new Uint8Array(n); this.dv = new DataView(this.u8.buffer, this.u8.byteOffset, this.u8.byteLength); this.n = this.u8.length; }
  static from(ta) { return new Buf(0, new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength)); }
  i32() { return new Int32Array(this.u8.buffer, this.u8.byteOffset, this.n >> 2); }
  f64() { return new Float64Array(this.u8.buffer, this.u8.byteOffset, this.n >> 3); }
}

const U32 = 4294967296;
const bit32 = {
  band: (...a) => { let r = -1; for (const x of a) r &= x; return r >>> 0; },
  bor: (...a) => { let r = 0; for (const x of a) r |= x; return r >>> 0; },
  bxor: (...a) => { let r = 0; for (const x of a) r ^= x; return r >>> 0; },
  bnot: (x) => (~x) >>> 0,
  lshift: (x, n) => (n >= 32 || n <= -32) ? 0 : n >= 0 ? (x << n) >>> 0 : (x >>> -n),
  rshift: (x, n) => (n >= 32 || n <= -32) ? 0 : n >= 0 ? (x >>> n) : ((x << -n) >>> 0),
  arshift: (x, n) => n >= 32 ? ((x | 0) < 0 ? 0xFFFFFFFF : 0) : ((x | 0) >> n) >>> 0,
  lrotate: (x, n) => { n &= 31; return ((x << n) | (x >>> (32 - n))) >>> 0; },
  rrotate: (x, n) => { n &= 31; return ((x >>> n) | (x << (32 - n))) >>> 0; },
  countlz: (x) => Math.clz32(x),
  countrz: (x) => { x >>>= 0; if (x === 0) return 32; let c = 0; while (!(x & 1)) { x >>>= 1; c++; } return c; },
  extract: (x, f, w = 1) => ((x >>> f) & (w >= 32 ? 0xFFFFFFFF : ((1 << w) - 1))) >>> 0,
  btest: (...a) => bit32.band(...a) !== 0,
};

function fmtNum(x) {
  if (Number.isInteger(x) && Math.abs(x) < 1e15) return String(x);
  if (x !== x) return "nan"; if (x === Infinity) return "inf"; if (x === -Infinity) return "-inf";
  let s = x.toPrecision(14); if (s.includes("e")) { const [m, e] = s.split("e"); return (m.includes(".") ? m.replace(/\.?0+$/, "") : m) + "e" + (e[0] === "-" ? "-" : "+") + e.replace(/^[+-]/, "").padStart(2, "0"); }
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}
function tostr(v) { if (v === undefined) return "nil"; if (typeof v === "number") return fmtNum(v); if (typeof v === "boolean") return String(v); if (v instanceof LT) return "table"; if (typeof v === "function") return "function"; return String(v); }

function format(f, ...args) {
  let i = 0;
  return f.replace(/%([-+ 0#]*)(\d+)?(?:\.(\d+))?([dioxXeEfgGsqc%])/g, (m, flags, w, p, c) => {
    if (c === "%") return "%";
    const v = args[i++]; let s;
    if (c === "d" || c === "i") s = String(Math.trunc(v));
    else if (c === "f") s = Number(v).toFixed(p === undefined ? 6 : +p);
    else if (c === "g" || c === "G") s = fmtNum(Number(v));
    else if (c === "e" || c === "E") s = Number(v).toExponential(p === undefined ? 6 : +p);
    else if (c === "x") s = (v >>> 0).toString(16); else if (c === "X") s = (v >>> 0).toString(16).toUpperCase();
    else if (c === "c") s = String.fromCharCode(v);
    else s = tostr(v);
    if (flags.includes("+") && typeof v === "number" && v >= 0) s = "+" + s;
    if (w) { const n = +w; s = flags.includes("-") ? s.padEnd(n) : (flags.includes("0") && c !== "s" ? s.padStart(n, "0") : s.padStart(n)); }
    return s;
  });
}

export function makeRuntime() {
  const R = {};
  R.g = {};
  R.g.coroutine = {
    create: (f) => ({ f, gen: null, dead: false }),
    resume: (c) => { if (c.dead) return R.mr([false, "cannot resume dead coroutine"]); try { if (!c.gen) c.gen = c.f(); const r = c.gen.next(); if (r.done) c.dead = true; return R.mr([true]); } catch (e) { c.dead = true; return R.mr([false, e.message]); } },
    status: (c) => (c.dead ? "dead" : "suspended"),
  };
  R.tbl = (arr, kv) => { const t = new LT(); if (arr) for (let i = 0; i < arr.length; i++) { if (arr[i] === undefined) { t.a.length = 0; for (let j = 0; j < arr.length; j++) if (arr[j] !== undefined) t.set(j + 1, arr[j]); break; } t.a.push(arr[i]); } if (kv) for (const [k, v] of kv) t.set(k, v); return t; };
  R.idx = (o, k) => {
    if (o instanceof LT) return o.get(k);
    if (o === undefined) throw new Error(`attempt to index nil with '${tostr(k)}'`);
    if (typeof o === "string") { const f = R.string[k]; return f; }
    if (o && typeof o === "object" && k in o) return o[k];
    throw new Error(`attempt to index ${typeof o}`);
  };
  R.set = (o, k, v) => { if (o instanceof LT) { if (o.mt !== null && o.getRaw(k) === undefined) { const ni = o.mt.getRaw("__newindex"); if (typeof ni === "function") return ni(o, k, v); } o.set(k, v); } else if (o === undefined) throw new Error("attempt to index nil"); else o[k] = v; };
  R.len = (o) => o instanceof LT ? o.a.length : typeof o === "string" ? o.length : o instanceof Buf ? o.n : (() => { throw new Error("attempt to get length of " + typeof o); })();
  R.call = (f, ...a) => { if (typeof f !== "function") throw new Error("attempt to call " + tostr(f)); return f(...a); };
  R.callm = (o, m, ...a) => { const f = R.idx(o, m); if (typeof f !== "function") throw new Error(`attempt to call method '${m}' (${tostr(f)})`); return f(o, ...a); };
  R.mod = (a, b) => a - Math.floor(a / b) * b;
  R.cat = (a, b) => (typeof a === "string" ? a : tostr(a)) + (typeof b === "string" ? b : tostr(b));
  R.mr = (arr) => { const n = arr.length, m = new MR(n); for (let i = 0; i < n; i++) m[i] = arr[i]; return m; };
  R.f1 = (v) => v instanceof MR ? v[0] : v;
  R.mv = (v) => v instanceof MR ? v : [v];
  R.mvn = (v, n) => { const a = v instanceof MR ? v : [v], o = new Array(n); for (let i = 0; i < n; i++) o[i] = a[i]; return o; };
  R.iterp = function* (t) { if (t instanceof LT) { yield* t.pairs(); } else throw new Error("pairs on " + typeof t); };
  R.iteri = function* (t) { for (let i = 1; ; i++) { const v = t.get(i); if (v === undefined) return; yield [i, v]; } };
  R.forin = function* (f, s, c) {
    if (f instanceof LT) { yield* f.pairs(); return; }
    for (;;) { const r = f(s, c); const a = r instanceof MR ? r : [r]; if (a[0] === undefined) return; c = a[0]; yield a; }
  };
  R.next = (t, k) => { if (k === undefined) { for (const e of t.pairs()) return R.mr(e); return undefined; } let take = false; for (const e of t.pairs()) { if (take) return R.mr(e); if (e[0] === k) take = true; } return undefined; };
  R.pairs = (t) => t; R.ipairs = (t) => t;
  R.setmetatable = (t, mt) => { t.mt = mt === undefined ? null : mt; return t; };
  R.getmetatable = (t) => t.mt === null ? undefined : t.mt;
  R.rawget = (t, k) => t.getRaw(k); R.rawset = (t, k, v) => { t.set(k, v); return t; }; R.rawequal = (a, b) => a === b;
  R.tostring = tostr;
  R.tonumber = (v, base) => { if (typeof v === "number") return v; if (typeof v !== "string") return undefined; const s = v.trim(); if (base) { const n = parseInt(s, base); return Number.isNaN(n) ? undefined : n; } if (s === "" || Number.isNaN(Number(s))) return undefined; return Number(s); };
  R.type = (v) => v === undefined ? "nil" : typeof v === "number" ? "number" : typeof v === "string" ? "string" : typeof v === "boolean" ? "boolean" : typeof v === "function" ? "function" : v instanceof Buf ? "buffer" : "table";
  R.typeof = R.type;
  R.assert = (c, m) => { if (c === undefined || c === false) throw new Error(m === undefined ? "assertion failed!" : tostr(m)); return c; };
  R.error = (m) => { throw new Error(tostr(m)); };
  R.print = (...a) => console.log(a.map(tostr).join("\t")); R.warn = R.print;
  R.select = (n, ...a) => n === "#" ? a.length : R.mr(a.slice(n < 0 ? a.length + n : n - 1));
  R.unpack = (t, i = 1, j) => R.mr(Array.from({ length: (j === undefined ? t.a.length : j) - i + 1 }, (_, x) => t.get(i + x)));
  R.pcall = (f, ...a) => { try { const r = f(...a); return R.mr([true, ...R.mv(r)]); } catch (e) { return R.mr([false, e.message]); } };

  R.math = {
    floor: Math.floor, ceil: Math.ceil, sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, pow: Math.pow,
    log: (x, b) => b === undefined ? Math.log(x) : b === 2 ? Math.log2(x) : b === 10 ? Math.log10(x) : Math.log(x) / Math.log(b),
    max: Math.max, min: Math.min, huge: Infinity, pi: Math.PI, atan2: Math.atan2, atan: Math.atan, asin: Math.asin, acos: Math.acos, fmod: (a, b) => a % b,
    round: (x) => x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5), sign: Math.sign, clamp: (x, a, b) => Math.min(Math.max(x, a), b),
    random: () => { throw new Error("math.random is not allowed in the sim"); },
    modf: (x) => R.mr([Math.trunc(x), x - Math.trunc(x)]),
  };
  R.bit32 = bit32;
  R.os = { clock: () => performance.now() / 1000, time: () => Date.now() / 1000 };
  R.string = {
    format, len: (s) => s.length, sub: (s, i, j = -1) => { const n = s.length; if (i < 0) i = Math.max(n + i + 1, 1); else if (i === 0) i = 1; if (j < 0) j = n + j + 1; else if (j > n) j = n; return i > j ? "" : s.slice(i - 1, j); },
    rep: (s, n) => s.repeat(Math.max(0, n)), lower: (s) => s.toLowerCase(), upper: (s) => s.toUpperCase(), byte: (s, i = 1) => s.charCodeAt(i - 1), char: (...a) => String.fromCharCode(...a),
  };
  R.table = {
    insert: (t, a, b) => { if (b === undefined && arguments.length < 3) { } },
    remove: (t, pos) => { const a = t.a, n = a.length; if (n === 0) return undefined; if (pos === undefined) pos = n; if (pos < 1 || pos > n) return undefined; const v = a.splice(pos - 1, 1)[0]; return v; },
    clear: (t) => { t.a.length = 0; if (t.h) t.h.clear(); },
    create: (n, v) => { const t = new LT(); if (v !== undefined) for (let i = 0; i < n; i++) t.a.push(v); return t; },
    clone: (t) => { const c = new LT(); c.a = t.a.slice(); if (t.h) c.h = new Map(t.h); c.mt = t.mt; return c; },
    find: (t, v, init = 1) => { for (let i = init; i <= t.a.length; i++) if (t.a[i - 1] === v) return i; return undefined; },
    sort: (t, cmp) => { const a = t.a; if (cmp) { const lt = (x, y) => T(cmp(x, y)); a.sort((x, y) => lt(x, y) ? -1 : lt(y, x) ? 1 : 0); } else a.sort((x, y) => x < y ? -1 : x > y ? 1 : 0); },
    concat: (t, sep = "", i = 1, j) => { const parts = []; for (let k = i; k <= (j === undefined ? t.a.length : j); k++) parts.push(tostr(t.get(k))); return parts.join(sep); },
    unpack: (...a) => R.unpack(...a),
    freeze: (t) => t, isfrozen: () => false,
    move: (a1, f, e, t, a2 = a1) => { const tmp = []; for (let i = f; i <= e; i++) tmp.push(a1.get(i)); tmp.forEach((v, i) => a2.set(t + i, v)); return a2; },
  };
  R.table.insert = function (t, a, b) { if (arguments.length === 2) { if (a !== undefined) t.set(t.a.length + 1, a); } else { const pos = a; if (pos === t.a.length + 1) t.set(pos, b); else { t.a.splice(pos - 1, 0, b); } } };

  const rb = (b, o) => { if (o < 0 || o >= b.n) throw new Error("buffer access out of bounds"); };
  R.buffer = {
    create: (n) => new Buf(n), len: (b) => b.n,
    readi8: (b, o) => b.dv.getInt8(o), readu8: (b, o) => b.dv.getUint8(o), readi16: (b, o) => b.dv.getInt16(o, true), readu16: (b, o) => b.dv.getUint16(o, true),
    readi32: (b, o) => b.dv.getInt32(o, true), readu32: (b, o) => b.dv.getUint32(o, true), readf32: (b, o) => b.dv.getFloat32(o, true), readf64: (b, o) => b.dv.getFloat64(o, true),
    writei8: (b, o, v) => b.dv.setInt8(o, v), writeu8: (b, o, v) => b.dv.setUint8(o, v), writei16: (b, o, v) => b.dv.setInt16(o, v, true), writeu16: (b, o, v) => b.dv.setUint16(o, v, true),
    writei32: (b, o, v) => b.dv.setInt32(o, v, true), writeu32: (b, o, v) => b.dv.setUint32(o, v, true), writef32: (b, o, v) => b.dv.setFloat32(o, v, true), writef64: (b, o, v) => b.dv.setFloat64(o, v, true),
    fill: (b, o, v, n) => { b.u8.fill(v, o, n === undefined ? b.n : o + n); },
    copy: (d, doff, s, soff = 0, n) => { const e = n === undefined ? s.n : soff + n; d.u8.set(s.u8.subarray(soff, e), doff); },
    tostring: (b) => String.fromCharCode(...b.u8), fromstring: (s) => { const b = new Buf(s.length); for (let i = 0; i < s.length; i++) b.u8[i] = s.charCodeAt(i); return b; },
  };
  // native vector (Luau vector, float32 x, y, z)
  class V { constructor(x, y, z) { this.x = f32(x); this.y = f32(y); this.z = f32(z); } valueOf() { throw new Error("vector used in plain arithmetic"); } }
  const vo = (a, b, f) => { if (typeof a === "number") return new V(f(a, b.x), f(a, b.y), f(a, b.z)); if (typeof b === "number") { const s = f32(b); return new V(f(a.x, s), f(a.y, s), f(a.z, s)); } return new V(f(a.x, b.x), f(a.y, b.y), f(a.z, b.z)); };
  R.vadd = (a, b) => typeof a === "number" && typeof b === "number" ? a + b : vo(a, b, (x, y) => x + y);
  R.vsub = (a, b) => typeof a === "number" && typeof b === "number" ? a - b : vo(a, b, (x, y) => x - y);
  R.vmul = (a, b) => typeof a === "number" && typeof b === "number" ? a * b : vo(a, b, (x, y) => x * y);
  R.vdiv = (a, b) => typeof a === "number" && typeof b === "number" ? a / b : vo(a, b, (x, y) => x / y);
  R.Vector2 = { new: (x = 0, y = 0) => new V(x, y, 0), zero: new V(0, 0, 0) };
  R.Vector3 = { new: (x = 0, y = 0, z = 0) => new V(x, y, z), zero: new V(0, 0, 0), one: new V(1, 1, 1) };
  R.vector = { create: (x, y, z = 0) => new V(x, y, z), magnitude: (v) => f32(Math.sqrt(f32(f32(f32(v.x * v.x) + f32(v.y * v.y)) + f32(v.z * v.z)))), dot: (a, b) => f32(f32(f32(a.x * b.x) + f32(a.y * b.y)) + f32(a.z * b.z)) };
  R.task = { spawn: (f, ...a) => f(...a), defer: (f, ...a) => f(...a), wait: () => { throw new Error("task.wait in the sim"); } };
  return R;
}

const T = (v) => v !== undefined && v !== false;

// Load a set of transpiled modules: { "Core/Rules": factoryFn, ... }. require("./Rules") resolves relative to the module's folder.
export function loadModules(mods, R = makeRuntime()) {
  const cache = new Map(), loading = new Set();
  const norm = (from, name) => {
    if (name.startsWith("./") || name.startsWith("../")) { const dir = from.split("/").slice(0, -1); for (const p of name.split("/")) { if (p === ".") continue; if (p === "..") dir.pop(); else dir.push(p); } return dir.join("/"); }
    return name;
  };
  const req = (from) => (name) => {
    const key = norm(from, name);
    if (cache.has(key)) return cache.get(key);
    const f = mods[key]; if (!f) throw new Error("module not found: " + key);
    if (loading.has(key)) throw new Error("require cycle through " + key);
    loading.add(key); let r = f(R, req(key)); loading.delete(key); if (r === undefined) r = true; cache.set(key, r); return r;
  };
  return { R, require: (n) => req("")(n) };
}
