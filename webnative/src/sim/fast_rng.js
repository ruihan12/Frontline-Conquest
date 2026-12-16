// The transpiled GodotRng (gen/GodotRng.js) steps its PCG32 through Luau-style multi-return calls (about 15% of a tick on a slow CPU).
// These replacements do the same arithmetic on the same instance fields with no allocation; test/fast_rng_check.mjs compares them with
// src/sim/rng.js (itself checked against Godot) over a million draws. Installed by link.js on the Luau GodotRng table.
const TWO32 = 4294967296, MHI = 0x5851f42d, MLO = 0x4c957f2d;
let H = 0; // the high word of the last mulHi call
function mul(a, b) { // a * b (both uint32): returns the low word, leaves the high word in H
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16, mid = a0 * b1 + a1 * b0, t = a0 * b0 + (mid % 65536) * 65536;
  H = a1 * b1 + Math.floor(mid / 65536) + Math.floor(t / TWO32); return t >>> 0;
}
export function step(h) { // h: the instance's Map of fields
  const ohi = h.get("shi"), olo = h.get("slo"), lo0 = mul(olo, MLO), hi0 = (H + Math.imul(ohi, MLO) + Math.imul(olo, MHI)) >>> 0;
  const lo = lo0 + h.get("ilo"); h.set("slo", lo >>> 0); h.set("shi", (hi0 + h.get("ihi") + (lo >= TWO32 ? 1 : 0)) >>> 0);
  const xhi = (ohi ^ (ohi >>> 18)) >>> 0, xlo = (olo ^ (((olo >>> 18) | (ohi << 14)) >>> 0)) >>> 0, xs = ((xlo >>> 27) | (xhi << 5)) >>> 0, rot = ohi >>> 27;
  return ((xs >>> rot) | (xs << ((32 - rot) & 31))) >>> 0;
}
const buf = new Float32Array(1);
export function install(G, R) {
  const calls = (h) => h.set("calls", h.get("calls") + 1);
  const bounded = (h, bound) => { const th = (TWO32 - bound) % bound; for (;;) { const r = step(h); if (r >= th) return r % bound; } };
  R.set(G, "randi", (self) => { const h = self.h; calls(h); return step(h); });
  R.set(G, "randf", (self) => {
    const h = self.h; calls(h); const proto = step(h); if (proto === 0) return 0.0;
    buf[0] = (step(h) | 0x80000001) >>> 0; return buf[0] * Math.pow(2, -32 - Math.clz32(proto));
  });
  R.set(G, "randi_range", (self, from, to) => { if (from === to) return from; const h = self.h; calls(h); return bounded(h, (Math.abs(from - to) + 1) % TWO32) + (from < to ? from : to); });
}
