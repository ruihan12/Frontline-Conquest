// Moving things, drawn on the overlay: transports, trade ships, warships (units_one.png cells, tinted by owner), nukes with their trails and
// target rings, munitions (shells, slugs), SAM missiles. Positions follow client/map/unit_layer.gd + game/economy.gd _boat_pos + Rules.nuke_arc_at.
const CELL = 13, TS = 2; // atlas cell px; map px per tile (route points are in map px)
const COL = { TRANSPORT: 0, TRADE: 1, WARSHIP: 2, ATOM: 3, HYDROGEN: 4, MIRV: 5, SAM: 6, SHELL: 7, WARHEAD: 8, TRAIN: 9, CARRIAGE: 10, EMP: 12 };
const N = { ATOM: 0, HYDROGEN: 1, MIRV: 2, WARHEAD: 3, MEGA: 4, SCATTER: 5, SLUG: 8, EMP: 9 };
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
  const routes = new Map(); // "boats|uid" -> { pts, cum }: a route travels once per ship, later packets are "lite"
  const api = {
    lists: { boats: [], traders: [], warships: [], missiles: [], planes: [], munitions: [], wshells: [], samshots: [], trainpos: [] },
    fx: [], // explosions: {x,y,r (tiles),t0,ms,col}
    boom(x, y, r, nk, now) { api.fx.push({ x, y, r: Math.max(2.5, r), t0: now, ms: nk === N.EMP ? 1400 : 1500, emp: nk === N.EMP, big: nk !== N.WARHEAD }); if (api.fx.length > 60) api.fx.shift(); },
    pings: [], // {x,y,text,t0}
    pending: null, // {x,y,r}: the tapped spot waiting for Confirm (tile units)
    H: 0, tick: 0, tickAt: 0, tickMs: 100,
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
        if (name === "samshots" && api.onSamHit) { // rep.gd _new_sam_bursts: once per shot, the first packet where its "hit" shows
          const key = (s) => [s.o, s.from && s.from.join(","), s.t0, s.t1].join("|"), seen = new Set(api.lists.samshots.filter((s) => s.hit).map(key));
          for (const s of arr) if (s && s.hit && s.to && !seen.has(key(s))) api.onSamHit(s.to[0], s.to[1]); }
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
      const routePos = (b) => { const { pts, cum } = b; const dd = b.d + (b.v || 0) * subT;  let m = 1; const last = cum.length - 1; while (m < last && cum[m] < dd) m++; const seg = Math.max(.001, cum[m] - cum[m - 1]), f = Math.min(1, Math.max(0, (dd - cum[m - 1]) / seg));
        return [(pts[2 * (m - 1)] + (pts[2 * m] - pts[2 * (m - 1)]) * f) / TS, (pts[2 * (m - 1) + 1] + (pts[2 * m + 1] - pts[2 * (m - 1) + 1]) * f) / TS]; };
      // trains (S_LISTS trainpos, asked for in C_JOIN caps): p = engine, 5 cars and the tail engine, map tiles; cars once zoomed in
      for (const tr of api.lists.trainpos) { const p = tr.p; if (!p || p.length < 2) continue; const n = (ppt / view.dpr / k) * 2 >= 3 ? p.length / 2 : 1; // cars from CARS_MIN_ZOOM
        for (let j = n - 1; j >= 0; j--) put(j === 0 || j === n - 1 ? COL.TRAIN : COL.CARRIAGE, tr.o, sx(p[2 * j]), sy(p[2 * j + 1])); }
      // transports: the wake (the route sailed so far, then the ship; one full-size tile wide, at least 1.5 px, owner colour at 0.588) under the sprite
      const wakeW = Math.max(1.5 * view.dpr, ppt / k); ctx.lineJoin = "round"; ctx.lineCap = "butt";
      for (const b of api.lists.boats) { if (b.air || !b.pts) continue; const p = routePos(b), { pts, cum } = b, dd = b.d + (b.v || 0) * subT;
        if (pts.length >= 4) { const c = colOf(b.a); ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.588)`; ctx.lineWidth = wakeW; ctx.beginPath(); ctx.moveTo(sx(pts[0] / TS), sy(pts[1] / TS));
          for (let m = 1; m < cum.length && m * 2 + 1 < pts.length && cum[m] < dd; m++) ctx.lineTo(sx(pts[2 * m] / TS), sy(pts[2 * m + 1] / TS)); ctx.lineTo(sx(p[0]), sy(p[1])); ctx.stroke(); }
        put(COL.TRANSPORT, b.a, Math.round(sx(p[0])), Math.round(sy(p[1]))); }
      for (const b of api.lists.traders) { if (b.air || !b.pts) continue; const p = routePos(b); put(COL.TRADE, b.o > 0 ? b.o : 0, sx(p[0]), sy(p[1])); }
      for (const w of api.lists.warships) { if (!w.pos) continue; const x = sx(w.pos[0]), y = sy(w.pos[1]);
        if (api.selected && w.uid === api.selected) { ctx.strokeStyle = "rgba(79,209,255,.95)"; ctx.lineWidth = 2 * view.dpr; ctx.beginPath(); ctx.arc(x, y, spr * .75, 0, 6.2832); ctx.stroke(); ctx.strokeStyle = "rgba(79,209,255,.3)"; ctx.lineWidth = 5 * view.dpr; ctx.stroke(); }
        put(COL.WARSHIP, w.o, x, y); }
      // nukes: trail along the arc up to the head, sprite at the head, pulsing ring on the target
      const sub = Math.min(1, Math.max(0, (now - api.tickAt) / api.tickMs)), pulse = .2 + .3 * (.5 + .5 * Math.sin(now / 1000 * 6));
      for (const ms of api.lists.missiles) {
        if (!ms.arc || !ms.arc.pts) { if (!ms.from || !ms.to) continue; ms.arc = makeArc(api.H || 1000, ms.from, ms.to, ms.nk ?? 0); }
        const arc = ms.arc;
        const frac = ms.lt != null ? Math.min(1, Math.max(0, (api.tick - ms.lt + sub) / Math.max(1, ms.ft))) : Math.min(1, (ms.t || 0) / Math.max(.001, ms.dur || 1));
        const lens = arc.lens, total = arc.length, want = frac * total; let hi = 1; while (hi < lens.length - 1 && lens[hi] < want) hi++;
        const lo = hi - 1, seg = lens[hi] - lens[lo], f = seg > 0 ? (want - lens[lo]) / seg : 0;
        const hx = arc.pts[2 * lo] + (arc.pts[2 * hi] - arc.pts[2 * lo]) * f, hy = arc.pts[2 * lo + 1] + (arc.pts[2 * hi + 1] - arc.pts[2 * lo + 1]) * f;
        const c = colOf(ms.o);
        ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},.59)`; ctx.lineWidth = Math.max(2 * view.dpr, ppt * .9); ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(sx(arc.pts[0]), sy(arc.pts[1]));
        for (let i = 1; i <= lo; i++) ctx.lineTo(sx(arc.pts[2 * i]), sy(arc.pts[2 * i + 1])); ctx.lineTo(sx(hx), sy(hy)); ctx.stroke();
        const nk = ms.nk ?? 0, col = nk === N.HYDROGEN ? COL.HYDROGEN : nk === N.EMP ? COL.EMP : (nk === N.MIRV || nk === N.SCATTER) ? COL.MIRV : nk === N.WARHEAD ? COL.WARHEAD : COL.ATOM;
        put(col, ms.o, sx(hx), sy(hy), spr * (nk === N.MEGA ? 1.2 : nk === N.ATOM ? .8 : 1));
        if (nk !== N.MIRV && ms.to) { const rad = Math.max(4 * view.dpr, (ms.r || 3) * ppt), tx = sx(ms.to[0]), ty = sy(ms.to[1]);
          ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},.15)`; ctx.beginPath(); ctx.arc(tx, ty, rad, 0, 6.2832); ctx.fill(); ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${1 - pulse})`; ctx.lineWidth = 2 * view.dpr; ctx.stroke(); }
      }
      // bombers (Air Strike): a small arrow from the airfield to the target over dur seconds
      for (const pl of api.lists.planes) { if (!pl.from || !pl.to || !pl.dur) continue; const f = Math.min(1, Math.max(0, (pl.t + (now - api.tickAt) / 1000) / pl.dur)), x = sx(pl.from[0] + (pl.to[0] - pl.from[0]) * f), y = sy(pl.from[1] + (pl.to[1] - pl.from[1]) * f), c = colOf(pl.o), a = Math.atan2(pl.to[1] - pl.from[1], pl.to[0] - pl.from[0]), r = 5 * view.dpr;
        ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.strokeStyle = "#000"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(r * 1.4, 0); ctx.lineTo(-r, r); ctx.lineTo(-r * .4, 0); ctx.lineTo(-r, -r); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); }
      // explosions: a flash, then a shock ring that grows to 1.5x the blast radius and fades
      api.fx = api.fx.filter((e) => now - e.t0 < e.ms);
      for (const e of api.fx) { const f = (now - e.t0) / e.ms, R = e.r * 1.5 * Math.min(1, f * 1.6) * ppt, x = sx(e.x), y = sy(e.y), a = 1 - f;
        if (x < -R || y < -R || x > cw + R || y > ch + R) continue;
        const rgb = e.emp ? "100,230,255" : "255,235,190";
        if (!e.emp && f < .35) { const gr = ctx.createRadialGradient(x, y, 0, x, y, e.r * ppt * 1.2); gr.addColorStop(0, `rgba(255,250,230,${.9 * (1 - f / .35)})`); gr.addColorStop(1, "rgba(255,150,40,0)"); ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, e.r * ppt * 1.2, 0, 6.2832); ctx.fill(); }
        ctx.strokeStyle = `rgba(${rgb},${a * .85})`; ctx.lineWidth = Math.max(2, 3 * view.dpr * a); ctx.beginPath(); ctx.arc(x, y, Math.max(1, R), 0, 6.2832); ctx.stroke(); }
      api.pings = api.pings.filter((q) => now - q.t0 < 6000);
      ctx.font = `bold ${12 * view.dpr}px system-ui`; ctx.textAlign = "center";
      for (const q of api.pings) { const x = sx(q.x), y = sy(q.y) - 6 * view.dpr - ((now - q.t0) / 6000) * 12 * view.dpr; ctx.fillStyle = "rgba(0,0,0,.6)"; ctx.fillText(q.text, x + 1, y + 1); ctx.fillStyle = "#ffd94d"; ctx.fillText(q.text, x, y); ctx.beginPath(); ctx.arc(sx(q.x), sy(q.y), 4 * view.dpr, 0, 6.2832); ctx.fill(); }
      if (api.pending) { const p = api.pending, x = sx(p.x), y = sy(p.y), R = Math.max(6 * view.dpr, p.r * ppt), a = .6 + .4 * Math.sin(now / 160);
        const hot = !p.reach; ctx.fillStyle = hot ? "rgba(255,80,60,.14)" : "rgba(90,170,255,.10)"; ctx.beginPath(); ctx.arc(x, y, R, 0, 6.2832); ctx.fill(); ctx.strokeStyle = hot ? `rgba(255,120,90,${a})` : `rgba(120,190,255,${a})`; ctx.lineWidth = 2 * view.dpr; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x - 8 * view.dpr, y); ctx.lineTo(x + 8 * view.dpr, y); ctx.moveTo(x, y - 8 * view.dpr); ctx.lineTo(x, y + 8 * view.dpr); ctx.stroke(); }
      // SAM missiles: from the SAM to the intercept point over t0..t1
      for (const s of api.lists.samshots) { const f = Math.min(1, Math.max(0, (api.tick - s.t0 + sub) / Math.max(1, s.t1 - s.t0))); const x = s.from[0] + (s.to[0] - s.from[0]) * f, y = s.from[1] + (s.to[1] - s.from[1]) * f; put(COL.SAM, s.o, sx(x), sy(y), spr * .7); }
      // munitions (artillery shells, air strikes, slugs): from -> to over t0..t1 (their "t" is the ticks flown when the packet was made)
      for (const m of api.lists.munitions) { const f = Math.min(1, Math.max(0, ((m.t ?? 0) + sub) / Math.max(1, m.t1 - m.t0))); const x = m.from[0] + (m.to[0] - m.from[0]) * f, y = m.from[1] + (m.to[1] - m.from[1]) * f;
        if ((m.nk ?? 0) === N.SLUG) { const c = colOf(m.o); ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},.6)`; ctx.lineWidth = Math.max(2, ppt * .5); ctx.beginPath(); ctx.moveTo(sx(m.from[0]), sy(m.from[1])); ctx.lineTo(sx(x), sy(y)); ctx.stroke(); }
        put(COL.SHELL, m.o, sx(x), sy(y), spr * .75); }
    },
  };
  return api;
}
