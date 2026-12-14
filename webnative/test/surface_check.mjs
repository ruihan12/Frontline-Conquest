// node test/surface_check.mjs: src/territory.js's MapSurface palette and terrain_pixel against numbers printed by Godot
// (client/map/map_surface.gd saturate / darken / contrast rows, game/map.gd terrain_pixel; 2026-12-11, v1.2.2.1).
import assert from "node:assert/strict";
const { surfacePalette, terrainPixel, terrainRGBA } = await import("../src/territory.js");
const PAL = [[[185,66,66],[200,51,51],[153,43,43],[179,96,96],[99,117,28],[116,152,62]],[[50,118,203],[31,116,222],[27,90,169],[84,131,190],[18,148,110],[55,175,124]],[[208,205,200],[229,224,218],[180,174,164],[199,194,187],[117,202,107],[129,215,121]],[[46,190,97],[26,206,89],[22,145,65],[80,172,113],[14,183,42],[52,201,73]]];
const TP = [[0,[81,127,157]],[1,[81,127,157]],[5,[74,120,153]],[10,[66,111,148]],[14,[59,104,144]],[15,[58,103,143]],[20,[58,103,143]],[31,[58,103,143]],[64,[138,183,206]],[65,[138,183,206]],[128,[197,217,174]],[133,[182,210,166]],[137,[173,206,162]],[138,[214,194,173]],[140,[217,199,179]],[145,[224,211,193]],[149,[222,228,233]],[150,[222,228,233]],[159,[60,60,60]],[192,[224,215,188]],[200,[224,215,188]]]; // (Godot UpstreamMaps.terrain_color, v1.2.2.2 palette)
[[200,60,60],[40,120,220],[209,205,199],[30,200,90]].forEach((c, i) => assert.deepEqual(surfacePalette(c, null).slice(0, 6).map((r) => r.map((v) => Math.round(v * 255))), PAL[i], "palette " + c));
for (const [b, c] of TP) assert.deepEqual(terrainPixel(b), c, "terrain byte " + b);
// a skin's secondary colour comes from the fill (CosmeticsRules.secondary(skin, saturated fill))
const f = surfacePalette([200, 60, 60], null)[0], s = surfacePalette([200, 60, 60], { tone: 0.5 });
assert.deepEqual(s[6].map((v) => +v.toFixed(4)), f.map((v) => +(v + (1 - v) * 0.5).toFixed(4)));
// the land-code fallback: water alpha 0, a coast of sand and shallow water, deeper water further out
const W = 6, H = 1, t = terrainRGBA(W, H, new Uint8Array([1, 1, 0, 0, 0, 0]), null), px = (i) => [...t.slice(i * 4, i * 4 + 4)];
assert.deepEqual(px(1), [0xe0, 0xd7, 0xbc, 255]); /* shore land: PAL_SAND */ assert.deepEqual(px(2), [...terrainPixel(64), 0]); assert.deepEqual(px(3), [...terrainPixel(2), 0]); assert.deepEqual(px(4), [...terrainPixel(3), 0]); /* water_color(coast_dist): the shore water is 1 */
console.log("SURFACE_TEST PASS");
