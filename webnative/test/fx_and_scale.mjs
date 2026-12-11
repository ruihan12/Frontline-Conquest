// Unit/integration check for k_lin scaling (ranges + UI rules), map effects (fx.js), fronts.js, net_meter.js, mem_overlay.js.
import assert from "node:assert/strict";
globalThis.location = { search: "" };
if (!globalThis.navigator) Object.defineProperty(globalThis, "navigator", { value: { maxTouchPoints: 0 }, configurable: true });
globalThis.matchMedia = () => ({ matches: false });
globalThis.document = { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 10 }), font: "" }) }) };
const { createRanges } = await import("../src/ranges.js");
const { createMapInfo, createRules } = await import("../src/ui/rules.js");
const { createFx } = await import("../src/fx.js");
const { createFronts } = await import("../src/fronts.js");
const { createNetMeter } = await import("../src/net_meter.js");
const { createMemOverlay } = await import("../src/mem_overlay.js");

// 1. UI rules k_lin scaling
const codes = new Uint8Array(100 * 100).fill(1);
const mkCtx = (kLin) => ({
  me: () => 1, ratio: 0.25, in_match: () => true, my: () => ({ id: 1, alive: true, troops: 1000, gold: 1e6 }),
  hooks: { hasUnlock: () => true },
  state: {
    tick: 100, phase: 2, map: createMapInfo(codes, 100, 100, kLin),
    raw: { myCoast: false, units: { boats: [], warships: [] } },
    structures: () => [{ k: 14, o: 1, tile: 10 * 100 + 10, level: 1, bt: 0, shots: [] }],
    tile_owner: () => 1, are_allies: () => false, same_team: () => false,
    attacks: () => [], get_owner: () => ({ id: 1, alive: true }), is_capital_tile: () => false,
  },
});
const r1 = createRules(mkCtx(1)), r2 = createRules(mkCtx(2));
assert.equal(r1.nuke_radius("atom"), 30);
assert.equal(r2.nuke_radius("atom"), 15);
assert.equal(r1.nuke_radius("hydrogen"), 100);
assert.equal(r2.nuke_radius("hydrogen"), 50);
// Airfield range is 390 at k_lin=1, 195 at k_lin=2 (tile 10,10 to 250,10 is 240 tiles: in reach at k=1? wait W=100, check dy=240: use 200+10 vs 10)
const r1Reach = r1.in_reach(7, 7, 10 * 100 + 90);
assert.equal(r1Reach, true);

// 2. Range rings k_lin scaling
let curK = 1, arcs = [];
const ctx2d = { save() {}, restore() {}, beginPath() {}, arc(x, y, r) { arcs.push(r); }, fill() {}, stroke() {}, set fillStyle(v) {}, set strokeStyle(v) {}, set lineWidth(v) {} };
const rg = createRanges({ me: () => 1, allies: () => false, ownerAt: () => 2, isWater: () => false, color: () => [255, 0, 0], k: () => curK });
const v = { zoom: 4, dpr: 1, cx: 50, cy: 50 };
const structs = [{ k: 4, o: 1, tile: 50 * 100 + 50, level: 1, bt: 0 }];
rg.draw(ctx2d, v, 800, 600, structs, 100, 100, 10, 1000);
const rad1 = arcs[0];
arcs = []; curK = 2;
rg.draw(ctx2d, v, 800, 600, structs, 100, 100, 10, 1000);
const rad2 = arcs[0];
assert.ok(Math.abs(rad1 - 280) < 0.01 && Math.abs(rad2 - 140) < 0.01, `expected 280 and 140, got ${rad1}, ${rad2}`);

// 3. Map effects (nuke + sam) and fronts draw without error
globalThis.Image = class { constructor() { this.complete = false; } };
const fx = createFx("none"); fx.W = 100; fx.k = 1;
fx.nuke(0, 50 * 100 + 50, 30);
fx.sam(50.5, 50.5);
const fctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, val) => ((t[k] = val), true) });
fx.draw(fctx, v, 800, 600, performance.now() + 100);
const fr = createFronts();
const own = new Uint16Array(100 * 100), mine = new Map([[2, new Set([50 * 100 + 50])]]);
own[50 * 100 + 50] = 1; own[50 * 100 + 51] = 2;
fr.draw(fctx, v, 800, 600, { k: 1, playing: true, attacks: [{ aid: 1, a: 1, t: 2, tr: 5000 }], owner: own, mine, W: 100, H: 100, kindOf: () => 0 }, performance.now());

// 4. NetMeter + MemOverlay (disabled mode safe no-op)
const nm = createNetMeter(false); nm.order(1, true, 10, 0); nm.mine(1, 20, 50); nm.tick(1, 50); nm.frame(100, true, 60);
const mo = createMemOverlay(false); mo.frame(100, { tick: 1, fps: 60, w: 800, h: 600 });

// structure_layer.gd helpers (src/overlay.js): icon scale, border colour, progress bar
const { iconScale, borderColor, progressOf } = await import("../src/overlay.js");
assert.deepEqual([0.5, 1.2, 2, 3, 7, 14].map(iconScale).map((x) => +x.toFixed(3)), [0.3, 0.3, 0.667, 1, 1, 2]);
assert.deepEqual(borderColor([200, 60, 60]).map(Math.round), [153, 43, 43]);
assert.deepEqual(borderColor([128, 128, 128]).map(Math.round), [96, 96, 96]);
assert.equal(progressOf({ k: 0, bt: 1, bmax: 2 }, 0), 0.5);
assert.equal(progressOf({ k: 4, level: 2, shots: [100] }, 145), 0.75); // one of two SAM slots half reloaded
assert.equal(progressOf({ k: 4, level: 1, shots: [0] }, 200), -1);
assert.equal(progressOf({ k: 0, cd: 3, cmax: 6 }, 0), 0.5);

console.log("FX_AND_SCALE_TEST PASS");
