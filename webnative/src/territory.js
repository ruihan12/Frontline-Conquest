// WebGL2 territory renderer. Ownership is a R16UI texture (one texel per tile); one fragment shader colours land by owner from a palette
import { createCamera } from "./camera.js";
// texture, draws borders, and pans/zooms by uniforms. Only the rows the sim changed are re-uploaded.
function mk(gl, type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
const VS = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); uv=p; gl_Position=vec4(p*2.-1.,0,1);}`;
// The territory drawn as client/map/gpu_map.gd (MapSurface's rules, the upstream look): terrain from the map's tile bytes
// (game/map.gd terrain_pixel); owned land the owner's colour (saturation 0.85) at 150/255 over it; border tiles (a
// 4-neighbour with another owner, off the map counts) opaque in the border colour (HSL lightness - 0.125); the hovered
// owner: fill contrast x1.25 (only up to 30,000 tiles), border 25% to white and one tile thicker (Chebyshev 1); a
// border next to an ally 35% toward green; fallout ground opaque green noise; a skin's secondary tiles at 190/255; each
// screen pixel averages the tiles it covers (the box filter of game/state.gd MAP_SHADER); 8-bit texels as the CPU path.
const FS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
uniform usampler2D uOwner; uniform sampler2D uTer; uniform usampler2D uFall; uniform sampler2D uPal; uniform usampler2D uAlly;
uniform usampler2D uSkin; uniform sampler2D uSkinInfo; uniform highp sampler2D uFn;
uniform vec2 uMap; uniform vec2 uCam; uniform float uZoom; uniform vec2 uView; uniform int uHover; uniform bool uHoverFill;
uniform int uPalN; uniform int uAllyN; uniform int uPalH;
in vec2 uv; out vec4 o;
const int OFF_MAP = 65535;
ivec2 MS;
int own_at(ivec2 c) { if (c.x < 0 || c.y < 0 || c.x >= MS.x || c.y >= MS.y) return OFF_MAP; return int(texelFetch(uOwner, c, 0).r); }
vec3 pal(int ow, int k) { return texelFetch(uPal, ivec2(ow & 255, k * uPalH + (ow >> 8)), 0).rgb; }
bool ally(int ow, int n) { return n > 0 && n != ow && n < uAllyN && texelFetch(uAlly, ivec2(n, ow), 0).r > 0u; }
vec3 fallout_col(ivec2 a) { // (0.05, 0.55, 0.07) + fract(sin(x * 12.9898 + y * 78.233) * 43758.5453) * 0.05, sines from double-precision tables
  vec4 tx = texelFetch(uFn, ivec2(a.x % 1024, a.x / 1024), 0), ty = texelFetch(uFn, ivec2(a.y % 1024, a.y / 1024), 0);
  float hs = (tx.x * ty.w + tx.y * ty.z) * 43758.5453; float h = (hs - floor(hs)) * 0.05; return vec3(0.05 + h, 0.55 + h, 0.07 + h);
}
vec3 q8(vec3 c) { return floor(clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 255.0; }
vec3 tile_col(ivec2 c) {
  c = clamp(c, ivec2(0), MS - ivec2(1));
  vec4 te = texelFetch(uTer, c, 0); vec3 tc = te.rgb; bool land = te.a > 0.5;
  int ow = own_at(c);
  if (land && texelFetch(uFall, c, 0).r > 0u) return q8(fallout_col(c));
  if (ow <= 0 || ow >= uPalN || !land) return tc;
  int nw = own_at(c + ivec2(-1, 0)), ne = own_at(c + ivec2(1, 0)), nn = own_at(c + ivec2(0, -1)), ns = own_at(c + ivec2(0, 1));
  bool hl = ow == uHover, border = nw != ow || ne != ow || nn != ow || ns != ow;
  if (!border && hl) border = own_at(c + ivec2(-1, -1)) != ow || own_at(c + ivec2(1, -1)) != ow || own_at(c + ivec2(-1, 1)) != ow || own_at(c + ivec2(1, 1)) != ow;
  if (border) { bool al = ally(ow, nw) || ally(ow, ne) || ally(ow, nn) || ally(ow, ns); return q8(pal(ow, al ? (hl ? 5 : 4) : (hl ? 3 : 2))); }
  bool hf = hl && uHoverFill;
  ivec4 sk = ivec4(round(texelFetch(uSkinInfo, ivec2(ow & 255, ow >> 8), 0) * 255.)); // an equipped skin: (atlas row, mask w, mask h, scale)
  if (sk.y > 0 && texelFetch(uSkin, ivec2((c.x >> sk.w) % sk.y, sk.x + (c.y >> sk.w) % sk.z), 0).r > 0u) return q8(mix(tc, pal(ow, hf ? 7 : 6), 190.0 / 255.0));
  return q8(mix(tc, pal(ow, hf ? 1 : 0), 150.0 / 255.0));
}
void main() {
  MS = ivec2(uMap);
  vec2 p = vec2(uv.x - .5, .5 - uv.y) * uView / uZoom + uCam; // map tiles
  if (p.x < 0. || p.y < 0. || p.x >= uMap.x || p.y >= uMap.y) { o = vec4(0.20, 0.42, 0.62, 1); return; } // (game/map.gd: the clear colour)
  vec2 fw = max(fwidth(p), vec2(1e-4));
  if (fw.x <= 1.0 && fw.y <= 1.0) {
    vec2 lo = p - 0.5 * fw, hi = p + 0.5 * fw; ivec2 c0 = ivec2(floor(lo)), c1 = ivec2(floor(hi));
    float wx = (c1.x == c0.x) ? 1.0 : clamp((float(c0.x + 1) - lo.x) / fw.x, 0.0, 1.0), wy = (c1.y == c0.y) ? 1.0 : clamp((float(c0.y + 1) - lo.y) / fw.y, 0.0, 1.0);
    vec3 a00 = tile_col(c0), a10 = (c1.x != c0.x) ? tile_col(ivec2(c1.x, c0.y)) : a00, a01 = (c1.y != c0.y) ? tile_col(ivec2(c0.x, c1.y)) : a00;
    vec3 a11 = (c1.y != c0.y) ? ((c1.x != c0.x) ? tile_col(c1) : a01) : a10;
    o = vec4(mix(mix(a11, a01, wx), mix(a10, a00, wx), wy), 1.0);
  } else o = vec4(tile_col(ivec2(floor(p))), 1.0);
}`;

// ---- MapSurface colour helpers (client/map/map_surface.gd), colours as [r, g, b] 0..1
export function rgbToHsl([r, g, b]) { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h / 6, s, l]; }
const hue = (p, q, t) => { if (t < 0) t += 1; else if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
export function hslToRgb(h, s, l) { if (s === 0) return [l, l, l]; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)]; }
export const darken = (c, a) => { const [h, s, l] = rgbToHsl(c); return hslToRgb(h, s, Math.max(0, l - a)); };
export const saturate = (c, k) => { const y = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114; return c.map((v) => y + (v - y) * k); };
const contrast = (v, k) => Math.max(0, Math.min(1, (v - 0.5) * k + 0.5));
/** CosmeticsRules.secondary: a skin's second colour from the fill */
export function skinSecondary(sk, c) { if (sk.accent >= 0) return [((sk.accent >> 16) & 255) / 255, ((sk.accent >> 8) & 255) / 255, (sk.accent & 255) / 255]; const t = sk.tone == null ? -0.2 : sk.tone; return t >= 0 ? c.map((v) => v + (1 - v) * t) : c.map((v) => v * (1 + t)); }
/** MapSurface._palette rows: fill, fill_hi, border, border_hi, border_ally, border_ally_hi, fill2, fill2_hi */
export function surfacePalette(rgb255, skin) {
  const c = rgb255.map((v) => v / 255), f = saturate(c, 0.85), hk = 1.25, b = darken(c, 0.125), t = 0.25, ft = 0.35;
  const bh = b.map((v) => v + (1 - v) * t), al = (x) => [x[0] * (1 - ft), x[1] + (1 - x[1]) * ft, x[2] * (1 - ft)], hi = (x) => x.map((v) => contrast(v, hk));
  const f2 = skin ? skinSecondary(skin, f) : f;
  return [f, hi(f), b, bh, al(b), al(bh), f2, hi(f2)];
}
/** game/map.gd terrain_pixel: a tile byte (bit 7 land, bit 6 shore, low 5 bits magnitude) -> [r, g, b] 0..255 */
// terrain palette of the live RoWorld (sim/upstream_maps.gd terrain_color, CUSTOM owner 2026-12-11): water fades over 14
// steps from the shore to deep ocean, plains lighten toward the coast, highland ramps toward its top, snow is one colour
const PAL_DEEP = [0x3a, 0x67, 0x8f], PAL_SHORE_WATER = [0x8a, 0xb7, 0xce], PAL_SAND = [0xe0, 0xd7, 0xbc], PAL_SNOW = [0xde, 0xe4, 0xe9], PAL_BACKGROUND = [0x3c, 0x3c, 0x3c];
const PAL_WATER = [[0x51, 0x7f, 0x9d], [0x4f, 0x7d, 0x9c], [0x4d, 0x7b, 0x9b], [0x4c, 0x79, 0x9a], [0x4a, 0x78, 0x99], [0x48, 0x76, 0x98], [0x47, 0x74, 0x97], [0x45, 0x73, 0x96],
  [0x43, 0x71, 0x95], [0x42, 0x6f, 0x94], [0x40, 0x6d, 0x93], [0x3e, 0x6c, 0x92], [0x3d, 0x6a, 0x91], [0x3b, 0x68, 0x90]];
const PAL_PLAINS = [[0xc5, 0xd9, 0xae], [0xc2, 0xd7, 0xac], [0xbf, 0xd6, 0xab], [0xbc, 0xd4, 0xa9], [0xb9, 0xd3, 0xa8], [0xb6, 0xd2, 0xa6], [0xb3, 0xd0, 0xa5], [0xb0, 0xcf, 0xa3], [0xad, 0xce, 0xa2], [0xad, 0xce, 0xa2]];
const PAL_HIGHLAND = [[0xd6, 0xc2, 0xad], [0xd8, 0xc5, 0xb0], [0xd9, 0xc7, 0xb3], [0xda, 0xca, 0xb6], [0xdc, 0xcd, 0xb9], [0xdd, 0xcf, 0xbc], [0xdf, 0xd1, 0xbf], [0xe0, 0xd3, 0xc1], [0xe2, 0xd5, 0xc3], [0xe4, 0xd7, 0xc5]];
/** game/map.gd terrain_pixel = UpstreamMaps.terrain_color: the colour of a terrain byte (bit7 land, bit6 shore, bits0-4 magnitude) */
export function terrainPixel(tb) {
  const land = tb >= 128, shore = (tb & 64) !== 0, mag = tb & 31;
  if (land && mag === 31) return PAL_BACKGROUND.slice();
  if (land && shore) return PAL_SAND.slice();
  if (land) return (mag < 10 ? PAL_PLAINS[mag] : mag < 20 ? PAL_HIGHLAND[mag - 10] : PAL_SNOW).slice();
  if (shore) return PAL_SHORE_WATER.slice();
  return (mag < 1 ? PAL_WATER[0] : mag <= PAL_WATER.length ? PAL_WATER[mag - 1] : PAL_DEEP).slice();
}
/** the terrain texture (RGBA8, alpha = land): from tile bytes, else from the land codes (0 water, 1 plains, 2 highland,
 *  3 mountain, 4 snow) with shores and the ocean's depth by distance from the coast, as game/map.gd _rw_terrain */
export function terrainRGBA(W, H, codes, tiles) {
  const out = new Uint8Array(W * H * 4);
  if (tiles && tiles.length === W * H) { const lut = []; for (let b = 0; b < 256; b++) lut.push(terrainPixel(b));
    for (let i = 0; i < W * H; i++) { const c = lut[tiles[i]]; out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = tiles[i] >= 128 ? 255 : 0; } return out; }
  const water = (i) => codes[i] === 0, dist = new Uint8Array(W * H).fill(99), q = [];
  const shoreOf = (i) => { const x = i % W, w = water(i); return (x > 0 && water(i - 1) !== w) || (x < W - 1 && water(i + 1) !== w) || (i >= W && water(i - W) !== w) || (i + W < W * H && water(i + W) !== w); };
  for (let i = 0; i < W * H; i++) if (water(i) && shoreOf(i)) { dist[i] = 1; q.push(i); }
  for (let h = 0; h < q.length; h++) { const i = q[h], d = dist[i]; if (d >= 15) continue; const x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && water(j) && dist[j] > d + 1) { dist[j] = d + 1; q.push(j); } }
  for (let i = 0; i < W * H; i++) { let c; const cd = codes[i], sh = shoreOf(i);
    // (game/map.gd _rw_terrain on the v1.2.2.2 palette; no elevation here, so highland and plains take a mid step of their ramp)
    if (cd === 0) c = sh ? PAL_SHORE_WATER : terrainPixel(Math.min(31, dist[i]));
    else if (cd === 4 || (cd >= 3 && !sh)) c = PAL_SNOW; else if (sh) c = PAL_SAND;
    else if (cd === 2) c = PAL_HIGHLAND[3]; else c = PAL_PLAINS[3];
    out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = cd === 0 ? 0 : 255; }
  return out;
}

export function createTerritory(canvas, W, H, codes, tiles = null) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is not available");
  const prog = gl.createProgram(); gl.attachShader(prog, mk(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(prog, mk(gl, gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog); gl.bindVertexArray(gl.createVertexArray());
  const U = (n) => gl.getUniformLocation(prog, n);
  const tex = (unit, ifmt, fmt, type, w, h, data) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    return t;
  };
  tex(2, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, W, H, terrainRGBA(W, H, codes, tiles)); gl.uniform1i(U("uTer"), 2);
  const ownerTex = tex(0, gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, W, H, new Uint16Array(W * H)); gl.uniform1i(U("uOwner"), 0);
  const PAL_H = 32; // palette: 256 wide, 8 rows of PAL_H (owner = x + 256 * y), up to 8191 owners (1023 until v1.2.4.18: the 4K+ world maps spawn 900-1300 nations, the ones past 1023 drew no fill)
  const palTex = tex(1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 256, 8 * PAL_H, new Uint8Array(256 * 8 * PAL_H * 4)); gl.uniform1i(U("uPal"), 1); gl.uniform1i(U("uPalH"), PAL_H);
  gl.uniform2f(U("uMap"), W, H);
  const skinInfoTex = tex(4, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 256, 4, new Uint8Array(256 * 4 * 4)); gl.uniform1i(U("uSkinInfo"), 4);
  let allyTex = tex(5, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, 1, 1, new Uint8Array(1)); gl.uniform1i(U("uAlly"), 5); gl.uniform1i(U("uAllyN"), 1);
  { const n = Math.max(W, H) + 2, fh = Math.ceil(n / 1024), fn = new Float32Array(1024 * fh * 4); // the fallout noise's sine tables (gpu_map.gd _make_noise_tables)
    for (let k = 0; k < n; k++) { const ax = k * 12.9898, ay = k * 78.233; fn.set([Math.sin(ax), Math.cos(ax), Math.sin(ay), Math.cos(ay)], k * 4); }
    tex(7, gl.RGBA32F, gl.RGBA, gl.FLOAT, 1024, fh, fn); gl.uniform1i(U("uFn"), 7); }
  gl.uniform1i(U("uHover"), 0); gl.uniform1i(U("uHoverFill"), 0);
  const fall = new Uint8Array(W * H), fallRows = new Set();
  const fallTex = tex(6, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, W, H, fall); gl.uniform1i(U("uFall"), 6);
  let skinAtlas = null; // {rows: {id: y0}}, built once from every skin (16 px wide, masks stacked)
  const buildAtlas = (skins) => { let h = 0; const rows = {}; for (const s of skins) { rows[s.id] = h; h += s.mask.length; } const a = new Uint8Array(16 * Math.max(1, h));
    for (const s of skins) s.mask.forEach((r, y) => { for (let x = 0; x < r.length && x < 16; x++) a[(rows[s.id] + y) * 16 + x] = r[x] === "#" ? 1 : 0; });
    tex(3, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, 16, Math.max(1, h), a); gl.uniform1i(U("uSkin"), 3); skinAtlas = { rows }; };
  buildAtlas([]);
  const owner = new Uint16Array(W * H), mine = new Set();
  let palColors = [], palSkins = [], hover = 0, hoverFill = false;
  const buildPalette = () => { // MapSurface._palette for every owner, 8 rows
    const pal = new Uint8Array(256 * 8 * PAL_H * 4);
    for (let i = 1; i < palColors.length && i < 256 * PAL_H; i++) { if (!palColors[i]) continue; const rows = surfacePalette(palColors[i], palSkins[i]);
      for (let k = 0; k < 8; k++) { const o = (((k * PAL_H) + (i >> 8)) * 256 + (i & 255)) * 4, c = rows[k]; pal[o] = Math.round(c[0] * 255); pal[o + 1] = Math.round(c[1] * 255); pal[o + 2] = Math.round(c[2] * 255); pal[o + 3] = 255; } }
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, palTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 8 * PAL_H, gl.RGBA, gl.UNSIGNED_BYTE, pal); gl.uniform1i(U("uPalN"), Math.min(palColors.length, 256 * PAL_H));
  };
  const dirtyRows = new Set();
  const view = { zoom: 1, cx: W / 2, cy: H / 2, dpr: 1 };

  const api = {
    gl, owner, fall, view,
    /** colors: array of [r,g,b] 0..255 indexed by nation id (index 0 unused); up to 8191 nations */
    setPalette(colors) { palColors = colors; buildPalette(); },
    /** skins: array by nation id of a skin item ({id, mask, scale, tone, accent}) or null; colors as for setPalette. all: every skin item (the atlas) */
    setSkins(skins, colors, all) {
      if (all && (!skinAtlas || !Object.keys(skinAtlas.rows).length)) buildAtlas(all);
      const info = new Uint8Array(256 * 4 * 4); palSkins = [];
      for (let i = 1; i < skins.length && i < 1024; i++) { const s = skins[i]; if (!s || skinAtlas.rows[s.id] == null) continue; palSkins[i] = s;
        info.set([skinAtlas.rows[s.id], Math.max(...s.mask.map((r) => r.length)), s.mask.length, s.scale | 0], i * 4); }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, skinInfoTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 4, gl.RGBA, gl.UNSIGNED_BYTE, info);
      if (colors) palColors = colors; buildPalette();
    },
    /** MapSurface.set_hover: the highlighted owner (0 none); its fill only up to 30,000 tiles (HOVER_FILL_MAX) */
    setHover(id, fill) { hover = id | 0; hoverFill = !!fill; },
    get hover() { return hover; },
    /** gpu_map.gd _build_allies: n owners, pairs [a, b] friendly to each other (alliances and teammates) */
    setAllies(n, pairs) { n = Math.max(1, Math.min(4096, n)); const m = new Uint8Array(n * n); for (const [a, b] of pairs) if (a > 0 && b > 0 && a < n && b < n) { m[a * n + b] = 1; m[b * n + a] = 1; }
      gl.deleteTexture(allyTex); allyTex = tex(5, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, n, n, m); gl.useProgram(prog); gl.uniform1i(U("uAllyN"), n); },
    /** apply changed tiles (ids + final owners); the upload happens in draw() so several packets in a frame cost one pass */
    /** `track(tile, oldOwner, newOwner)`: the viewer keeps per-nation land counts from the changes instead of recounting the whole map */
    track: null,
    apply(tiles, owners) { for (let i = 0; i < tiles.length; i++) { const t = tiles[i]; if (api.track && owner[t] !== owners[i]) api.track(t, owner[t], owners[i]); if (owners[i] === 1) mine.add(t); else if (owner[t] === 1) mine.delete(t); owner[t] = owners[i]; dirtyRows.add((t / W) | 0); if (owners[i] > 0 && fall[t]) { fall[t] = 0; fallRows.add((t / W) | 0); } } }, // (game/map.gd _set_owner: taking a tile ends its fallout, here as on the host)
    /** the local player's tiles (owner 1 in the viewer's id space), kept by apply (the front layer reads its border) */
    mine,
    /** S_FALLOUT: tiles and 1 (fallout now) / 0 (ended) */
    setFallout(tiles, vals) { for (let i = 0; i < tiles.length; i++) { fall[tiles[i]] = vals[i] ? 1 : 0; fallRows.add((tiles[i] / W) | 0); } },
    clearFallout() { fall.fill(0); for (let y = 0; y < H; y++) fallRows.add(y); },
    clearOwners() { if (api.onClear) api.onClear(); owner.fill(0); mine.clear(); for (let y = 0; y < H; y++) dirtyRows.add(y); },
    resize() {
      const r = Math.min(devicePixelRatio || 1, +(localStorage.getItem("fcres") || 1.5), api.dprCap || 99); view.dpr = r; // (dprCap: auto quality floor)
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * r)); canvas.height = Math.max(1, Math.floor(canvas.clientHeight * r));
      gl.viewport(0, 0, canvas.width, canvas.height);
      api.camera.viewport(canvas.clientWidth || canvas.width / r, canvas.clientHeight || canvas.height / r); api.camera.refit();
    },
    /** the map camera (src/camera.js, map_camera.gd) */
    camera: null,
    fit() { api.resize(); api.camera.fit(); },
    zoomBy(k, at) { api.camera.zoomBy(k, at); },
    pan(dxPx, dyPx) { api.camera.dragBy(dxPx, dyPx); },
    /** screen (css px) -> map tile */
    tileAt(sx, sy) { const x = (sx * view.dpr - canvas.width / 2) / view.zoom + view.cx, y = (sy * view.dpr - canvas.height / 2) / view.zoom + view.cy; return [Math.floor(x), Math.floor(y)]; },
    draw() {
      { const t = performance.now(), dt = Math.min(0.25, Math.max(0, (t - (api._camAt || t)) / 1000)); api._camAt = t; api.camera.tick(dt); } // camera easing and coasting (map_camera.gd tick)
      let uploadMs = 0;
      if (dirtyRows.size) {
        const u0 = performance.now();
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ownerTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        for (const y of dirtyRows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, W, 1, gl.RED_INTEGER, gl.UNSIGNED_SHORT, owner, y * W);
        dirtyRows.clear(); uploadMs = performance.now() - u0;
      }
      if (fallRows.size) { gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, fallTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        for (const y of fallRows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, W, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, fall, y * W); fallRows.clear(); }
      gl.uniform2f(U("uCam"), view.cx, view.cy); gl.uniform1f(U("uZoom"), view.zoom); gl.uniform2f(U("uView"), canvas.width, canvas.height); gl.uniform1i(U("uHover"), hover); gl.uniform1i(U("uHoverFill"), hoverFill ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return uploadMs;
    },
  };
  api.camera = createCamera(api, W, H);
  return api;
}

/** pointer pan/zoom wired to a territory renderer, as client/map/map_input.gd: a press only drags once it has moved past
 *  the slop (6 px mouse, 16 px touch), then the map jumps to the pointer and follows it; a press while the map still
 *  coasts stops it and never taps (it may still be held); a touch held 500 ms without dragging is a long press (radial);
 *  right-click is the context press; the wheel zooms 1.16x a notch toward the pointer; two fingers pinch about their
 *  starting midpoint. */
/** opts: onHover(x, y, e) (mouse over the map), onHoldProgress(clientX, clientY, k 0..1 or -1) (touch hold ring), onMove() (pan / zoom) */
export function attachControls(canvas, t, onTap, onHold, opts = {}) {
  const TAP_SLOP_MOUSE = 6, TAP_SLOP_TOUCH = 16, LONG_PRESS_MS = 500, STOP_PX_PER_S = 30;
  const ptrs = new Map(); let pinch = 0, down = null, holdT = 0, pinchAt = null;
  const rel = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const holdLoop = () => { if (!down || down.held || down.dragging || down.consumed || ptrs.size !== 1 || down.mouse) { opts.onHoldProgress && opts.onHoldProgress(0, 0, -1); return; } opts.onHoldProgress && opts.onHoldProgress(down.x, down.y, Math.min(1, (performance.now() - down.t) / LONG_PRESS_MS)); requestAnimationFrame(holdLoop); };
  const hold = (e) => { onHold && onHold(...t.tileAt(...rel(e)), e.clientX, e.clientY); };
  canvas.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!ptrs.size || (down && down.mouse)) hold(e); });
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); wheelZoom(e); }, { passive: false });
  // a wheel notch zooms 1.16x toward the pointer (several notches at once: that many steps); a trackpad's pinch (ctrl +
  // wheel) and small scroll deltas zoom smoothly; shift + wheel is not map input
  const wheelZoom = (e) => { if (e.shiftKey) return; const at = t.camera.hit(...rel(e));
    let k; if (e.ctrlKey) k = Math.exp(-e.deltaY * 0.01); else { const n = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaMode === 2 ? e.deltaY * 3 : e.deltaY / 100; k = Math.abs(e.deltaY) >= 50 || e.deltaMode ? Math.pow(1.16, -Math.sign(n) * Math.max(Math.abs(n), 1)) : Math.pow(1.16, -n); }
    t.camera.zoomBy(k, at); opts.onMove && opts.onMove(); };
  const press = (e, mouse) => { // _pointer_down
    const moving = t.camera.moving(STOP_PX_PER_S); t.camera.halt();
    down = { x: e.clientX, y: e.clientY, t: performance.now(), dragging: false, consumed: false, held: false, stop: moving, mouse, slop: mouse ? TAP_SLOP_MOUSE : TAP_SLOP_TOUCH };
    clearTimeout(holdT);
    if (!mouse) { const ev = { clientX: e.clientX, clientY: e.clientY }; holdT = setTimeout(() => { if (down && ptrs.size === 1 && !down.dragging && !down.consumed) { down.held = true; down.consumed = true; hold(ev); } }, LONG_PRESS_MS); requestAnimationFrame(holdLoop); }
  };
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button === 2) return; // (the context menu event handles it)
    canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0;
    if (ptrs.size === 1) press(e, e.pointerType === "mouse");
    else if (ptrs.size === 2) { // _pinch_begin: the press is used up
      clearTimeout(holdT); if (down) { down.consumed = true; if (down.dragging) t.camera.endDrag(); } t.camera.halt();
      const r = canvas.getBoundingClientRect(), [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); pinchAt = t.camera.hit((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
    }
  });
  const up = (e) => {
    if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); clearTimeout(holdT);
    if (ptrs.size === 1) { const [id, p] = [...ptrs.entries()][0]; press({ clientX: p[0], clientY: p[1] }, false); down.consumed = true; return; } // (the finger left on the glass: a new press that never taps)
    if (ptrs.size > 0 || !down) return;
    const d = down; down = null; pinch = 0;
    if (d.dragging) { t.camera.endDrag(); return; }
    if (d.consumed || d.stop || d.held || e.type === "pointercancel") return;
    if (onTap) onTap(...t.tileAt(...rel(e)), e); // _pointer_up: a tap
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointermove", (e) => {
    const p = ptrs.get(e.pointerId); if (!p) { if (opts.onHover) opts.onHover(...t.tileAt(...rel(e)), e); return; }
    if (ptrs.size === 2) {
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch > 1 && d > 1) { t.camera.zoomBy(d / pinch, pinchAt); opts.onMove && opts.onMove(); } pinch = d; return;
    }
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size !== 1 || !down) return;
    if (!down.dragging) { // _pointer_move: still inside the slop, the map stays put
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= down.slop) return;
      down.dragging = true; clearTimeout(holdT); t.camera.beginDrag(); if (opts.onHover) opts.onHover(-1, -1, e);
      t.camera.dragBy(e.clientX - down.x, e.clientY - down.y);
    } else t.camera.dragBy(e.clientX - p[0], e.clientY - p[1]);
    opts.onMove && opts.onMove();
  });
}
