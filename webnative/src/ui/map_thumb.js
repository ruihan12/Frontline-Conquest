// Card thumbnails for the title (sim/upstream_maps.gd preview_image + terrain_color): the map's thumb.bin (or its tiles) painted
// in the in-game terrain palette on a small canvas. thumbOf(id) answers "" until the map has loaded, then a data URL; onReady fires per map.
import { inflate } from "../maps.js";
const h = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const WATER = [0x517F9D, 0x4F7D9C, 0x4D7B9B, 0x4C799A, 0x4A7899, 0x487698, 0x477497, 0x457396, 0x437195, 0x426F94, 0x406D93, 0x3E6C92, 0x3D6A91, 0x3B6890].map(h);
const PLAINS = [0xC5D9AE, 0xC2D7AC, 0xBFD6AB, 0xBCD4A9, 0xB9D3A8, 0xB6D2A6, 0xB3D0A5, 0xB0CFA3, 0xADCEA2, 0xADCEA2].map(h);
const HIGH = [0xD6C2AD, 0xD8C5B0, 0xD9C7B3, 0xDACAB6, 0xDCCDB9, 0xDDCFBC, 0xDFD1BF, 0xE0D3C1, 0xE2D5C3, 0xE4D7C5].map(h);
const DEEP = h(0x3A678F), SHORE = h(0x8AB7CE), SAND = h(0xE0D7BC), SNOW = h(0xDEE4E9), BACK = h(0x3C3C3C);
export function terrainColor(tb) {
  const land = tb >= 128, shore = (tb & 64) !== 0, mag = tb & 31;
  if (land && mag === 31) return BACK;
  if (land && shore) return SAND;
  if (land) return mag < 10 ? PLAINS[mag] : mag < 20 ? HIGH[mag - 10] : SNOW;
  if (shore) return SHORE;
  return mag < 1 ? WATER[0] : mag <= WATER.length ? WATER[mag - 1] : DEEP;
}
export function createThumbs(base, onReady, pw = 296, ph = 164) {
  const cache = new Map(); // id -> data URL, "" while loading or if it cannot be had
  async function load(id) {
    try {
      const meta = await (await fetch(`${base}/${id}.json`)).json();
      let tb, mw, mh;
      if (Array.isArray(meta.thumb)) { [mw, mh] = meta.thumb; tb = await inflate(`${base}/${id}.thumb.bin`); } else { mw = meta.width; mh = meta.height; tb = await inflate(`${base}/${id}.tiles.bin`); }
      if (tb.length !== mw * mh) throw new Error("size");
      const c = document.createElement("canvas"); c.width = pw; c.height = ph; const g = c.getContext("2d"), im = g.createImageData(pw, ph);
      for (let y = 0; y < ph; y++) { const sy = Math.min(mh - 1, Math.floor(((y + 0.5) * mh) / ph)); for (let x = 0; x < pw; x++) { const sx = Math.min(mw - 1, Math.floor(((x + 0.5) * mw) / pw)), col = terrainColor(tb[sy * mw + sx]), o = (y * pw + x) * 4; im.data[o] = col[0]; im.data[o + 1] = col[1]; im.data[o + 2] = col[2]; im.data[o + 3] = 255; } }
      g.putImageData(im, 0, 0); cache.set(id, c.toDataURL("image/png"));
    } catch (e) { cache.set(id, ""); }
    onReady && onReady(id);
  }
  return (id) => { if (!id) return ""; if (id === "world") return "img/world.jpg"; if (!cache.has(id)) { cache.set(id, ""); load(id); } return cache.get(id); };
}
