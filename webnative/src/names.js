// Port of client/map/name_layer.gd (upstream NameLayer.luau): owner names and troop counts on the map.
//   placement: a coarse grid over the bounding box of the owner's main cluster (the 4-connected fill from its label
//   tile; grid factor 1..32 by the box's size) where a cell is usable if it is the owner's tile, a shoreline tile,
//   ocean with magnitude < 10 or fallout; the largest inscribed rectangle of that grid; the name at its centre, raised
//   by fontSize / 3, fontSize = min(rect width / name length * 2, rect height / 3). A new pass every 0.1 s in a match
//   (owner custom; each pass's fills spread over frames, 3 ms a frame), at once for new owners; spawn-phase names use
//   an 8-tile box on the land's centre.
//   sizing: baseSize = max(1, floor(size)), nameSize = max(4, floor(baseSize * 0.4)), nameScale = min(baseSize * 0.25, 3);
//   the name line is nameSize * nameScale tiles tall, the troop line 0.6 of it; a name shows when that is over the cull
//   size, when hovered, or when it fits inside its own territory on screen. Positions glide (LERP_SPEED 18).
//   style: fill black for people, 0.3 grey nations, 0.4 grey tribes; outline in the owner's colour; the flag left of
//   the name; a crown over the owner with the most land.
import { rasterPx } from "./raster.js";

const NAME_SCALE_FACTOR = 0.4, NAME_SCALE_CAP = 3, TROOP_SIZE_MULT = 0.6, LERP_SPEED = 18, CULL_VW = 0.004, CULL_MIN_PX = 6, CULL_HYSTERESIS_PX = 0.5;
const MIN_LABEL_PX = 7, SHADE_NATION = 0.3, SHADE_BOT = 0.4, OUTLINE_K = 0.085, SPAWN_DIAMETER = 8, BUDGET_MS = 3, FILL_CHECK = 2048;
const OWN_MAX_VH = 0.04, OWN_MAX_MIN_PX = 18, CROWN_MIN_PX = 16, STATUS_CELL = 256, STATUS_PAD = 16, KIND_NATION = 0, KIND_TRIBE = 1;

/** largest rectangle under a histogram: [x, width, height] */
export function largestInHistogram(h, n) {
  const stack = []; let best = 0, bx = 0, bw = 0, bh = 0;
  for (let i = 0; i <= n; i++) {
    const cur = i === n ? 0 : h[i];
    while (stack.length && cur < h[stack[stack.length - 1]]) {
      const height = h[stack.pop()], width = stack.length ? i - stack[stack.length - 1] - 1 : i;
      if (height * width > best) { best = height * width; bx = stack.length ? stack[stack.length - 1] + 1 : 0; bw = width; bh = height; }
    }
    stack.push(i);
  }
  return [bx, bw, bh];
}
export const fontSize = (w, h, text) => Math.min((w / Math.max(text.length, 1)) * 2, h / 3);

/** g (read each frame): {W, H, owner, fall, tileBytes (upstream tile bytes or null), nations: [{id, name, alive, land, sx, sy, bb:[x0,y0,x1,y1], kind, troops, flag, color:[r,g,b]}] by id, spawnPhase, hover}
 *  hooks: flagImg(code), statusImg, troopText(v) */
export function createNames(hooks) {
  let placeMs = 100; // REPLACE_PLAY_S (owner custom 0.1 s); the auto quality level stretches it (set_lod)
  let plates = new Map(), targets = new Map(), queue = [], job = null, lastPlaceAt = -1e9, lastPhase = null, crown = 0, crownAt = 0;
  let visit = null, visitGen = 0, stack = null; const labelTiles = new Map();
  const live = (n) => n && n.alive && n.land > 0;
  function labelTile(g, n) {
    const { W, H, owner } = g; if (n.land <= 0) return -1;
    const gx = Math.min(W - 1, Math.max(0, Math.floor(n.sx / n.land + 0.5))), gy = Math.min(H - 1, Math.max(0, Math.floor(n.sy / n.land + 0.5))), guess = gy * W + gx;
    if (owner[guess] === n.id) { labelTiles.set(n.id, guess); return guess; }
    const last = labelTiles.get(n.id) ?? -1; if (last >= 0 && owner[last] === n.id) return last;
    for (let r = 1; r < 48; r++) {
      for (let dx = -r; dx <= r; dx++) for (const yy of [gy - r, gy + r]) { const xx = gx + dx; if (yy < 0 || yy >= H || xx < 0 || xx >= W) continue; if (owner[yy * W + xx] === n.id) { labelTiles.set(n.id, yy * W + xx); return yy * W + xx; } }
      for (let dy = -r + 1; dy < r; dy++) for (const xx of [gx - r, gx + r]) { const yy = gy + dy; if (yy < 0 || yy >= H || xx < 0 || xx >= W) continue; if (owner[yy * W + xx] === n.id) { labelTiles.set(n.id, yy * W + xx); return yy * W + xx; } }
    }
    labelTiles.set(n.id, -1); return -1;
  }
  function jobFor(g, n) {
    const seed = labelTile(g, n); if (seed < 0) return null; const N = g.owner.length, W = g.W;
    if (!visit || visit.length !== N) { visit = new Int32Array(N); visitGen = 0; stack = new Int32Array(N); }
    visitGen++; visit[seed] = visitGen; stack[0] = seed; return { id: n.id, gen: visitGen, n: 1, x0: seed % W, y0: (seed / W) | 0, x1: seed % W, y1: (seed / W) | 0 };
  }
  function fillStep(g, j, maxTiles) {
    const W = g.W, own = g.owner, id = j.id, gen = j.gen, lim = own.length - W; let n = j.n, { x0, y0, x1, y1 } = j, left = maxTiles;
    while (n > 0 && left !== 0) {
      left--; const i = stack[--n], y = (i / W) | 0, x = i - y * W;
      if (x < x0) x0 = x; else if (x > x1) x1 = x; if (y < y0) y0 = y; else if (y > y1) y1 = y;
      if (x > 0 && visit[i - 1] !== gen && own[i - 1] === id) { visit[i - 1] = gen; stack[n++] = i - 1; }
      if (x < W - 1 && visit[i + 1] !== gen && own[i + 1] === id) { visit[i + 1] = gen; stack[n++] = i + 1; }
      if (i >= W && visit[i - W] !== gen && own[i - W] === id) { visit[i - W] = gen; stack[n++] = i - W; }
      if (i < lim && visit[i + W] !== gen && own[i + W] === id) { visit[i + W] = gen; stack[n++] = i + W; }
    }
    Object.assign(j, { n, x0, y0, x1, y1 }); return n === 0;
  }
  function placeFromBox(g, n, x0, y0, x1, y1) {
    const { W, owner, tileBytes: tb, fall } = g, k = g.k || 1, size = Math.min(x1 - x0, y1 - y0) * k, sfOf = size < 25 ? 1 : size < 50 ? 2 : size < 100 ? 4 : size < 250 ? 8 : size < 500 ? 16 : 32, sf = Math.max(1, Math.floor(sfOf / k + 0.5));
    const gx0 = Math.floor(x0 / sf), gy0 = Math.floor(y0 / sf), gw = Math.floor(x1 / sf) - gx0 + 1, gh = Math.floor(y1 / sf) - gy0 + 1, heights = new Int32Array(gw);
    let best = 0, bx = 0, by = 0, bw = 0, bh = 0;
    for (let gy = 0; gy < gh; gy++) {
      const ty = (gy0 + gy) * sf;
      for (let gx = 0; gx < gw; gx++) {
        const t = ty * W + (gx0 + gx) * sf; let ok = owner[t] === n.id;
        if (!ok && tb) { const b = tb[t]; ok = (b & 64) !== 0 || (b < 128 && (b & 32) !== 0 && (b & 31) < 10); }
        if (!ok && fall && fall[t] === 1) ok = true;
        heights[gx] = ok ? heights[gx] + 1 : 0;
      }
      const r = largestInHistogram(heights, gw); if (r[1] * r[2] > best) { best = r[1] * r[2]; bx = r[0]; by = gy - r[2] + 1; bw = r[1]; bh = r[2]; }
    }
    const rw = bw * sf, rh = bh * sf, cx = Math.floor(bx * sf + rw / 2 + gx0 * sf), cy = Math.floor(by * sf + rh / 2 + gy0 * sf), fs = fontSize(rw * k, rh * k, n.name);
    return [cx + 0.5, cy + 0.5 - fs / 3 / k, fs];
  }
  function place(g, n) { if (n.land <= 0) return null; if (job) { queue.push(job.id); job = null; } const j = jobFor(g, n); if (!j) return null; fillStep(g, j, -1); return placeFromBox(g, n, j.x0, j.y0, j.x1, j.y1); }
  function placeSpawn(g, n) { if (n.land <= 0) return null; const d = SPAWN_DIAMETER, k = g.k || 1, fs = fontSize(d, d, n.name), l = Math.max(1, n.land); return [Math.floor(n.sx / l) + 0.5, Math.floor(n.sy / l) + 0.5 - fs / 3 / k, fs]; }
  function placementStep(g, now) {
    const spawn = g.spawnPhase, ns = g.nations;
    if (spawn !== lastPhase) {
      const was = lastPhase; lastPhase = spawn; job = null; queue = []; lastPlaceAt = now;
      if (!spawn && was === false) { for (const n of ns) if (live(n)) queue.push(n.id); return; }
      for (const n of ns) if (live(n)) { const t = spawn ? placeSpawn(g, n) : place(g, n); if (t) targets.set(n.id, t); }
      return;
    }
    if (!queue.length && !job && now - lastPlaceAt >= (spawn ? 1 : placeMs)) { lastPlaceAt = now; for (const n of ns) if (live(n)) queue.push(n.id); }
    const t0 = performance.now();
    for (const n of ns) if (live(n) && !targets.has(n.id)) { const t = spawn ? placeSpawn(g, n) : place(g, n); if (t) targets.set(n.id, t); }
    while (performance.now() - t0 < BUDGET_MS) {
      if (!job) {
        if (!queue.length) break; const id = queue.pop(), n = ns[id]; if (!live(n)) continue;
        if (spawn) { const t = placeSpawn(g, n); if (t) targets.set(id, t); continue; }
        job = jobFor(g, n); if (!job) continue;
      }
      const n = ns[job.id]; if (!live(n)) { job = null; continue; }
      if (fillStep(g, job, FILL_CHECK)) { const t = placeFromBox(g, n, job.x0, job.y0, job.x1, job.y1); if (t) targets.set(job.id, t); job = null; }
    }
  }
  const api = {
    /** auto quality (governor.js namesPlaceMs) */ set_lod(ms) { placeMs = ms; },
    /** the owner's name position in tiles [u, v], or null */
    name_location(id) { const t = targets.get(id); return t ? [t[0], t[1]] : null; },
    local_label_rect() { const p = plates.get(1); return p && p.shown ? p.rect : null; },
    get crown() { return crown; },
    draw(ctx, v, cw, ch, g, now) {
      const ns = g.nations; if (ns.length < 2) return;
      if (now - crownAt > 250) { crownAt = now; let best = 0, bt = 0; for (const n of ns) if (n && n.alive && n.land > bt) { best = n.id; bt = n.land; } crown = best; }
      placementStep(g, now);
      const dpr = v.dpr || 1, cullPx = Math.max(CULL_MIN_PX, CULL_VW * (cw / dpr)), ppt = v.zoom / dpr, seen = new Set(), sec = now / 1000;
      ctx.save(); ctx.textBaseline = "alphabetic"; ctx.textAlign = "left"; ctx.lineJoin = "round";
      for (const [id, t] of targets) {
        const n = ns[id]; if (!live(n)) continue; seen.add(id);
        let p = plates.get(id);
        if (!p) { p = { sx: t[0], sy: t[1], ss: t[2], tx: t[0], ty: t[1], ts: t[2], t0: sec, rect: null, shown: false }; plates.set(id, p); }
        else if (t[0] !== p.tx || t[1] !== p.ty || t[2] !== p.ts) { const a0 = Math.min(1 - Math.exp(-LERP_SPEED * (sec - p.t0)), 1); p.sx += (p.tx - p.sx) * a0; p.sy += (p.ty - p.sy) * a0; p.ss += (p.ts - p.ss) * a0; p.tx = t[0]; p.ty = t[1]; p.ts = t[2]; p.t0 = sec; }
        const a = Math.min(1 - Math.exp(-LERP_SPEED * (sec - p.t0)), 1), wx = p.sx + (p.tx - p.sx) * a, wy = p.sy + (p.ty - p.sy) * a, ws = p.ss + (p.ts - p.ss) * a;
        const base = Math.max(1, Math.floor(ws)), nameSize = Math.max(4, Math.floor(base * NAME_SCALE_FACTOR)), nameScale = Math.min(base * 0.25, NAME_SCALE_CAP);
        let linePx = (nameSize * nameScale / (g.k || 1)) * ppt; if (id === 1) linePx = Math.min(linePx, Math.max(OWN_MAX_MIN_PX, (ch / dpr) * OWN_MAX_VH));
        const hovered = id === g.hover, spx = ((wx - v.cx) * v.zoom + cw / 2) / dpr, spy = ((wy - v.cy) * v.zoom + ch / 2) / dpr, m = linePx * 4;
        const hyst = p.shown ? CULL_HYSTERESIS_PX : 0, cutoff = cullPx - hyst; let fits = false;
        if (!(linePx >= cutoff || hovered) && n.bb) { const eff = Math.max(linePx, MIN_LABEL_PX); fits = (n.bb[2] - n.bb[0] + 1) * ppt * 0.8 >= n.name.length * eff * 0.55 - hyst; if (fits) linePx = eff; }
        const vis = (linePx >= cutoff || hovered || fits) && spx >= -m && spy >= -m && spx <= cw / dpr + m && spy <= ch / dpr + m; p.shown = vis; if (!vis) continue;
        const shade = n.kind === KIND_NATION ? SHADE_NATION : n.kind === KIND_TRIBE ? SHADE_BOT : 0, fill = `rgb(${shade * 255},${shade * 255},${shade * 255})`, col = `rgb(${n.color.join(",")})`;
        // rasterised at a fixed size (UITheme.raster_px of the device size), drawn scaled by sk to the exact size, as name_layer.gd
        const px = Math.floor(linePx * 2 + 0.5) / 2, fs = rasterPx(px * dpr), sk = (px * dpr) / fs, tfsR = Math.max(1, Math.round(fs * TROOP_SIZE_MULT));
        const stroke = Math.max(1, Math.round(Math.max(1, fs * OUTLINE_K) * 2)), tstroke = Math.max(1, Math.round(Math.max(1, fs * OUTLINE_K * TROOP_SIZE_MULT) * 2));
        const top = Math.round(spy - px * 0.5), tt = hooks.troopText(hooks.troopsOf ? hooks.troopsOf(id) : n.troops || 0), u = sk / dpr; // css px per raster px
        if (p.c_text !== n.name || p.c_fs !== fs || p.c_tt !== tt) { p.c_text = n.name; p.c_fs = fs; p.c_tt = tt; ctx.font = `700 ${fs}px Rubik, system-ui, sans-serif`; p.c_nw = ctx.measureText(n.name).width; ctx.font = `700 ${tfsR}px Rubik, system-ui, sans-serif`; p.c_tw = ctx.measureText(tt).width; }
        const nw = p.c_nw * u, asc = fs * 0.93 * u, nh = fs * 1.19 * u, tw = p.c_tw * u;
        const im = n.flag && n.flag.startsWith("flag_") ? hooks.flagImg(n.flag.slice(5)) : null, hasFlag = !!(im && im.complete && im.naturalWidth);
        let fbw = 0, fbh = 0, gap = 0; if (hasFlag) { const tsz = Math.min(px, 100), sc = px / tsz, fhTs = Math.max(4, Math.round(tsz * 0.78)); fbh = fhTs * sc; fbw = Math.round(fhTs * 1.5) * sc; gap = 3 * sc; }
        const lw = fbw + gap + nw, lx = Math.round(spx - lw * 0.5);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (hasFlag) { const fit = Math.min(fbw / Math.max(1, im.naturalWidth), fbh / Math.max(1, im.naturalHeight)), dw = im.naturalWidth * fit, dh = im.naturalHeight * fit; ctx.drawImage(im, lx + (fbw - dw) / 2, top + (nh - dh) / 2, dw, dh); }
        // (Godot's outline_size is the width added outside the glyph: a canvas stroke of twice that, the fill over it)
        ctx.setTransform(sk, 0, 0, sk, 0, 0); const k2 = dpr / sk; // css px -> raster px
        ctx.font = `700 ${fs}px Rubik, system-ui, sans-serif`; ctx.lineWidth = stroke * 2; ctx.strokeStyle = col; ctx.strokeText(n.name, (lx + fbw + gap) * k2, (top + asc) * k2); ctx.fillStyle = fill; ctx.fillText(n.name, (lx + fbw + gap) * k2, (top + asc) * k2);
        const tx = Math.round(spx - tw * 0.5), ty = top + nh + tfsR * 0.93 * u;
        ctx.font = `700 ${tfsR}px Rubik, system-ui, sans-serif`; ctx.lineWidth = tstroke * 2; ctx.strokeText(tt, tx * k2, ty * k2); ctx.fillText(tt, tx * k2, ty * k2);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        p.rect = { x: spx - Math.max(lw, tw) / 2, y: top, w: Math.max(lw, tw), h: nh + tfsR * 1.19 * u };
        if (id === crown && hooks.statusImg && hooks.statusImg.complete && hooks.statusImg.naturalWidth) { const icon = Math.max(linePx * 1.1, CROWN_MIN_PX); ctx.drawImage(hooks.statusImg, STATUS_PAD, STATUS_PAD, STATUS_CELL - 2 * STATUS_PAD, STATUS_CELL - 2 * STATUS_PAD, Math.round(spx) - icon / 2, Math.round(spy - linePx * 1.4), icon, icon); }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      ctx.restore();
      for (const id of [...plates.keys()]) if (!seen.has(id)) { plates.delete(id); targets.delete(id); }
    },
  };
  return api;
}
