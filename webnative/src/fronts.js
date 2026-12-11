// Port of client/map/front_layer.gd (upstream FrontLayer.luau): troop counts on the local player's fronts.
// Every 200 ms, for each attack by the local player on another owner (blue #3fa9f5; never wilderness) and each attack
// on the local player by a player or nation, not a tribe (red #f87171), the front (our border tiles with a 4-neighbour
// of that owner) is split into 8-connected clusters; the two largest (clusters under 30 tiles dropped, the largest
// always kept) get a label with the attack's troops at the front tile nearest the cluster's centroid. Labels glide to
// new positions over 250 ms (snap beyond 200 tiles) and keep a constant size: Rubik Bold 17 px, a 1.5 px black stroke.
// Several attacks on one front stack instead of overprinting.
import { fmtTroops } from "./ui/theme.js";

const POLL_MS = 200, ANIM_MS = 250, SNAP = 200, MIN_CLUSTER = 30, MAX_CLUSTERS = 2, OUT = "#3fa9f5", IN = "#f87171", TEXT_PX = 17, STROKE_PX = 1.5, KIND_TRIBE = 1;

export function clustersOf(tiles, W, H, minSize) {
  const inSet = new Set(tiles), seen = new Set(), out = [];
  for (const start of tiles) {
    if (seen.has(start)) continue; seen.add(start); const members = [start]; let head = 0, sx = 0, sy = 0;
    while (head < members.length) {
      const t = members[head++], x = t % W, y = (t / W) | 0; sx += x; sy += y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue; const nx = x + dx, ny = y + dy; if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const n = ny * W + nx; if (inSet.has(n) && !seen.has(n)) { seen.add(n); members.push(n); }
      }
    }
    const cx = sx / members.length, cy = sy / members.length; let best = members[0], bd = Infinity;
    for (const t of members) { const d = ((t % W) - cx) ** 2 + (((t / W) | 0) - cy) ** 2; if (d < bd) { bd = d; best = t; } }
    out.push({ size: members.length, x: best % W, y: (best / W) | 0 });
  }
  out.sort((a, b) => b.size - a.size);
  const kept = []; for (const c of out) { if (kept.length >= MAX_CLUSTERS) break; if (!kept.length || c.size >= minSize) kept.push(c); }
  return kept;
}

export function createFronts() {
  const entries = new Map(); let next = 0;
  const cur = (sl, now) => { const f = Math.max(0, Math.min(1, (now - sl.t0) / ANIM_MS)); return [sl.sx + (sl.dx - sl.sx) * f, sl.sy + (sl.dy - sl.sy) * f]; };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function setSlots(e, pts, now, snap) {
    const olds = e.slots;
    if (olds.length === 2 && pts.length === 2) { const c0 = cur(olds[0], now), c1 = cur(olds[1], now), p0 = [pts[0].x, pts[0].y], p1 = [pts[1].x, pts[1].y]; if (dist(c0, p1) + dist(c1, p0) < dist(c0, p0) + dist(c1, p1)) pts = [pts[1], pts[0]]; }
    e.slots = pts.map((p, i) => {
      const dst = [p.x, p.y]; if (i >= olds.length) return { sx: dst[0], sy: dst[1], dx: dst[0], dy: dst[1], t0: now };
      if (olds[i].dx === dst[0] && olds[i].dy === dst[1]) return olds[i];
      let c = cur(olds[i], now); if (dist(c, dst) > snap) c = dst; return { sx: c[0], sy: c[1], dx: dst[0], dy: dst[1], t0: now };
    });
  }
  /** g: {playing, attacks: [{a, t, troops, aid}], owner, mine (Set), W, H, kindOf(id)} */
  function poll(g, now) {
    const me = 1; if (!g.playing || !g.mine.size) { entries.clear(); return; }
    const todo = new Map(), wanted = new Set();
    for (const at of g.attacks) {
      const aid = at.aid ?? -1;
      if (at.a === me && at.t > 0) { todo.set(aid, [at.t, false, at.troops]); wanted.add(at.t); }
      else if (at.t === me && at.a > 0 && g.kindOf(at.a) !== KIND_TRIBE) { todo.set(aid, [at.a, true, at.troops]); wanted.add(at.a); }
    }
    for (const k of [...entries.keys()]) if (!todo.has(k)) entries.delete(k);
    if (!todo.size) return;
    const { W, H, owner } = g, N = W * H, byOwner = new Map();
    for (const t of g.mine) {
      const x = t % W; let hit = -1;
      if (x > 0 && wanted.has(owner[t - 1])) hit = owner[t - 1]; else if (x < W - 1 && wanted.has(owner[t + 1])) hit = owner[t + 1];
      else if (t >= W && wanted.has(owner[t - W])) hit = owner[t - W]; else if (t + W < N && wanted.has(owner[t + W])) hit = owner[t + W];
      if (hit > 0) { let a = byOwner.get(hit); if (!a) byOwner.set(hit, (a = [])); a.push(t); }
    }
    const clusters = new Map();
    for (const [aid, [oid, incoming, troops]] of todo) {
      if (!byOwner.has(oid)) { entries.delete(aid); continue; }
      if (!clusters.has(oid)) clusters.set(oid, clustersOf(byOwner.get(oid), W, H, MIN_CLUSTER / (g.k || 1)));
      const pts = clusters.get(oid); if (!pts.length) { entries.delete(aid); continue; }
      const e = entries.get(aid) || { slots: [] }; e.text = fmtTroops(troops); e.incoming = incoming; e.oid = oid; setSlots(e, pts, now, SNAP / (g.k || 1)); entries.set(aid, e);
    }
  }
  return {
    entries,
    draw(ctx, v, cw, ch, g, now) {
      if (now >= next) { next = now + POLL_MS; poll(g, now); }
      if (!entries.size) return;
      const dpr = v.dpr || 1, fs = Math.max(1, Math.round(TEXT_PX * dpr)), stroke = Math.max(1, Math.round(STROKE_PX * dpr)), stack = new Map();
      ctx.save(); ctx.font = `700 ${fs}px Rubik, system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round"; ctx.lineWidth = stroke * 2; ctx.strokeStyle = "#000";
      for (const e of entries.values()) {
        const key = e.oid * 2 + (e.incoming ? 1 : 0), layer = stack.get(key) || 0; stack.set(key, layer + 1);
        for (const sl of e.slots) {
          const c = cur(sl, now), x = Math.round((c[0] + 0.5 - v.cx) * v.zoom + cw / 2), y = Math.round((c[1] + 0.5 - v.cy) * v.zoom + ch / 2 + layer * (fs + 2));
          if (x < -40 || y < -40 || x > cw + 40 || y > ch + 40) continue;
          ctx.strokeText(e.text, x, y); ctx.fillStyle = e.incoming ? IN : OUT; ctx.fillText(e.text, x, y);
        }
      }
      ctx.restore();
    },
  };
}
