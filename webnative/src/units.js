// Moving things, drawn on the overlay: transports, trade ships, warships (units_one.png cells, tinted by owner), nukes with their trails and
// target rings, munitions (shells, slugs), SAM missiles. Positions follow client/map/unit_layer.gd + game/economy.gd _boat_pos + Rules.nuke_arc_at.
const CELL = 13, TS = 2; // atlas cell px; map px per tile (route points are in map px)
const COL = { TRANSPORT: 0, TRADE: 1, WARSHIP: 2, ATOM: 3, HYDROGEN: 4, MIRV: 5, SAM: 6, SHELL: 7, WARHEAD: 8, TRAIN: 9, CARRIAGE: 10, EMP: 12 };
const N = { ATOM: 0, HYDROGEN: 1, MIRV: 2, WARHEAD: 3, MEGA: 4, MRV: 5, SHELL: 6, AIRSTRIKE: 7, SLUG: 8, EMP: 9 };
const FLAT = [false, false, false, false, false, false, true, true, true, false]; // Rules.NUKE_FLAT: shell, air strike and slug fly straight
/** Rules.nuke_arc / munition_arc when a record carries no arc (k_lin taken as 1): a cubic Bezier of 96 samples bowed upward */
function makeArc(H, from, to, nk) {
  const [sx, sy] = from, [dx, dy] = to;
  if (FLAT[nk]) { const len = Math.hypot(dx - sx, dy - sy); return { pts: new Float32Array([sx, sy, dx, dy]), lens: new Float32Array([0, len]), length: len }; }
  const ddx = dx - sx, ddy = dy - sy, hmax = Math.max(Math.hypot(ddx, ddy) / 3, 50);
  const cl = (v) => Math.min(H - 1, Math.max(0, v)), p1 = [sx + ddx / 4, cl(sy + ddy / 4 - hmax)], p2 = [sx + ddx * 3 / 4, cl(sy + ddy * 3 / 4 - hmax)];
  const n = 96, pts = new Float32Array((n + 1) * 2), lens = new Float32Array(n + 1); let total = 0, px = sx, py = sy;
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    const x = sx * a + p1[0] * b + p2[0] * c + dx * d, y = sy * a + p1[1] * b + p2[1] * c + dy * d; if (i) total += Math.hypot(x - px, y - py); pts[2 * i] = x; pts[2 * i + 1] = y; lens[i] = total; px = x; py = y; }
  return { pts, lens, length: total };
}
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(src)); i.src = src; });

export async function createUnits(assetBase) {
  const atlas = await loadImg(`${assetBase}/units_one.png`);
  const tint = new Map();
  function sprite(col, rgb) {
    const key = col + "|" + rgb.join(","); let c = tint.get(key); if (c) return c;
    c = document.createElement("canvas"); c.width = c.height = CELL; const g = c.getContext("2d");
    g.drawImage(atlas, col * CELL, 0, CELL, CELL, 0, 0, CELL, CELL);
    g.globalCompositeOperation = "multiply"; g.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`; g.fillRect(0, 0, CELL, CELL);
    g.globalCompositeOperation = "destination-in"; g.drawImage(atlas, col * CELL, 0, CELL, CELL, 0, 0, CELL, CELL);
    tint.set(key, c); return c;
  }
  const speeds = new Map();
  const beams = []; // railgun flashes {a, b, t0} (main.beams)
  const recvAt = {};
  const missileT = (m, now) => (m._tp === undefined ? m.t : m._tp + (m.t - m._tp) * Math.min(1, Math.max(0, (now - m._tr) / m._td)));
  const samplePos = (w, now) => { if (!w._prev) return w.pos; const f = Math.min(1, Math.max(0, (now - w._recv) / w._dur)); return [w._prev[0] + (w.pos[0] - w._prev[0]) * f, w._prev[1] + (w.pos[1] - w._prev[1]) * f]; };
  const disps = new Map(), routes = new Map(); // "boats|uid" -> { pts, cum }: a route travels once per ship, later packets are "lite"
  const api = {
    lists: { boats: [], traders: [], warships: [], missiles: [], planes: [], munitions: [], wshells: [], samshots: [], trainpos: [] },
    fx: [], // explosions: {x,y,r (tiles),t0,ms,col}
    boom(x, y, r, nk, now) { api.fx.push({ x, y, r: Math.max(2.5, r), t0: now, ms: nk === N.EMP ? 1400 : 1500, emp: nk === N.EMP, big: nk !== N.WARHEAD }); if (api.fx.length > 60) api.fx.shift(); },
    /** the owner-tinted atlas cell (col, [r, g, b]) as a canvas; spritePx(view): unit_layer.gd sprite_px in device px */
    sprite: (col, rgb) => sprite(col, rgb),
    spritePx: (view) => Math.max(5, Math.round((13 / Math.max(0.01, api.k || 1)) * view.zoom)),
    H: 0, tick: 0, tickAt: 0, tickMs: 100,
    /** game/strikes.gd _draw_meta_fx: bombers (the flight path in the owner's colour, twin contrails, the swept-wing
     *  silhouette lightened 25% with a dark rim, an 8-tile ring at the target) and railgun beams (cyan glow + white core, 0.6 s) */
    drawMeta(ctx, view, cw, ch, colors, now) {
      const sx = (tx) => (tx - view.cx) * view.zoom + cw / 2, sy = (ty) => (ty - view.cy) * view.zoom + ch / 2, u = view.dpr, colOf = (o) => colors[o] || [200, 200, 200];
      for (let i = beams.length - 1; i >= 0; i--) if (now - beams[i].t0 > 600) beams.splice(i, 1);
      ctx.lineCap = "butt";
      for (const bm of beams) { const a = Math.max(0, Math.min(1, 1 - (now - bm.t0) / 600)), x0 = sx(bm.a[0]), y0 = sy(bm.a[1]), x1 = sx(bm.b[0]), y1 = sy(bm.b[1]);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.strokeStyle = `rgba(153,230,255,${a})`; ctx.lineWidth = (4 * a + 1) * u; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.strokeStyle = `rgba(255,255,255,${a})`; ctx.lineWidth = 1.5 * u; ctx.stroke(); }
      for (const pl of api.lists.planes) {
        if (!pl.from || !pl.to || !pl.dur) continue; const f = Math.min(1, Math.max(0, (pl.t + (now - api.tickAt) / 1000) / pl.dur));
        const px = sx(pl.from[0] + (pl.to[0] - pl.from[0]) * f), py = sy(pl.from[1] + (pl.to[1] - pl.from[1]) * f), c = colOf(pl.o);
        let dx = pl.to[0] - pl.from[0], dy = pl.to[1] - pl.from[1]; const l = Math.hypot(dx, dy); if (l > 0) { dx /= l; dy /= l; } else { dx = 1; dy = 0; } const nx = -dy, ny = dx;
        const line = (ax, ay, bx, by, style, w) => { ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.strokeStyle = style; ctx.lineWidth = w * u; ctx.stroke(); };
        line(sx(pl.from[0]), sy(pl.from[1]), px, py, `rgba(${c[0]},${c[1]},${c[2]},0.65)`, 2.4);
        for (const sgn of [1, -1]) line(px + (-dx * 22 + nx * 3.5 * sgn) * u, py + (-dy * 22 + ny * 3.5 * sgn) * u, px + (-dx * 5 + nx * 3.5 * sgn) * u, py + (-dy * 5 + ny * 3.5 * sgn) * u, "rgba(255,255,255,0.65)", 1.8);
        const k = 1.45 * u, P = [[11, 0], [-1, 2.5], [-5, 11], [-4.5, 2.5], [-10, 4.5], [-8, 0], [-10, -4.5], [-4.5, -2.5], [-5, -11], [-1, -2.5]];
        ctx.beginPath(); P.forEach(([a, b], i) => { const x = px + (dx * a + nx * b) * k, y = py + (dy * a + ny * b) * k; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath();
        const lc = c.map((v) => Math.round(v + (255 - v) * 0.25)); ctx.fillStyle = `rgb(${lc[0]},${lc[1]},${lc[2]})`; ctx.fill(); ctx.strokeStyle = "rgba(15,20,36,0.95)"; ctx.lineWidth = 1.8 * u; ctx.lineJoin = "miter"; ctx.stroke();
        ctx.beginPath(); ctx.arc(sx(pl.to[0]), sy(pl.to[1]), 8 * view.zoom, 0, 6.2832); ctx.strokeStyle = "rgba(255,140,51,0.65)"; ctx.lineWidth = 1.8 * u; ctx.stroke();
      }
    },
    /** merge an S_LISTS dict into the lists (routes are remembered per ship) */
    ingest(L) {
      for (const name of Object.keys(L)) {
        if (name === "structs" || name === "attacks") continue;
        let arr = L[name];
        if (name === "boats" || name === "traders") {
          const alive = new Set();
          arr = arr.map((e) => {
            const key = name + "|" + e.uid; alive.add(key);
            const pv = speeds.get(key); // d advances per tick: remembered so the ship keeps gliding between packets
            if (pv && api.tick > pv.tick && e.d >= pv.d) { const v = (e.d - pv.d) / (api.tick - pv.tick); e.v = Math.min(v, 40); } else e.v = pv ? pv.v : 0;
            speeds.set(key, { d: e.d, tick: api.tick, v: e.v || 0 });
            if (e.pts) routes.set(key, { pts: e.pts, cum: e.cum }); const r = routes.get(key);
            return r ? Object.assign({}, e, { pts: r.pts, cum: r.cum }) : null;
          }).filter(Boolean);
          for (const k of [...routes.keys()]) if (k.startsWith(name + "|") && !alive.has(k)) routes.delete(k);
        }
        if (name === "warships") { // ViewerMotion: glide from where it is drawn to the new position over the time between packets (none past 6 tiles)
          const now = performance.now(), dur = recvAt.warships ? Math.min(250, Math.max(16, now - recvAt.warships)) : 100; recvAt.warships = now;
          const old = new Map(api.lists.warships.map((w) => [w.uid, w]));
          for (const w of arr) { const o = w && old.get(w.uid); if (!o || !o.pos || !w.pos) continue; const from = samplePos(o, now); if (Math.hypot(from[0] - w.pos[0], from[1] - w.pos[1]) > 6) continue; w._prev = from; w._recv = now; w._dur = dur; } }
        if (name === "missiles") { // ViewerMotion: a flight's drawn time glides from where it was to the new "t" over the time between packets (the host's lt is a sim tick, not our packet tick, so it is not used)
          const now = performance.now(), dur = recvAt.missiles ? Math.min(250, Math.max(16, now - recvAt.missiles)) : 100; recvAt.missiles = now;
          const key = (m) => [m.o, m.lt, m.nk, m.from && m.from.join(","), m.to && m.to.join(","), m.t0].join("|"), old = new Map(api.lists.missiles.map((m) => [key(m), m]));
          for (const m of arr) { const o = m && old.get(key(m)); if (!o || !(m.t >= 0)) continue; const from = missileT(o, now); if (from > m.t) continue; m._tp = from; m._tr = now; m._td = dur; } }
        if (name === "munitions") { // rep.gd _new_slug_beams: a new slug (flown 6 ticks or less) flashes its beam for 0.6 s
          const key = (m) => [m.uid, m.o, m.nk, m.t0, m.from && m.from.join(","), m.to && m.to.join(",")].join("|"), seen = new Set(api.lists.munitions.map(key));
          for (const m of arr) if (m && m.nk === N.SLUG && m.from && m.to && !seen.has(key(m)) && (m.t || 0) <= 6) beams.push({ a: m.from, b: m.to, t0: performance.now() }); }
        if (name === "samshots" && api.onSamHit) { // rep.gd _new_sam_bursts: once per shot, the first packet where its "hit" shows
          const key = (s) => [s.o, s.from && s.from.join(","), s.t0, s.t1].join("|"), seen = new Set(api.lists.samshots.filter((s) => s.hit).map(key));
          for (const s of arr) if (s && s.hit && s.to && !seen.has(key(s))) api.onSamHit(s.to[0], s.to[1]); }
        if (api.onShipLost && (name === "warships" || name === "boats")) { // MapView._on_unit_removed (DEL_DESTROYED): a destroyed ship pops where it was; a transport that vanished near the end of its route landed instead
          const still = new Set(arr.map((e) => e && e.uid));
          for (const o of api.lists[name]) {
            if (!o || still.has(o.uid)) continue;
            if (name === "warships") { if (o.pos) api.onShipLost(o.pos[0], o.pos[1]); continue; }
            const { pts, cum } = o; if (!pts || !cum || !(o.d < cum[cum.length - 1] - Math.max(8 * TS, 3 * (o.v || 0)))) continue;
            let m = 1; const last = cum.length - 1; while (m < last && cum[m] < o.d) m++; const seg = Math.max(.001, cum[m] - cum[m - 1]), f = Math.min(1, Math.max(0, (o.d - cum[m - 1]) / seg));
            api.onShipLost((pts[2 * (m - 1)] + (pts[2 * m] - pts[2 * (m - 1)]) * f) / TS, (pts[2 * (m - 1) + 1] + (pts[2 * m + 1] - pts[2 * (m - 1) + 1]) * f) / TS);
          }
        }
        api.lists[name] = arr;
      }
    },
    setTick(t, now) { if (t !== api.tick) { const dt = now - api.tickAt; if (dt > 20 && dt < 1000) api.tickMs = api.tickMs * .8 + dt * .2; } api.tick = t; api.tickAt = now; },
    draw(ctx, view, cw, ch, colors, now) {
      const sx = (tx) => (tx - view.cx) * view.zoom + cw / 2, sy = (ty) => (ty - view.cy) * view.zoom + ch / 2;
      const ppt = view.zoom; // canvas px per tile
      const k = Math.max(0.01, api.k || 1), spr = Math.max(5, Math.round((13 / k) * ppt)); // unit_layer.gd sprite_px: 13 full-size tiles wide, at least 5 device px
      const colOf = (o) => colors[o] || [255, 200, 60];
      ctx.imageSmoothingEnabled = false;
      const put = (col, o, x, y, size = spr) => { if (x < -size || y < -size || x > cw + size || y > ch + size) return; ctx.drawImage(sprite(col, colOf(o)), x - size / 2, y - size / 2, size, size); };
      const subT = Math.min(1.5, Math.max(0, (now - api.tickAt) / api.tickMs));
      // Smooth glide: the drawn distance chases the extrapolated one but never steps back, so a late or early packet (a slow PC's sim) does not rubber-band the ship.
      const dts = Math.min(0.1, Math.max(0, (now - (api._lastDraw || now)) / 1000)); api._lastDraw = now;
      const glide = (name, list) => { for (const b of list) { if (!b.pts) continue; const key = name + b.uid, tgt = b.d + (b.v || 0) * subT; let g = disps.get(key);
        if (!g || tgt < g.d - 6 * TS || tgt > g.d + 40 * TS) g = { d: tgt }; else { const nd = g.d + (tgt - g.d) * (1 - Math.exp(-dts / 0.12)); g = { d: Math.max(g.d, nd) }; }
        disps.set(key, g); b._dd = g.d; } };
      glide("b", api.lists.boats); glide("t", api.lists.traders);
      if (disps.size > 600) { const live = new Set([...api.lists.boats.map((x) => "b" + x.uid), ...api.lists.traders.map((x) => "t" + x.uid)]); for (const k of [...disps.keys()]) if (!live.has(k)) disps.delete(k); }
      const routePos = (b) => { const { pts, cum } = b; const dd = b._dd ?? b.d + (b.v || 0) * subT;  let m = 1; const last = cum.length - 1; while (m < last && cum[m] < dd) m++; const seg = Math.max(.001, cum[m] - cum[m - 1]), f = Math.min(1, Math.max(0, (dd - cum[m - 1]) / seg));
        return [(pts[2 * (m - 1)] + (pts[2 * m] - pts[2 * (m - 1)]) * f) / TS, (pts[2 * (m - 1) + 1] + (pts[2 * m + 1] - pts[2 * (m - 1) + 1]) * f) / TS]; };
      // trains (S_LISTS trainpos, asked for in C_JOIN caps): p = engine, 5 cars and the tail engine, map tiles; cars once zoomed in
      for (const tr of api.lists.trainpos) { const p = tr.p; if (!p || p.length < 2) continue; const n = (ppt / view.dpr / k) * 2 >= 3 ? p.length / 2 : 1; // cars from CARS_MIN_ZOOM
        for (let j = n - 1; j >= 0; j--) put(j === 0 || j === n - 1 ? COL.TRAIN : COL.CARRIAGE, tr.o, sx(p[2 * j]), sy(p[2 * j + 1])); }
      // transports: the wake (the route sailed so far, then the ship; one full-size tile wide, at least 1.5 px, owner colour at 0.588) under the sprite
      const wakeW = Math.max(1.5 * view.dpr, ppt / k); ctx.lineJoin = "round"; ctx.lineCap = "butt";
      for (const b of api.lists.boats) { if (b.air || !b.pts) continue; const p = routePos(b), { pts, cum } = b, dd = b._dd ?? b.d + (b.v || 0) * subT;
        if (pts.length >= 4) { const c = colOf(b.a); ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.588)`; ctx.lineWidth = wakeW; ctx.beginPath(); ctx.moveTo(sx(pts[0] / TS), sy(pts[1] / TS));
          for (let m = 1; m < cum.length && m * 2 + 1 < pts.length && cum[m] < dd; m++) ctx.lineTo(sx(pts[2 * m] / TS), sy(pts[2 * m + 1] / TS)); ctx.lineTo(sx(p[0]), sy(p[1])); ctx.stroke(); }
        put(COL.TRANSPORT, b.a, Math.round(sx(p[0])), Math.round(sy(p[1]))); }
      for (const b of api.lists.traders) { if (b.air || !b.pts) continue; const p = routePos(b); put(COL.TRADE, b.o > 0 ? b.o : 0, sx(p[0]), sy(p[1])); }
      for (const w of api.lists.warships) { if (!w.pos) continue; const wp = samplePos(w, now), x = sx(wp[0]), y = sy(wp[1]);
        if (api.selected && w.uid === api.selected) { // the selected warship: a white ring a sprite wide, its target marked (unit_layer.gd draw)
          ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 2 * view.dpr; ctx.beginPath(); ctx.arc(x, y, spr, 0, 6.2832); ctx.stroke();
          if (w.tgt && Math.hypot(w.tgt[0] - w.pos[0], w.tgt[1] - w.pos[1]) > 1.5) { const tx = sx(w.tgt[0]), ty = sy(w.tgt[1]); ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 1.6 * view.dpr; ctx.beginPath(); ctx.arc(tx, ty, 6 * view.dpr, 0, 6.2832); ctx.stroke(); ctx.fillStyle = "rgba(255,255,255,0.8)"; ctx.beginPath(); ctx.arc(tx, ty, 2 * view.dpr, 0, 6.2832); ctx.fill(); } }
        put(COL.WARSHIP, w.o, x, y); }
      // nukes: trail along the arc up to the head, sprite at the head, pulsing ring on the target
      const sub = Math.min(1, Math.max(0, (now - api.tickAt) / api.tickMs)), pulse = .2 + .3 * (.5 + .5 * Math.sin(now / 1000 * 6));
      // (unit_layer.gd draw_nukes: every trail first, then the sprites and the target rings)
      const thick = Math.max(2, Math.round((ppt / view.dpr / k) * 0.9)) * view.dpr, ringsForWarheads = api.lists.missiles.length <= 24, heads = [];
      for (const ms of api.lists.missiles) {
        if (!ms.arc || !ms.arc.pts) { if (!ms.from || !ms.to) { heads.push(null); continue; } ms.arc = makeArc(api.H || 1000, ms.from, ms.to, ms.nk ?? 0); }
        const arc = ms.arc;
        const frac = ms.dur > 0 && ms.t != null ? Math.min(1, Math.max(0, missileT(ms, now) / ms.dur)) : ms.lt != null ? Math.min(1, Math.max(0, (api.tick - ms.lt + sub) / Math.max(1, ms.ft))) : 0;
        const lens = arc.lens, total = arc.length, want = frac * total; let hi = 1; while (hi < lens.length - 1 && lens[hi] < want) hi++;
        const lo = hi - 1, seg = lens[hi] - lens[lo], f = seg > 0 ? (want - lens[lo]) / seg : 0;
        const hx = arc.pts[2 * lo] + (arc.pts[2 * hi] - arc.pts[2 * lo]) * f, hy = arc.pts[2 * lo + 1] + (arc.pts[2 * hi + 1] - arc.pts[2 * lo + 1]) * f;
        heads.push([hx, hy]); const c = colOf(ms.o);
        ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.588)`; ctx.lineWidth = thick; ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(sx(arc.pts[0]), sy(arc.pts[1]));
        for (let i = 1; i <= lo; i++) ctx.lineTo(sx(arc.pts[2 * i]), sy(arc.pts[2 * i + 1])); ctx.lineTo(sx(hx), sy(hy)); ctx.stroke();
      }
      api.lists.missiles.forEach((ms, idx) => {
        const h = heads[idx]; if (!h) return; const nk = ms.nk ?? 0, c = colOf(ms.o);
        const col = nk === N.HYDROGEN ? COL.HYDROGEN : nk === N.EMP ? COL.EMP : (nk === N.MIRV || nk === N.MRV) ? COL.MIRV : nk === N.WARHEAD ? COL.WARHEAD : COL.ATOM;
        put(col, ms.o, Math.round(sx(h[0])), Math.round(sy(h[1])), spr * (nk === N.ATOM ? 7 / 9 : nk === N.MEGA ? (7 / 9) * 1.5 : nk === N.EMP ? 11 / 13 : nk === N.MRV ? 1.5 : 1)); // (CUSTOM, owner 2026-12-23: the MRV bus is the big pellet)
        if (nk === N.MIRV || !ms.to) return; // (CUSTOM, owner 2026-12-22: no cap on target rings, every warhead keeps its own; upstream TrailBudget.RING_MAX dropped them above 24 in flight)
        const rad = Math.max(4 * view.dpr, (ms.r || 3) * ppt), tx = sx(ms.to[0]), ty = sy(ms.to[1]); if (tx < -rad || ty < -rad || tx > cw + rad || ty > ch + rad) return;
        const mine = api.ownerAt && api.ownerAt(Math.floor(ms.to[0]), Math.floor(ms.to[1])) === 1, rc = mine ? [255, 41, 31] : c; // (red over your own land)
        ctx.fillStyle = `rgba(${rc[0]},${rc[1]},${rc[2]},.15)`; ctx.beginPath(); ctx.arc(tx, ty, rad, 0, 6.2832); ctx.fill(); ctx.strokeStyle = `rgba(${rc[0]},${rc[1]},${rc[2]},${1 - pulse})`; ctx.lineWidth = 2 * view.dpr; ctx.stroke();
      });
      // (bombers and slug beams: drawMeta, under the plates as game/strikes.gd _draw_meta_fx)
      // explosions: a flash, then a shock ring that grows to 1.5x the blast radius and fades
      api.fx = api.fx.filter((e) => now - e.t0 < e.ms);
      for (const e of api.fx) { const f = (now - e.t0) / e.ms, R = e.r * 1.5 * Math.min(1, f * 1.6) * ppt, x = sx(e.x), y = sy(e.y), a = 1 - f;
        if (x < -R || y < -R || x > cw + R || y > ch + R) continue;
        const rgb = e.emp ? "100,230,255" : "255,235,190";
        if (!e.emp && f < .35) { const gr = ctx.createRadialGradient(x, y, 0, x, y, e.r * ppt * 1.2); gr.addColorStop(0, `rgba(255,250,230,${.9 * (1 - f / .35)})`); gr.addColorStop(1, "rgba(255,150,40,0)"); ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, e.r * ppt * 1.2, 0, 6.2832); ctx.fill(); }
        ctx.strokeStyle = `rgba(${rgb},${a * .85})`; ctx.lineWidth = Math.max(2, 3 * view.dpr * a); ctx.beginPath(); ctx.arc(x, y, Math.max(1, R), 0, 6.2832); ctx.stroke(); }
      // (the aim preview is the overlay's: src/overlay.js drawAim, main.gd _draw_overlay_inner)
      // munitions (unit_layer.gd _draw_munitions): a shell's sprite x0.75; an air strike's bomber sprite with its blast ring;
      // a slug's trail from the railgun, its sprite x1.2 and the pulsing target ring (red over your own land)
      const kk = Math.max(0.01, api.k || 1), thickM = Math.max(2, Math.round((ppt / view.dpr / kk) * 0.9)) * view.dpr;
      for (const m of api.lists.munitions) {
        if (!m.from || !m.to) continue; const f = Math.min(1, Math.max(0, ((m.t ?? 0) + sub) / Math.max(1, m.t1 - m.t0))), x = sx(m.from[0] + (m.to[0] - m.from[0]) * f), y = sy(m.from[1] + (m.to[1] - m.from[1]) * f), c = colOf(m.o), nk = m.nk ?? 0;
        if (nk === N.SHELL) put(COL.SHELL, m.o, x, y, spr * 0.75);
        else if (nk === N.AIRSTRIKE) { ctx.beginPath(); ctx.arc(sx(m.to[0]), sy(m.to[1]), (37.5 / kk) * ppt, 0, 6.2832); ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.6)`; ctx.lineWidth = 1.6 * view.dpr; ctx.stroke(); put(COL.SAM, m.o, x, y); }
        else if (nk === N.SLUG) {
          ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.588)`; ctx.lineWidth = thickM; ctx.lineCap = "butt"; ctx.beginPath(); ctx.moveTo(sx(m.from[0]), sy(m.from[1])); ctx.lineTo(x, y); ctx.stroke();
          put(COL.SHELL, m.o, x, y, spr * 1.2);
          const rad = Math.max(4 * view.dpr, (12.5 / kk) * ppt), tx = sx(m.to[0]), ty = sy(m.to[1]), mine = api.ownerAt && api.ownerAt(Math.floor(m.to[0]), Math.floor(m.to[1])) === 1, rc = mine ? [255, 41, 31] : c;
          ctx.fillStyle = `rgba(${rc[0]},${rc[1]},${rc[2]},.15)`; ctx.beginPath(); ctx.arc(tx, ty, rad, 0, 6.2832); ctx.fill(); ctx.strokeStyle = `rgba(${rc[0]},${rc[1]},${rc[2]},${1 - pulse})`; ctx.lineWidth = 2 * view.dpr; ctx.stroke();
        }
      }
      // SAM missiles: from the SAM to the intercept point over t0..t1
      for (const s of api.lists.samshots) { if (!s.from || !s.to) continue; const f = Math.min(1, Math.max(0, ((s.t ?? (api.tick - s.t0)) + sub) / Math.max(1, s.t1 - s.t0))); put(COL.SAM, s.o, sx(s.from[0] + (s.to[0] - s.from[0]) * f), sy(s.from[1] + (s.to[1] - s.from[1]) * f)); }
      // warship and defense post shells (_draw_viewer_shells): from the shooter to where its target ship is drawn now
      if (api.lists.wshells.length) { const boatsBy = new Map(api.lists.boats.map((b) => [b.uid, b])), shipsBy = new Map(api.lists.warships.map((w) => [w.uid, w]));
        for (const sh of api.lists.wshells) { if (!sh.from) continue; const f = Math.min(1, Math.max(0, ((sh.t ?? 0) + sub) / Math.max(1, sh.t1 - sh.t0))); let tp = sh.tp || sh.from;
          if ((sh.tk || 0) === 0) { const b = boatsBy.get(sh.tid); if (b && b.pts) tp = routePos(b); } else { const w = shipsBy.get(sh.tid); if (w && w.pos) tp = samplePos(w, now); }
          put(COL.SHELL, sh.o, sx(sh.from[0] + (tp[0] - sh.from[0]) * f), sy(sh.from[1] + (tp[1] - sh.from[1]) * f), spr * 0.75); } }
    },
  };
  return api;
}
