// node test/ship_lost_check.mjs : a destroyed ship pops where it was (MapView._on_unit_removed, DEL_DESTROYED): a warship that leaves the list does,
// a transport that leaves short of the end of its route does, one that vanishes at the end of its route (it landed) does not
globalThis.Image = class { set src(v) { setTimeout(() => this.onload && this.onload(), 0); } }; globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, fillRect() {}, getImageData: () => ({ data: [] }) }), width: 0, height: 0 }) };
const { createUnits } = await import("../src/units.js");
let api; try { api = await createUnits("../../assets/rw/map_sprites"); } catch (e) { console.log("SKIP (needs the browser's canvas): " + e.message); process.exit(0); }
const pops = []; api.onShipLost = (x, y) => pops.push([x, y]);
const route = { pts: [0, 0, 200, 0], cum: [0, 200] }; let fails = 0; const ok = (c, s) => { console.log(c ? "  ok  " : "  FAIL", s); if (!c) fails++; };
api.tick = 1; api.ingest({ warships: [{ uid: 1, o: 2, pos: [50.5, 20.5] }], boats: [{ uid: 5, a: 2, d: 40, ...route }, { uid: 6, a: 2, d: 198, ...route }] });
api.tick = 2; api.ingest({ warships: [], boats: [] });
ok(pops.length === 2, "two pops: " + JSON.stringify(pops));
ok(pops.some((p) => p[0] === 50.5 && p[1] === 20.5), "the warship popped at its last position");
ok(pops.some((p) => Math.abs(p[0] - 20) < 1), "the sunk transport popped mid-route (20 tiles in)");
console.log(fails ? "SHIP_LOST FAIL" : "SHIP_LOST PASS"); process.exit(fails ? 1 : 0);
