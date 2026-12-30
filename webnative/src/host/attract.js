// The title screen's live demo (client _attract_tick): an AI-only match from the offline worker, drawn as nation colours on a canvas over the backdrop picture.
// No viewer, HUD or sound: only HELLO's colours and the tile packets are read. It restarts after a winner or 300 s of play, and stops for good when a real match starts.
import { connectLocal } from "./local_net.js";
import { S, tilesPacket } from "../rep.js";
import { inflateRaw } from "../net.js";
import { hexRgb } from "../maps.js";
import { S_OF, PLATE, GLYPH, SHAPE_SCALE, ICON_FILL, borderColor } from "../overlay.js";
import { ASSET_ROOT } from "../ui/theme.js";

export function createAttract(parent, maps, W = 2000, H = 1000) {
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H; cv.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 1.5s";
  const sv = document.createElement("canvas"); sv.width = W; sv.height = H; sv.style.cssText = cv.style.cssText; // CUSTOM (owner 2026-12-30): the structures the nations build, a layer above the land colours
  parent.append(cv, sv); const sctx = sv.getContext("2d"); const ctx = cv.getContext("2d"), img = ctx.createImageData(W, H), px = img.data, owner = new Int32Array(W * H);
  let pal = [], net = null, dirty = [], raf = 0, alive = false, gen = 0;
  const colorOf = (id) => pal[id] || [136, 136, 136];
  const paint = (t) => {
    const o = owner[t], k = t * 4;
    if (o <= 0) { px[k + 3] = 0; return; }
    const x = t % W, y = (t / W) | 0; let edge = (x > 0 && owner[t - 1] !== o) || (x < W - 1 && owner[t + 1] !== o) || (y > 0 && owner[t - W] !== o) || (y < H - 1 && owner[t + W] !== o); const c = colorOf(o);
    px[k] = edge ? c[0] * 0.55 : c[0]; px[k + 1] = edge ? c[1] * 0.55 : c[1]; px[k + 2] = edge ? c[2] * 0.55 : c[2]; px[k + 3] = edge ? 235 : 150;
  };
  const flush = () => {
    raf = 0; if (!dirty.length) return; let x0 = W, y0 = H, x1 = 0, y1 = 0;
    const seen = new Set(); for (const t of dirty) { const x = t % W, y = (t / W) | 0; for (const u of [t, t - 1, t + 1, t - W, t + W]) if (u >= 0 && u < W * H && !seen.has(u)) { seen.add(u); paint(u); } if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    dirty = []; ctx.putImageData(img, 0, 0, Math.max(0, x0 - 1), Math.max(0, y0 - 1), Math.min(W, x1 - x0 + 3), Math.min(H, y1 - y0 + 3));
  };
  // the game's own plates and glyphs (overlay.js structure layer): the kind's plate in the nation's colour with its white glyph, grey while under construction
  let plates = null, glyphs = null; const tint = new Map();
  for (const [nm, set] of [["plates", (i) => { plates = i; }], ["glyphs", (i) => { glyphs = i; }]]) { const i = new Image(); i.onload = () => { set(i); if (lastList) drawStructs(lastList); }; i.src = `${ASSET_ROOT}/${nm}.png`; }
  const plateFor = (col, rgb, building) => {
    const key = col + "|" + (building ? "c" : rgb.join(",")); let c = tint.get(key); if (c) return c;
    const fill = building ? [198, 198, 198] : rgb.map((x) => x * 0.65), rim = building ? [127, 127, 127] : borderColor(rgb).map((x) => x * 0.1);
    c = document.createElement("canvas"); c.width = c.height = PLATE; const g = c.getContext("2d");
    for (const [row, t] of [[0, rim], [1, fill]]) { const l = document.createElement("canvas"); l.width = l.height = PLATE; const lg = l.getContext("2d"); lg.drawImage(plates, col * PLATE, row * PLATE, PLATE, PLATE, 0, 0, PLATE, PLATE);
      lg.globalCompositeOperation = "multiply"; lg.fillStyle = `rgb(${t[0] | 0},${t[1] | 0},${t[2] | 0})`; lg.fillRect(0, 0, PLATE, PLATE); lg.globalCompositeOperation = "destination-in"; lg.drawImage(plates, col * PLATE, row * PLATE, PLATE, PLATE, 0, 0, PLATE, PLATE); g.drawImage(l, 0, 0); }
    tint.set(key, c); return c;
  };
  let lastList = null; const BASE = 14; // plate px on the 2000 x 1000 canvas (the game's dots-zoom size, 30 x 0.3, scaled for the full world view)
  const drawStructs = (list) => {
    lastList = list; sctx.clearRect(0, 0, W, H); if (!plates || !glyphs) return;
    for (const st of list) {
      const col = S_OF[st.k]; if (col === undefined) continue;
      const px = Math.round(BASE * SHAPE_SCALE[col]), x = Math.round((st.tile % W) + 0.5), y = Math.round(((st.tile / W) | 0) + 0.5), building = (st.bt || 0) > 0;
      sctx.drawImage(plateFor(col, colorOf(st.o), building), x - px / 2, y - px / 2, px, px);
      const gs = (px * ICON_FILL[col]) / SHAPE_SCALE[col]; sctx.drawImage(glyphs, col * GLYPH, 0, GLYPH, GLYPH, x - gs / 2, y - gs / 2, gs, gs);
    }
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(flush); };
  const onPacket = async (type, pay) => {
    if (type === S.HELLO) { const { decode } = await import("../variant.js"); pal = [[0, 0, 0], ...decode(pay).nations.map((n) => hexRgb(n[1]))]; }
    else if (type === S.LISTS) { const { decode } = await import("../variant.js"); const L = decode(await inflateRaw(pay)); if (L.structs) drawStructs(L.structs); }
    else if (type === S.SNAPSHOT || type === S.DELTA) {
      if (type === S.SNAPSHOT) { owner.fill(0); px.fill(0); }
      const r = tilesPacket(await inflateRaw(pay)); for (let i = 0; i < r.tiles.length; i++) { owner[r.tiles[i]] = r.owners[i]; dirty.push(r.tiles[i]); } if (type === S.SNAPSHOT) { for (let i = 0; i < r.tiles.length; i++) paint(r.tiles[i]); ctx.putImageData(img, 0, 0); cv.style.opacity = "1"; sv.style.opacity = "1"; dirty = []; } else schedule();
    } else if (type === S.END) { if (alive) setTimeout(() => alive && begin(), 4000); }
  };
  function begin() {
    if (net) net.close(); const me = ++gen; owner.fill(0); px.fill(0); dirty = []; sctx.clearRect(0, 0, W, H);
    net = connectLocal({ maps, mapId: "world", mapIndex: 0, attract: true }, (t, p) => (me === gen ? onPacket(t, p) : undefined), (st) => { if (st === "open" && me === gen) net.join("attract", {}); });
  }
  return {
    canvas: cv,
    start() { if (alive) return; alive = true; begin(); },
    stop() { alive = false; gen++; if (net) net.close(); net = null; if (raf) cancelAnimationFrame(raf); cv.remove(); sv.remove(); },
    pause(on) { /* a hidden tab: the worker keeps its own timer, so just stop painting */ if (on && raf) { cancelAnimationFrame(raf); raf = 0; } },
  };
}
