// Map ids as the game numbers them (sim/upstream_maps.gd): ORDER first, then the OpenFront maps from index.json "others".
export const ORDER = ["world", "europe", "northamerica", "southamerica", "asia", "africa", "mediterranean", "middleeast", "oceania", "unitedstates"];
export async function mapIds(base) {
  const idx = await (await fetch(`${base}/index.json`)).json();
  return ORDER.concat((idx.others || []).map(String));
}
export async function inflate(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + " " + r.status);
  return new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
}
export async function loadMap(base, id) {
  const meta = await (await fetch(`${base}/${id}.json`)).json();
  const codes = await inflate(`${base}/${id}.codes.bin`);
  // upstream tile bytes (shore, ocean depth): the name layer lets a coastal name spill over shallow sea; optional
  let tiles = null; try { tiles = await inflate(`${base}/${id}.tiles.bin`); if (tiles.length !== meta.width * meta.height) tiles = null; } catch (e) { tiles = null; }
  return { id, name: meta.name, w: meta.width, h: meta.height, codes, tiles, meta };
}
export function hexRgb(h) { const n = parseInt(h.replace("#", "").slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
