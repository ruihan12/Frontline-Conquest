// The title screen's live demo (client _attract_tick): an AI-only match from the offline worker, drawn as nation colours on a canvas over the backdrop picture.
// No viewer, HUD or sound: only HELLO's colours and the tile packets are read. It restarts after a winner or 300 s of play, and stops for good when a real match starts.
import { connectLocal } from "./local_net.js";
import { S, tilesPacket } from "../rep.js";
import { inflateRaw } from "../net.js";
import { hexRgb } from "../maps.js";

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
  // a structure is a plate in its nation's colour (a city larger, a port with a ring, a silo / SAM / defense post small); under construction (bt > 0) it is faint
  const SIZE = { 0: 9, 1: 8, 2: 8, 3: 7, 4: 7, 5: 8, 14: 8, 15: 7, 17: 7, 10: 7 };
  const drawStructs = (list) => {
    sctx.clearRect(0, 0, W, H);
    for (const st of list) {
      const c = colorOf(st.o), r = (SIZE[st.k] || 7) * (1 + 0.12 * Math.min(4, (st.level || 1) - 1)), x = (st.tile % W) + 0.5, y = ((st.tile / W) | 0) + 0.5;
      sctx.globalAlpha = (st.bt || 0) > 0 ? 0.45 : 1; sctx.fillStyle = `rgb(${c[0] * 0.45 | 0},${c[1] * 0.45 | 0},${c[2] * 0.45 | 0})`; sctx.fillRect(x - r / 2 - 1, y - r / 2 - 1, r + 2, r + 2);
      sctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; sctx.fillRect(x - r / 2, y - r / 2, r, r);
      sctx.fillStyle = "rgba(255,255,255,0.92)"; if (st.k === 0) sctx.fillRect(x - 1.5, y - 2.5, 3, 5); else if (st.k === 1) { sctx.fillRect(x - 2.5, y - 0.5, 5, 1.5); sctx.fillRect(x - 0.5, y - 2.5, 1.5, 4); } else sctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    sctx.globalAlpha = 1;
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
