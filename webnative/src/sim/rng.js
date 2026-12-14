// Bit-exact Godot 4 RandomNumberGenerator (RandomPCG = PCG32 XSH-RR with Godot's randf / randi_range / randf_range)
// and GDScript hash(): a JS port of luau/sim/Core/GodotRng.luau (upstream RoWorld src/shared/Core/GodotRng.luau).
// The 64-bit state is two uint32 halves; all arithmetic stays exact in doubles / 32-bit ints (no BigInt: the AI draws
// thousands of numbers a tick). hashPackedInt32 is Variant::hash() of a PackedInt32Array (murmur3 over its bytes),
// the number tests/sim_hash.gd prints as owner=.
const TWO32 = 4294967296;

function mul32x32(a, b) { // full 64-bit product of two uint32 -> [hi, lo]
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16;
  const mid = a1 * b0 + a0 * b1, midlo = mid % 65536, midhi = (mid - midlo) / 65536;
  const t = a0 * b0 + midlo * 65536, lo = t % TWO32, carry = (t - lo) / TWO32;
  return [(a1 * b1 + midhi + carry) % TWO32, lo];
}
function mul64(ahi, alo, bhi, blo) {
  const [hi, lo] = mul32x32(alo, blo);
  return [(hi + (Math.imul(ahi, blo) >>> 0) + (Math.imul(alo, bhi) >>> 0)) % TWO32, lo];
}
function add64(ahi, alo, bhi, blo) {
  let lo = alo + blo, carry = 0; if (lo >= TWO32) { lo -= TWO32; carry = 1; }
  return [(ahi + bhi + carry) % TWO32, lo];
}
function split64(x) { // int64 (|x| < 2^53) -> [hi, lo], two's complement
  if (x >= 0) { const lo = x % TWO32; return [((x - lo) / TWO32) % TWO32, lo]; }
  const ax = -x, lo = ax % TWO32, hi = ((ax - lo) / TWO32) % TWO32;
  return add64(TWO32 - 1 - hi, TWO32 - 1 - lo, 0, 1);
}
const shl64 = (hi, lo, n) => (n >= 32 ? [(lo << (n - 32)) >>> 0, 0] : [((hi << n) | (lo >>> (32 - n))) >>> 0, (lo << n) >>> 0]);
const shr64 = (hi, lo, n) => (n >= 32 ? [0, hi >>> (n - 32)] : [hi >>> n, ((lo >>> n) | (hi << (32 - n))) >>> 0]);
const rrot = (x, r) => (r === 0 ? x >>> 0 : ((x >>> r) | (x << (32 - r))) >>> 0);
export const f32 = Math.fround;

/** GDScript hash(int): Variant::hash() -> hash_one_uint64 (Thomas Wang 64 -> 32) */
export function hashInt(x) {
  let [hi, lo] = split64(x), s;
  s = shl64(hi, lo, 18); [hi, lo] = add64(TWO32 - 1 - hi, TWO32 - 1 - lo, s[0], s[1]);
  s = shr64(hi, lo, 31); hi = (hi ^ s[0]) >>> 0; lo = (lo ^ s[1]) >>> 0;
  [hi, lo] = mul64(hi, lo, 0, 21);
  s = shr64(hi, lo, 11); hi = (hi ^ s[0]) >>> 0; lo = (lo ^ s[1]) >>> 0;
  s = shl64(hi, lo, 6); [hi, lo] = add64(hi, lo, s[0], s[1]);
  s = shr64(hi, lo, 22); hi = (hi ^ s[0]) >>> 0; lo = (lo ^ s[1]) >>> 0;
  return lo;
}

const MHI = 0x5851f42d, MLO = 0x4c957f2d, DINC_HI = 0x14057b7e, DINC_LO = 0xf767814f;

export class GodotRng {
  /** seeded like `rng.seed = hash(seed)`; raw = true seeds with `seed` itself (RandomNumberGenerator.seed = n) */
  constructor(seed = 0, raw = false) { this.seed = 0; this.shi = 0; this.slo = 0; this.ihi = 0; this.ilo = 0; this.calls = 0; this.setSeed(raw ? seed : hashInt(seed)); }
  _step() { // pcg32_random_r
    const ohi = this.shi, olo = this.slo, m = mul64(ohi, olo, MHI, MLO), n = add64(m[0], m[1], this.ihi, this.ilo);
    this.shi = n[0]; this.slo = n[1];
    const s = shr64(ohi, olo, 18), xhi = (ohi ^ s[0]) >>> 0, xlo = (olo ^ s[1]) >>> 0;
    return rrot(((xlo >>> 27) | (xhi << 5)) >>> 0, ohi >>> 27);
  }
  /** RandomPCG::seed: pcg32_srandom_r(seed, PCG_DEFAULT_INC_64) */
  setSeed(seed) {
    this.seed = seed; const inc = shl64(DINC_HI, DINC_LO, 1); this.ihi = inc[0]; this.ilo = (inc[1] | 1) >>> 0;
    this.shi = 0; this.slo = 0; this._step(); const s = split64(seed), n = add64(this.shi, this.slo, s[0], s[1]); this.shi = n[0]; this.slo = n[1]; this._step();
  }
  randi() { this.calls++; return this._step(); }
  _bounded(bound) { const threshold = (TWO32 - bound) % bound; for (;;) { const r = this._step(); if (r >= threshold) return r % bound; } }
  /** RandomPCG::randf(): [0, 1], a float32 */
  randf() {
    this.calls++; const proto = this._step(); if (proto === 0) return 0;
    return f32((this._step() | 0x80000001) >>> 0) * 2 ** (-32 - Math.clz32(proto));
  }
  /** RandomPCG::random(int, int): inclusive, unbiased */
  randiRange(from, to) {
    if (from === to) return from; this.calls++;
    return this._bounded((Math.abs(from - to) + 1) % TWO32) + Math.min(from, to);
  }
  /** RandomPCG::random(float, float) in float32; GodotRng.FUSED: the build fuses a*b+c (calibrate from Godot's own output) */
  randfRange(from, to) {
    const r = this.randf(), a = f32(from), d = f32(f32(to) - a);
    return GodotRng.FUSED ? f32(r * d + a) : f32(f32(r * d) + a);
  }
  /** state = (hi << 32) + lo from two uint32 halves (the Luau modules return them) */
  setState(hi, lo) { this.shi = hi >>> 0; this.slo = lo >>> 0; }
  /** RandomNumberGenerator.state as a signed int64 decimal string */
  stateString() { let hi = this.shi, lo = this.slo; const neg = hi >= 0x80000000; if (neg) [hi, lo] = add64(TWO32 - 1 - hi, TWO32 - 1 - lo, 0, 1); return (neg ? "-" : "") + (BigInt(hi) * 4294967296n + BigInt(lo)).toString(); }
}
GodotRng.FUSED = false;

// ---- Variant::hash() of a PackedInt32Array: hash_murmur3_buffer(bytes, len * 4, HASH_MURMUR3_SEED) ----
const MURMUR_SEED = 0x7f07c65;
const rotl32 = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
function fmix32(h) { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0; }
/** hash(PackedInt32Array): every element is one little-endian 4-byte block (no tail) */
export function hashPackedInt32(arr, seed = MURMUR_SEED) {
  const n = arr.length; if (n === 0) return hashMurmur3One64(0);
  let h1 = seed >>> 0;
  for (let i = 0; i < n; i++) {
    let k1 = arr[i] | 0; k1 = Math.imul(k1, 0xcc9e2d51); k1 = rotl32(k1 >>> 0, 15); k1 = Math.imul(k1, 0x1b873593);
    h1 ^= k1; h1 = rotl32(h1 >>> 0, 13); h1 = (Math.imul(h1, 5) + 0xe6546b64) >>> 0;
  }
  h1 ^= n * 4; return fmix32(h1 >>> 0);
}
/** hash_murmur3_one_64(0, seed), unfinalised: what Godot returns for an empty PackedInt32Array (checked against Godot 4.5.1) */
export function hashMurmur3One64(v, seed = MURMUR_SEED) {
  const [hi, lo] = split64(v); let h = seed >>> 0;
  for (const part of [lo, hi]) { let k = Math.imul(part, 0xcc9e2d51); k = rotl32(k >>> 0, 15); k = Math.imul(k, 0x1b873593); h ^= k; h = rotl32(h >>> 0, 13); h = (Math.imul(h, 5) + 0xe6546b64) >>> 0; }
  return h >>> 0;
}
