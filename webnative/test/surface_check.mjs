// node test/surface_check.mjs: src/territory.js's MapSurface palette and terrain_pixel against numbers printed by Godot
// (client/map/map_surface.gd saturate / darken / contrast rows, game/map.gd terrain_pixel; 2026-12-11, v1.2.2.1).
import assert from "node:assert/strict";
const { surfacePalette, terrainPixel, terrainRGBA } = await import("../src/territory.js");
const PAL = [[[185,66,66],[200,51,51],[153,43,43],[179,96,96],[99,117,28],[116,152,62]],[[50,118,203],[31,116,222],[27,90,169],[84,131,190],[18,148,110],[55,175,124]],[[208,205,200],[229,224,218],[180,174,164],[199,194,187],[117,202,107],[129,215,121]],[[46,190,97],[26,206,89],[22,145,65],[80,172,113],[14,183,42],[52,201,73]]];
const TP = [[0,[71,133,181]],[5,[66,128,176]],[10,[61,123,171]],[64,[126,170,203]],[128,[190,220,138]],[133,[190,210,138]],[140,[224,207,162]],[150,[241,241,241]],[159,[60,60,60]],[192,[204,203,158]],[190,[245,245,245]]];
[[200,60,60],[40,120,220],[209,205,199],[30,200,90]].forEach((c, i) => assert.deepEqual(surfacePalette(c, null).slice(0, 6).map((r) => r.map((v) => Math.round(v * 255))), PAL[i], "palette " + c));
for (const [b, c] of TP) assert.deepEqual(terrainPixel(b), c, "terrain byte " + b);
// a skin's secondary colour comes from the fill (CosmeticsRules.secondary(skin, saturated fill))
const f = surfacePalette([200, 60, 60], null)[0], s = surfacePalette([200, 60, 60], { tone: 0.5 });
assert.deepEqual(s[6].map((v) => +v.toFixed(4)), f.map((v) => +(v + (1 - v) * 0.5).toFixed(4)));
// the land-code fallback: water alpha 0, a coast of sand and shallow water, deeper water further out
const W = 6, H = 1, t = terrainRGBA(W, H, new Uint8Array([1, 1, 0, 0, 0, 0]), null), px = (i) => [...t.slice(i * 4, i * 4 + 4)];
assert.deepEqual(px(1), [0xcc, 0xcb, 0x9e, 255]); assert.deepEqual(px(2), [...terrainPixel(64), 0]); assert.deepEqual(px(3), [...terrainPixel(1), 0]); assert.deepEqual(px(4), [...terrainPixel(2), 0]);
console.log("SURFACE_TEST PASS");
