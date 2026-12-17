// Port of client/ui/arsenal_demo.gd (upstream ArsenalDemo.luau): the Arsenal's gameplay previews. Each item's preview plays a few seconds of what it does in a match,
// over and over. The ground is a piece of the World map (assets/rw/arsenal/maps.png), the player's land on the left, a nation's on the right; what flies and blows up is
// upstream's art (assets/rw/arsenal/fx and the item renders). Everything is a function of the time into the loop (no state carried between frames).
// "Parts" are plain objects (visible, position, size, transparency a, rotation, colour, z) that the scripts move; draw() paints them in z order on one canvas.
//   createArsenalDemo(key, W, H, root, u = 1, phase = 0) -> { canvas, has_map, destroy() } or null when the item has no demo. `root` is the assets folder (../assets).
export const DEMO_KEYS = ["mega", "scatter", "reinforce", "artillery", "airfield", "railgun", "stars2x", "reload2x", "emp"];

const LOOP_S = 4.2, LOOPS = { reload2x: 5.6, emp: 5.0 }, ENEMY = "NORTHMARK", ENEMY_TROOPS = 48000, MY_TROOPS = 18000;
const WHITE = [255, 255, 255], INK = [14, 20, 38], MINE = [196, 160, 226], THEIRS = [128, 204, 132], THEIRS_ALT = [232, 150, 140], SCORCH = [46, 34, 30], NIGHT_GROUND = [30, 38, 58];
const FIRE_GLOW = [255, 168, 70], RED = [255, 70, 70], PURPLE = [176, 120, 255], GOLD = [255, 205, 70], CYAN = [90, 220, 255], DUST = [226, 204, 168];
const CITY_COL = 0, SILO_COL = 5, RENDER_TILT = 10, SHAPE_CELL = 112, GLYPH_CELL = 64;
const FX_FLIP = { explosion: [128, 8, 8], mushroom: [256, 8, 4] }; // cell, frames, columns
const MAPS_CELL = [192, 88];
const MAPS = {
  mega: { frames: [[2, 2]], split: 0.4, enemy: [220, 68, 60], advance: 0 },
  scatter: { frames: [[198, 2]], split: 0.38, enemy: [238, 132, 44], advance: 0 },
  reinforce: { frames: [[394, 2], [590, 2], [786, 2], [2, 94], [198, 94], [394, 94], [590, 94], [786, 94], [2, 186]], split: 0.44, enemy: [220, 68, 60], advance: 22 },
  artillery: { frames: [[198, 186]], split: 0.44, enemy: [238, 132, 44], advance: 0 },
  airfield: { frames: [[394, 186]], split: 0.4, enemy: [220, 68, 60], advance: 0 },
  railgun: { frames: [[590, 186]], split: 0.3, enemy: [40, 170, 170], advance: 0 },
  reload2x: { frames: [[786, 186]], split: 0.68, enemy: [220, 68, 60], advance: 0 },
  emp: { frames: [[2, 2]], split: 0.4, enemy: [220, 68, 60], advance: 0 },
  stars2x: { frames: [[2, 278]], split: null, enemy: null, advance: 0 },
};

// ---- images (one cache; a part draws once its image has loaded) and tinted copies (Godot's modulate)
const imgs = new Map(), tints = new Map();
function tex(url) { let i = imgs.get(url); if (!i) { i = new Image(); i.src = url; imgs.set(url, i); } return i.complete && i.naturalWidth ? i : null; }
function tinted(im, c) {
  const k = im.src + "|" + c[0] + "," + c[1] + "," + c[2]; let cv = tints.get(k); if (cv) return cv;
  cv = document.createElement("canvas"); cv.width = im.naturalWidth; cv.height = im.naturalHeight; const g = cv.getContext("2d");
  g.drawImage(im, 0, 0); g.globalCompositeOperation = "multiply"; g.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; g.fillRect(0, 0, cv.width, cv.height);
  g.globalCompositeOperation = "destination-in"; g.drawImage(im, 0, 0); tints.set(k, cv); return cv;
}

// ---- helpers (upstream's locals)
const clamp01 = (x) => Math.max(0, Math.min(1, x)), lerp = (a, b, t) => a + (b - a) * t;
const ramp = (t, a, b) => { const x = clamp01((t - a) / (b - a)); return x * x * (3 - 2 * x); };
const dark = (c, k) => [c[0] * (1 - k), c[1] * (1 - k), c[2] * (1 - k)], mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const fmtK = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(Math.floor(n + 0.5)));
const fmodPos = (a, b) => a - b * Math.floor(a / b);
const fade = (g, a) => { g.a = a; g.sa = Math.max(0.15, a); };
const V = (x, y) => ({ x, y });
/** along an arc from a to b (scene fractions), `lift` of the height at its top; s 0..1 -> [x, y, heading in degrees] */
const arcOf = (a, b, lift, s, W, H) => [lerp(a.x, b.x, s), lerp(a.y, b.y, s) - lift * Math.sin(Math.PI * s), (Math.atan2(((b.y - a.y) - lift * Math.PI * Math.cos(Math.PI * s)) * H, (b.x - a.x) * W) * 180) / Math.PI];

export function createArsenalDemo(key, W, H, root, u = 1, phase = 0) {
  if (!DEMO_KEYS.includes(key)) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1), canvas = document.createElement("canvas");
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  const c2 = canvas.getContext("2d"), loop = LOOPS[key] || LOOP_S, M = Math.ceil(8 * u), FX = (n) => `${root}/rw/arsenal/fx/${n}.png`, REN = (n) => `${root}/rw/arsenal/renders/${n}.png`, UIA = (n) => `${root}/rw/arsenal/ui/${n}.png`;
  const PLATES = `${root}/rw/map_sprites/plates.png`, GLYPHS = `${root}/rw/map_sprites/glyphs.png`, MAPS_PATH = `${root}/rw/arsenal/maps.png`;
  const fontFam = (typeof getComputedStyle === "function" && document.body ? getComputedStyle(document.body).fontFamily : "") || "system-ui, sans-serif";
  const p = {}, parts = []; let shake = 0, off = [0, 0], troopsShown = -1, mineShown = -1, raf = 0, dead = false, hasMap = false;

  // ---- parts
  const part = (t, z) => { const g = { t, z, i: parts.length, vis: true, x: 0, y: 0, w: 0, h: 0, ax: 0.5, ay: 0.5, rot: 0, a: 0, col: WHITE, scale: 1 }; parts.push(g); return g; };
  const text = (nm, s, px, color, z, bold = false) => { const g = part("text", z); Object.assign(g, { name: nm, text: s, fs: Math.max(8, Math.floor(px)), bold, col: color, stroke: Math.max(1, px * 0.12), sa: 0.15 }); return g; };
  const at = (g, fx, fy, w = -1, h = -1) => { g.x = fx * W; g.y = fy * H; if (w >= 0) { g.w = w; g.h = h >= 0 ? h : w; } };
  const img = (nm, path, z, color = WHITE) => { const g = part("img", z); Object.assign(g, { name: nm, path, reg: null, col: color, vis: false }); return g; };
  const fx = (nm, k, z, color = WHITE) => img(nm, FX(k), z, color);
  const show = (g, fx_, fy, w = -1, h = -1, a = 0) => { g.vis = true; at(g, fx_, fy, w, h); g.a = a; };
  const flip = (nm, k, z) => { const g = img(nm, FX(k), z); g.reg = [0, 0, FX_FLIP[k][0], FX_FLIP[k][0]]; return g; };
  const flipAt = (g, k, fx_, fy, d, kk, a = 0) => {
    const f = FX_FLIP[k]; if (!tex(g.path) || kk < 0 || kk >= 1) { g.vis = false; return; }
    const i = Math.min(f[1] - 1, Math.floor(kk * f[1])); g.reg = [(i % f[2]) * f[0], Math.floor(i / f[2]) * f[0], f[0], f[0]]; show(g, fx_, fy, d, d, a);
  };
  const renderPart = (nm, k, h, z, crop = null) => { const g = img(nm, REN(k), z); g.rkey = k; let w = 1, hh = 1; if (crop) { g.reg = [crop[0][0], crop[0][1], crop[1][0], crop[1][1]]; w = crop[1][0]; hh = crop[1][1]; } g.w = (h * Math.abs(w)) / hh; g.h = h; return g; };
  const renderAspect = (k, fb) => { const i = tex(REN(k)); return i ? i.naturalWidth / i.naturalHeight : fb; };
  const rect = (nm, color, z, a = 0) => { const g = part("rect", z); Object.assign(g, { name: nm, col: color, a, ax: 0, ay: 0 }); return g; };
  const kick = (t, t0, amp, dur) => { const k = (t - t0) / dur; if (k >= 0 && k < 1) shake = Math.max(shake, amp * u * (1 - k) ** 2); };
  const plate = (nm, col, arsenal, fill, d) => { const g = part("plate", 9); Object.assign(g, { name: nm, col_i: col + (arsenal ? 6 : 0), col: fill, w: d, h: d }); return g; };
  const plateD = () => Math.max(15 * u, Math.min(32 * u, H * 0.28));

  // ---- the ground: a window of the scene's cell in the map atlas, placed so the cell's border column lands at `split` (under the scene: it does not shake)
  function mapGround(split) {
    const sc = MAPS[key]; if (!sc) return false;
    const cell = MAPS_CELL, aspect = W / H; let rw, rh;
    if (aspect <= cell[0] / cell[1]) { rh = cell[1]; rw = Math.max(1, Math.floor(rh * aspect + 0.5)); } else { rw = cell[0]; rh = Math.max(1, Math.floor(rw / aspect + 0.5)); }
    const sp = split != null ? split : 0.5, f = sp, ssplit = sc.split != null ? sc.split : sp;
    const rx = Math.max(0, Math.min(cell[0] - rw, Math.floor(ssplit * cell[0] - f * rw + 0.5)));
    Object.assign(p, { map_rect: [rx, Math.floor((cell[1] - rh) / 2)], map_rw: rw, map_rh: rh, map_scene: sc, map_frame: 1, theirs_col: sc.enemy || THEIRS, map_k: 0 }); hasMap = true; return true;
  }
  function land(split, theirs) { if (!mapGround(split)) p.theirs_col = theirs; }
  /** Reinforcements: the border `push` (0..1) of the way through its advance; returns where the border now is (of the scene's width) */
  function advance(from, to, push) {
    const sc = p.map_scene; if (!sc) return lerp(from, to, push);
    const n = sc.frames.length; if (n < 2) return from;
    const k = Math.max(0, Math.min(n - 1, Math.floor(push * (n - 1) + 0.5))); p.map_k = k;
    const bx = sc.split * MAPS_CELL[0] + (sc.advance * k) / (n - 1); return (bx - p.map_rect[0]) / p.map_rw;
  }
  const nation = (fx_, cfx, cfy) => {
    const fs = Math.max(9 * u, Math.min(15 * u, H * 0.13));
    p.name = text("Nation", ENEMY, fs, WHITE, 22); at(p.name, fx_, 0.2);
    p.troops = text("Troops", fmtK(ENEMY_TROOPS), fs * 0.9, [255, 236, 200], 22, true); at(p.troops, fx_, 0.2 + (fs * 1.05) / H);
    const d = Math.max(16 * u, Math.min(34 * u, H * 0.3)); p.city = plate("City", CITY_COL, false, dark(p.theirs_col, 0.3), d); at(p.city, cfx, cfy); p.city_at = V(cfx, cfy);
    p.pop = text("Pop", "", fs * 0.95, [255, 96, 96], 23); p.pop.vis = false;
  };
  /** the nation's troops at n; a loss shows as a red figure rising from (fx, fy) for 0.9 s after t0 */
  const troops = (n, loss = null, t = -1, t0 = -1, fx_ = 0.75, fy = 0.5) => {
    const shown = Math.floor(n / 100); if (shown !== troopsShown) { troopsShown = shown; p.troops.text = fmtK(n); }
    const k = loss != null ? (t - t0) / 0.9 : -1, pop = p.pop;
    if (k >= 0 && k <= 1) { pop.vis = true; pop.text = "-" + fmtK(loss); fade(pop, k * k); at(pop, fx_, Math.max(fy, 0.52) - 0.12 * k); } else pop.vis = false;
  };
  const boom = (nm, tint = null) => ({ scorch: fx(nm + "Scorch", "scorch", 7, SCORCH), flash: fx(nm + "Flash", "glow", 15, tint || FIRE_GLOW), fire: flip(nm + "Fire", "explosion", 16), ring: fx(nm + "Ring", "ring", 17, tint || WHITE) });
  const boomAt = (b, fx_, fy, r, since, dur, t) => {
    if (since < 0) { b.scorch.vis = b.flash.vis = b.fire.vis = b.ring.vis = false; return; }
    const fk = since / 0.3; if (fk < 1) show(b.flash, fx_, fy, r * (2.4 + 1.6 * fk), -1, 0.05 + 0.95 * fk * fk); else b.flash.vis = false;
    flipAt(b.fire, "explosion", fx_, fy, r * 2.6, since / dur);
    const rk = since / 0.5; if (rk < 1) { const d = r * (0.8 + 2.4 * (1 - (1 - rk) ** 2)); show(b.ring, fx_, fy, d, d, 0.1 + 0.9 * rk); } else b.ring.vis = false;
    if (since > 0.12) show(b.scorch, fx_, fy, r * 1.5, r * 1.5, 0.35 + 0.65 * ramp(t, loop - 0.4, loop)); else b.scorch.vis = false;
  };
  const trail = (nm, n, tint = WHITE) => Array.from({ length: n }, (_, i) => fx(nm + (i + 1), "smoke", 10, tint));
  const trailAt = (puffs, path, t0, t1, t, d, life) => {
    const n = puffs.length;
    for (let j = 0; j < n; j++) {
      const g = puffs[j], i = j + 1, s = (i - 0.5) / n, age = t - lerp(t0, t1, s);
      if (age < 0 || age > life) g.vis = false; else { const k = age / life, xy = path(s); show(g, xy[0], xy[1] - 0.04 * k, d * (0.55 + 0.9 * k), d * (0.55 + 0.9 * k), 0.2 + 0.8 * k); g.rot = i * 47 + k * 30; }
    }
  };
  const puffAt = (g, fx_, fy, d, since, life) => { const k = since / life; if (k < 0 || k >= 1) { g.vis = false; return; } show(g, fx_, fy - 0.08 * k, d * (0.6 + 0.9 * k), d * (0.6 + 0.9 * k), 0.15 + 0.85 * k); };
  const arc = (a, b, lift, s) => arcOf(a, b, lift, s, W, H);
  const beamAt = (g, a, b, thick, alpha) => { const x0 = a.x * W, y0 = a.y * H, x1 = b.x * W, y1 = b.y * H; g.vis = true; g.x = (x0 + x1) / 2; g.y = (y0 + y1) / 2; g.w = Math.hypot(x1 - x0, y1 - y0); g.h = thick; g.rot = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI; g.a = alpha; };

  // ---- the scripts
  const S = {};
  const MEGA_FLY = 0.35, MEGA_HIT = 1.5;
  S.mega = {
    build() {
      land(0.4, THEIRS); nation(0.72, 0.72, 0.74);
      p.silo = plate("Silo", SILO_COL, false, dark(MINE, 0.3), plateD()); at(p.silo, 0.15, 0.7);
      p.launch = [fx("Launch1", "smoke", 8), fx("Launch2", "smoke", 8)]; p.fallout = fx("Fallout", "glow", 7, [150, 236, 90]); p.reticle = fx("Reticle", "reticle", 12, RED);
      p.trail = trail("Trail", 10); p.missile = renderPart("Missile", "mega", H * 0.36, 13); p.boom = boom("Blast"); p.wave = fx("Wave", "ring", 18);
      p.cloud = flip("Cloud", "mushroom", 19); p.cloud.ay = 0.86; p.white = rect("Flash", WHITE, 21, 1); Object.assign(p.white, { x: -M, y: -M, w: W + 2 * M, h: H + 2 * M });
    },
    step(t) {
      const a = V(0.15, 0.62), b = p.city_at, lift = 0.46, path = (s) => arc(a, b, lift, s);
      for (let i = 1; i < 3; i++) puffAt(p.launch[i - 1], 0.15 + (i - 1.5) * 0.05, 0.7, H * 0.26, t - MEGA_FLY + 0.05 * i, 1);
      const s = (t - MEGA_FLY) / (MEGA_HIT - MEGA_FLY);
      if (s > 0 && s < 1) { const xyh = arc(a, b, lift, s), mh = H * 0.36 * (1 + 0.3 * Math.sin(Math.PI * s)); show(p.missile, xyh[0], xyh[1], mh * renderAspect("mega", 0.6), mh); p.missile.rot = xyh[2] + 90 - RENDER_TILT; } else p.missile.vis = false;
      trailAt(p.trail, path, MEGA_FLY, MEGA_HIT, t, H * 0.2, 1.1);
      if (t > 0.15 && t < MEGA_HIT) { const pulse = 1 + 0.1 * Math.sin(t * 14); show(p.reticle, b.x, b.y, H * 0.5 * pulse, H * 0.5 * pulse, 0.1); p.reticle.rot = t * 40; } else p.reticle.vis = false;
      const since = t - MEGA_HIT; p.white.a = since >= 0 && since < 0.4 ? 0.15 + 0.85 * (since / 0.4) : 1;
      kick(t, MEGA_HIT, 6, 0.8); boomAt(p.boom, b.x, b.y, H * 0.42, since, 1, t);
      const wk = since / 0.75; if (wk >= 0 && wk < 1) { const d = H * (0.4 + 2.4 * (1 - (1 - wk) ** 2)); show(p.wave, b.x, b.y, d, d, 0.05 + 0.95 * wk); } else p.wave.vis = false;
      if (since >= 0.05) flipAt(p.cloud, "mushroom", b.x, b.y + 0.04, H * 0.92, Math.min(0.999, (since - 0.05) / 1.7), ramp(t, loop - 0.5, loop)); else p.cloud.vis = false;
      if (since > 0.6) show(p.fallout, b.x, b.y, H * 1.5, H * 1.2, 0.45 + 0.55 * ramp(t, loop - 0.5, loop)); else p.fallout.vis = false;
      const loss = 26400; troops(since >= 0 ? ENEMY_TROOPS - loss : ENEMY_TROOPS, loss, t, MEGA_HIT, b.x, 0.42); p.city.vis = since < 0.08;
    },
  };

  const SCATTER = [V(-0.14, -0.2), V(0.12, -0.22), V(-0.18, 0.12), V(0.16, 0.14), V(0, 0)], SCAT_FLY = 0.3, SCAT_SPLIT = 1.15;
  S.scatter = {
    build() {
      land(0.38, THEIRS); nation(0.7, 0.7, 0.62); p.silo = plate("Silo", SILO_COL, false, dark(MINE, 0.3), plateD()); at(p.silo, 0.14, 0.7);
      p.launch = fx("Launch", "smoke", 8); p.trail = trail("Trail", 8); p.missile = renderPart("Missile", "scatter", H * 0.34, 13); p.pop_flash = fx("Split", "glow", 14, [255, 236, 180]);
      p.heads = []; p.booms = []; p.htrails = [];
      for (let i = 1; i <= SCATTER.length; i++) { p.heads.push(fx("Warhead" + i, "warhead", 13)); p.htrails.push(trail("HTrail" + i, 3)); p.booms.push(boom("Blast" + i)); }
    },
    step(t) {
      const a = V(0.14, 0.62), atp = V(0.52, 0.24), lift = 0.24;
      puffAt(p.launch, 0.14, 0.7, H * 0.26, t - SCAT_FLY, 0.9);
      const s = (t - SCAT_FLY) / (SCAT_SPLIT - SCAT_FLY);
      if (s > 0 && s < 1) { const xyh = arc(a, atp, lift, s), mh = H * 0.34 * (1 + 0.2 * Math.sin(Math.PI * s)); show(p.missile, xyh[0], xyh[1], mh * renderAspect("scatter", 0.45), mh); p.missile.rot = xyh[2] + 90 - RENDER_TILT; } else p.missile.vis = false;
      trailAt(p.trail, (q) => arc(a, atp, lift, q), SCAT_FLY, SCAT_SPLIT, t, H * 0.18, 1);
      const sk = (t - SCAT_SPLIT) / 0.3; if (sk >= 0 && sk < 1) show(p.pop_flash, atp.x, atp.y, H * (0.4 + 0.4 * sk), H * (0.4 + 0.4 * sk), sk); else p.pop_flash.vis = false;
      const c = p.city_at; let left = ENEMY_TROOPS, lastHit = -1, lastLoss = 0;
      for (let j = 0; j < SCATTER.length; j++) {
        const i = j + 1, off_ = SCATTER[j], tgt = V(c.x + ((off_.x * H) / W) * 1.6, c.y + off_.y), hit = SCAT_SPLIT + 0.32 + i * 0.07, hs = (t - SCAT_SPLIT) / (hit - SCAT_SPLIT), head = p.heads[j];
        if (hs > 0 && hs < 1) { const xyh = arc(atp, tgt, 0.05, hs); show(head, xyh[0], xyh[1], H * 0.2, H * 0.2); head.rot = xyh[2]; } else head.vis = false;
        trailAt(p.htrails[j], (q) => arc(atp, tgt, 0.05, q), SCAT_SPLIT, hit, t, H * 0.1, 0.6);
        boomAt(p.booms[j], tgt.x, tgt.y, H * 0.2, t - hit, 0.85, t); kick(t, hit, 3, 0.35);
        if (t >= hit) { left -= 3500; lastHit = hit; lastLoss = 3500; }
      }
      troops(left, lastLoss, t, lastHit, c.x, 0.4); p.city.vis = t < SCAT_SPLIT + 0.32 + 5 * 0.07 + 0.08;
    },
  };

  const REIN_LAND = [0.85, 1.05, 1.25], REIN_FX = [0.13, 0.25, 0.37], SOLDIER = [[0, 0], [150, 345]];
  S.reinforce = {
    build() {
      land(0.44, THEIRS_ALT); nation(0.78, 0.82, 0.66);
      const fs = Math.max(9 * u, Math.min(15 * u, H * 0.13));
      p.mine_label = text("Mine", fmtK(MY_TROOPS), fs * 0.95, [255, 236, 200], 22, true); at(p.mine_label, 0.17, 0.5);
      p.gain = text("Gain", "+2.0K", fs * 0.9, [120, 255, 150], 23); p.gain.vis = false;
      p.men = []; p.chutes = []; p.dust = [];
      for (let i = 1; i <= 3; i++) { p.dust.push(fx("Dust" + i, "smoke", 8, DUST)); p.chutes.push(fx("Chute" + i, "chute", 12)); p.men.push(renderPart("Soldier" + i, "reinforce", H * 0.3, 11, SOLDIER)); }
      p.arrows = []; for (let i = 1; i <= 3; i++) p.arrows.push(img("Arrow" + i, UIA("reinforce"), 12, WHITE));
    },
    step(t) {
      let landed = 0, lastLand = -1;
      for (let j = 0; j < 3; j++) {
        const i = j + 1, m = p.men[j], land_ = REIN_LAND[j], t0 = land_ - 0.7, k = (t - t0) / 0.7, fx_ = REIN_FX[j], ground = 0.8, chute = p.chutes[j];
        if (k > 0 && t < 2.2) {
          const y = lerp(-0.35, ground, Math.min(1, k)), sway = k < 1 ? Math.sin(t * 6 + i) * 8 : 0;
          show(m, fx_, y, -1, -1, ramp(t, 1.8, 2.2)); m.rot = sway * 0.6;
          const ck = (t - land_) / 0.3;
          if (ck < 1) { const cw = H * 0.34 * (1 - 0.6 * clamp01(ck)); show(chute, fx_, y - 0.3, cw, H * 0.34 * (1 - clamp01(ck)), clamp01(ck)); chute.rot = sway; } else chute.vis = false;
        } else { m.vis = false; chute.vis = false; }
        puffAt(p.dust[j], fx_, ground + 0.08, H * 0.3, t - land_, 0.7);
        if (t >= land_) { landed++; lastLand = land_; }
      }
      const mine = MY_TROOPS + 2000 * landed, shown = Math.floor(mine / 100); if (shown !== mineShown) { mineShown = shown; p.mine_label.text = fmtK(mine); }
      const gk = (t - lastLand) / 0.6;
      if (lastLand > 0 && gk >= 0 && gk <= 1) { p.gain.vis = true; fade(p.gain, gk * gk); at(p.gain, 0.17, 0.66 - 0.08 * gk); } else p.gain.vis = false;
      const push = ramp(t, 1.6, 3.4), split = advance(0.44, 0.6, push);
      for (let j = 0; j < 3; j++) {
        const i = j + 1, g = p.arrows[j];
        if (t > 1.5 && t < 3.6) { const a = 0.15 + 0.6 * (0.5 + 0.5 * Math.sin(t * 9 - i)); show(g, split + 0.04, 0.3 + i * 0.16, H * 0.2, H * 0.2, a); g.rot = 90; } else g.vis = false;
      }
      troops(ENEMY_TROOPS - Math.floor(5400 * push), null);
      p.name.x = (0.78 + 0.05 * push) * W; p.name.y = 0.2 * H; p.troops.x = (0.78 + 0.05 * push) * W;
    },
  };

  const SHELLS = [[0.4, V(0.6, 0.52)], [1.3, V(0.7, 0.78)], [2.2, V(0.56, 0.7)], [3.1, V(0.68, 0.6)]], ART_AT = V(0.3, 0.55);
  S.artillery = {
    build() {
      land(0.44, THEIRS); nation(0.74, 0.86, 0.66);
      p.range = part("ring_line", 8); p.range.col = WHITE; p.range.a = 0.5; p.range.th = Math.max(1, 1.2 * u); const rr = 0.36 * W; at(p.range, ART_AT.x, ART_AT.y, 2 * rr, 2 * rr);
      p.battery = plate("Battery", 0, true, dark(MINE, 0.3), plateD()); at(p.battery, ART_AT.x, ART_AT.y); p.muzzle = fx("Muzzle", "glow", 11, [255, 220, 140]);
      p.shells = []; p.booms = []; p.smoke = [];
      for (let i = 1; i <= SHELLS.length; i++) { p.shells.push(fx("Shell" + i, "tracer", 13)); p.booms.push(boom("Hit" + i)); p.smoke.push(fx("Smoke" + i, "smoke", 10)); }
    },
    step(t) {
      const a = V(ART_AT.x, ART_AT.y - 0.05); let left = ENEMY_TROOPS, lastHit = -1, lastLoss = 0, lastAt = a, kk = 0, muzzle = -1;
      for (let j = 0; j < SHELLS.length; j++) {
        const shAt = SHELLS[j][0], tgt = SHELLS[j][1], hit = shAt + 0.38, s = (t - shAt) / (hit - shAt), m = p.shells[j];
        if (s > 0 && s < 1) { const xyh = arc(a, tgt, 0.14, s); show(m, xyh[0], xyh[1], H * 0.3, H * 0.075); m.rot = xyh[2]; } else m.vis = false;
        puffAt(p.smoke[j], a.x + 0.03, a.y - 0.04, H * 0.2, t - shAt, 0.8); boomAt(p.booms[j], tgt.x, tgt.y, H * 0.15, t - hit, 0.7, t); kick(t, hit, 1.5, 0.25);
        if (t >= hit) { const ls = Math.floor(left * 0.0288); left -= ls; lastHit = hit; lastLoss = ls; lastAt = tgt; }
        const k = (t - shAt) / 0.15; if (k >= 0 && k <= 1) { kk = 1 - k; muzzle = k; }
      }
      troops(left, lastLoss, t, lastHit, lastAt.x, lastAt.y - 0.05); p.battery.rot = -6 * kk;
      if (muzzle >= 0) show(p.muzzle, a.x + 0.04, a.y - 0.04, H * 0.45, H * 0.45, muzzle); else p.muzzle.vis = false;
    },
  };

  const AIR_GO = 0.3, AIR_SPEED = 0.62, AIR_DROPS = [0.72, 0.8, 0.88], AIR_FALL = 0.32, AIR_ALT = 0.2, AIR_GROUND = 0.64;
  const airX = (t) => V(0.12 + (t - AIR_GO) * AIR_SPEED, ramp(t, AIR_GO, AIR_GO + 0.45));
  S.airfield = {
    build() {
      land(0.4, THEIRS); nation(0.78, 0.88, 0.7);
      p.airfield = plate("Airfield", 1, true, dark(MINE, 0.3), plateD()); at(p.airfield, 0.12, 0.72); p.reticle = fx("Reticle", "reticle", 12, RED);
      p.jet = renderPart("Jet", "airfield", H * 0.24, 14); p.shadow = renderPart("Shadow", "airfield", H * 0.2, 11); p.jet.flip = true; p.shadow.flip = true; p.shadow.col = [0, 0, 0];
      p.bombs = []; p.booms = []; for (let i = 1; i <= AIR_DROPS.length; i++) { p.bombs.push(fx("Bomb" + i, "bomb", 13)); p.booms.push(boom("Blast" + i)); }
    },
    step(t) {
      const xu = airX(t), x = xu.x, up = xu.y, asp = renderAspect("airfield", 2);
      if (t > AIR_GO && x < 1.3) {
        const alt = AIR_ALT * up, jh = H * 0.24 * (0.8 + 0.2 * up);
        show(p.jet, x, AIR_GROUND - alt - 0.02, jh * asp, jh); p.jet.rot = -8 * (1 - up) * up * 4;
        show(p.shadow, x + 0.03 * up, AIR_GROUND + 0.04, jh * 0.85 * asp, jh * 0.85, 0.55 + 0.2 * up);
      } else { p.jet.vis = false; p.shadow.vis = false; }
      const tgtX = airX(AIR_DROPS[1]).x + AIR_SPEED * 0.6 * AIR_FALL;
      if (t > 0.1 && t < AIR_DROPS[2] + AIR_FALL) { const pulse = 1 + 0.12 * Math.sin(t * 12); show(p.reticle, tgtX, AIR_GROUND, H * 0.46 * pulse, H * 0.46 * pulse, 0.1); p.reticle.rot = -t * 50; } else p.reticle.vis = false;
      let left = ENEMY_TROOPS, lastHit = -1, lastAt = tgtX;
      for (let j = 0; j < AIR_DROPS.length; j++) {
        const drop = AIR_DROPS[j], bx0 = airX(drop).x, k = (t - drop) / AIR_FALL, bomb = p.bombs[j], bx = bx0 + AIR_SPEED * 0.6 * AIR_FALL * clamp01(k);
        if (k >= 0 && k < 1) { const y = lerp(AIR_GROUND - AIR_ALT, AIR_GROUND, k * k), d = H * 0.16 * (1 - 0.35 * k); show(bomb, bx, y, d, d); bomb.rot = 20 + 60 * k; } else bomb.vis = false;
        const hit = drop + AIR_FALL; boomAt(p.booms[j], bx, AIR_GROUND, H * 0.2, t - hit, 0.85, t); kick(t, hit, 3, 0.35);
        if (t >= hit) { left -= 960; lastHit = hit; lastAt = bx; }
      }
      troops(left, lastHit > 0 ? ENEMY_TROOPS - left : null, t, lastHit, lastAt, AIR_GROUND - 0.1);
    },
  };

  const RAIL_AT = V(0.11, 0.6), RAIL_TGT = V(0.9, 0.58), RAIL_FIRE = 1.25;
  S.railgun = {
    build() {
      land(0.3, THEIRS); nation(0.62, 0.66, 0.64);
      p.charge = fx("Charge", "glow", 8, PURPLE); p.gun = plate("Railgun", 2, true, dark(MINE, 0.3), plateD()); at(p.gun, RAIL_AT.x, RAIL_AT.y);
      p.sparks = []; for (let i = 1; i <= 4; i++) p.sparks.push(fx("Spark" + i, "spark", 12, [230, 210, 255]));
      p.glow_beam = fx("BeamGlow", "beam", 13, PURPLE); p.beam = fx("Beam", "beam", 14, [240, 228, 255]); p.muzzle = fx("Muzzle", "glow", 15, WHITE); p.boom = boom("Hit", PURPLE);
      p.burst = []; for (let i = 1; i <= 5; i++) p.burst.push(fx("Burst" + i, "spark", 18, [240, 220, 255]));
    },
    step(t) {
      const a = RAIL_AT, b = RAIL_TGT, ck = ramp(t, 0.2, RAIL_FIRE);
      if (t < RAIL_FIRE + 0.1 && t > 0.15) show(p.charge, a.x, a.y, H * (0.3 + 0.55 * ck), H * (0.3 + 0.55 * ck), 0.75 - 0.6 * ck); else p.charge.vis = false;
      for (let j = 0; j < 4; j++) {
        const i = j + 1, g = p.sparks[j], k = fmodPos(t * 1.6 + i / 4, 1);
        if (t > 0.2 && t < RAIL_FIRE) { const ang = i * 1.7 + t, rad = 0.32 * (1 - k); show(g, a.x + (Math.cos(ang) * rad * H) / W, a.y + Math.sin(ang) * rad, H * 0.16, H * 0.16, 1 - k); } else g.vis = false;
      }
      p.gun.x = a.x * W + (t < RAIL_FIRE ? Math.sin(t * 70) * ck * 1.5 * u : 0); p.gun.y = a.y * H;
      const bk = (t - RAIL_FIRE) / 0.55;
      if (bk >= 0 && bk < 1) { beamAt(p.beam, a, b, H * (0.2 - 0.15 * bk), bk ** 1.5); beamAt(p.glow_beam, a, b, H * (0.55 - 0.3 * bk), 0.25 + 0.75 * bk); } else { p.beam.vis = false; p.glow_beam.vis = false; }
      const mk = (t - RAIL_FIRE) / 0.25; if (mk >= 0 && mk < 1) show(p.muzzle, a.x, a.y, H * (0.5 + 0.3 * mk), H * (0.5 + 0.3 * mk), mk); else p.muzzle.vis = false;
      boomAt(p.boom, b.x, b.y, H * 0.17, t - RAIL_FIRE, 0.8, t); kick(t, RAIL_FIRE, 3.5, 0.4);
      const n = p.burst.length;
      for (let j = 0; j < n; j++) {
        const g = p.burst[j], k = (t - RAIL_FIRE) / 0.45;
        if (k >= 0 && k < 1) { const ang = ((j + 1) / n) * Math.PI * 2 + 0.4, rad = 0.08 + 0.3 * (1 - (1 - k) ** 2); show(g, b.x + (Math.cos(ang) * rad * H) / W, b.y + Math.sin(ang) * rad, H * 0.14, H * 0.14, k); } else g.vis = false;
      }
      const loss = 1920; troops(t >= RAIL_FIRE ? ENEMY_TROOPS - loss : ENEMY_TROOPS, loss, t, RAIL_FIRE, b.x - 0.05, b.y - 0.08);
    },
  };

  const STAMP_T = 1.3, TWINKLE_AT = [V(0.12, 0.2), V(0.46, 0.14), V(0.66, 0.82), V(0.9, 0.62), V(0.36, 0.86)];
  S.stars2x = {
    build() {
      const fs = Math.max(12 * u, Math.min(24 * u, H * 0.22));
      if (mapGround(null)) p.ground = rect("Dim", [24, 14, 2], 6, 0.42); else { p.ground = rect("Ground", WHITE, 5); p.ground.grad = [[104, 66, 12], [36, 22, 4]]; }
      Object.assign(p.ground, { x: -M, y: -M, w: W + 2 * M, h: H + 2 * M });
      const star = UIA("star"); p.halo = fx("Halo", "glow", 8, GOLD); p.star = img("Star", star, 9, GOLD);
      p.pay = text("Pay", "+1,440", fs, [255, 220, 110], 11); p.label = text("Label", "MATCH PAYOUT", fs * 0.45, WHITE, 11, true); p.stamp = text("Stamp", "2X", fs * 1.25, [255, 255, 255], 14); p.stamp_ring = fx("StampRing", "ring", 13, GOLD);
      p.twinkles = []; p.sparks = []; for (let i = 1; i <= 5; i++) p.twinkles.push(fx("Twinkle" + i, "spark", 7, [255, 230, 150])); for (let i = 1; i <= 8; i++) p.sparks.push(img("Spark" + i, star, 12, [255, 225, 120]));
      at(p.label, 0.5, 0.78);
    },
    step(t) {
      const sd = H * 0.42; show(p.star, 0.27, 0.45, sd, sd); p.star.rot = Math.sin(t * 2) * 6;
      const hp = 1 + 0.08 * Math.sin(t * 3.2); show(p.halo, 0.27, 0.45, sd * 2.2 * hp, sd * 2.2 * hp, 0.35);
      for (let j = 0; j < 5; j++) { const g = p.twinkles[j], k = fmodPos(t * 0.8 + (j + 1) * 0.37, 1), v = Math.sin(k * Math.PI), a = TWINKLE_AT[j]; show(g, a.x, a.y, H * 0.16 * v, H * 0.16 * v, 1 - v); g.rot = k * 90; }
      const count = ramp(t, STAMP_T + 0.15, STAMP_T + 0.75), n = Math.floor((1440 + 1440 * count) / 5 + 0.5) * 5, s = String(n);
      p.pay.text = "+" + (s.length > 3 ? s.slice(0, s.length - 3) + "," + s.slice(s.length - 3) : s); at(p.pay, 0.6, 0.45); fade(p.pay, 1 - ramp(t, 0.1, 0.4)); p.pay.scale = 1 + 0.15 * Math.sin(Math.PI * count);
      const k = (t - STAMP_T) / 0.25; p.stamp.vis = k >= 0;
      if (k >= 0) { p.stamp.scale = k < 1 ? lerp(2.4, 1, 1 - (1 - k) ** 3) : 1; fade(p.stamp, ramp(t, loop - 0.4, loop)); at(p.stamp, 0.84, 0.3); p.stamp.rot = -12; }
      kick(t, STAMP_T + 0.2, 3, 0.3);
      const rk = (t - STAMP_T - 0.2) / 0.5; if (rk >= 0 && rk < 1) { const d = H * (0.3 + 0.9 * rk); show(p.stamp_ring, 0.84, 0.3, d, d, rk); } else p.stamp_ring.vis = false;
      const ns = p.sparks.length;
      for (let j = 0; j < ns; j++) {
        const sp = p.sparks[j], a = ((j + 1) / ns) * Math.PI * 2, sk = (t - STAMP_T - 0.15) / 0.7;
        if (sk >= 0 && sk <= 1) { const r = 0.1 + 0.3 * (1 - (1 - sk) ** 2); show(sp, 0.84 + ((Math.cos(a) * r * H) / W) * 1.4, 0.3 + Math.sin(a) * r, H * 0.12, H * 0.12, sk); sp.rot = sk * 120; } else sp.vis = false;
      }
    },
  };

  const RELOAD_X = 0.3, RELOAD_HIT = 0.86, RELOAD_FLY = 0.55;
  S.reload2x = {
    build() {
      land(0.68, THEIRS); const d = Math.max(14 * u, Math.min(30 * u, H * 0.26)), fs = Math.max(8 * u, Math.min(12 * u, H * 0.1)); p.rows = [];
      const rows = [{ y: 0.36, label: "NORMAL", period: 2.8 }, { y: 0.78, label: "RAPID", period: 1.4 }];
      rows.forEach((row, j) => {
        const i = j + 1, silo = plate("Silo" + i, SILO_COL, false, dark(MINE, 0.3), d); at(silo, RELOAD_X, row.y);
        const bg = rect("Bar" + i, INK, 9, 0.35); Object.assign(bg, { round: true, ay: 0.5, x: (RELOAD_X + 0.08) * W, y: row.y * H, w: 0.24 * W, h: Math.max(4, H * 0.1) });
        const fill = rect("Fill" + i, i === 2 ? [255, 120, 200] : [200, 200, 210], 10); Object.assign(fill, { round: true, ay: 0.5, x: bg.x, y: bg.y, h: bg.h, full_w: bg.w });
        const lab = text("Label" + i, row.label, fs, i === 2 ? [255, 170, 225] : WHITE, 11, true); at(lab, RELOAD_X + 0.2, row.y - 0.15);
        p.rows.push({ y: row.y, period: row.period, fill, shot: fx("Shot" + i, "warhead", 13), trail: trail("Trail" + i, 4), puff: fx("Puff" + i, "smoke", 8), boom: boom("Hit" + i) });
      });
    },
    step(t) {
      for (const r of p.rows) {
        const into = fmodPos(t + 0.6, r.period), fill = r.fill; fill.w = (fill.full_w * into) / r.period; fill.vis = fill.w > 0.5;
        const fired = t + 0.6 >= r.period, a = V(RELOAD_X, r.y), b = V(RELOAD_HIT, r.y), fs = into / RELOAD_FLY;
        if (fired && fs < 1) { const xyh = arc(a, b, 0.05, fs); show(r.shot, xyh[0], xyh[1], H * 0.17, H * 0.17); r.shot.rot = xyh[2]; } else r.shot.vis = false;
        const t0 = t - into; trailAt(r.trail, (q) => arc(a, b, 0.05, q), t0, t0 + RELOAD_FLY, fired ? t : -1, H * 0.1, 0.5);
        puffAt(r.puff, RELOAD_X, r.y, H * 0.22, fired ? into : -1, 0.6); boomAt(r.boom, RELOAD_HIT, r.y, H * 0.13, fired ? into - RELOAD_FLY : -1, 0.6, t);
        if (fired) kick(into, RELOAD_FLY, 1.5, 0.25);
      }
    },
  };

  const EMP_FLY = 0.35, EMP_HIT = 1.45, EMP_BACK = 3.9, EMP_STRUCTS = [{ col: 4, at: V(0.58, 0.57) }, { col: 5, at: V(0.86, 0.57) }, { col: 7, at: V(0.72, 0.5) }];
  const empPower = (t) => { const since = t - EMP_HIT; if (since < 0) return 1; if (since < 0.45) return fmodPos(since * 14, 1) < 0.35 ? 1 : 0; if (t < EMP_BACK) return 0; if (t < EMP_BACK + 0.5) return fmodPos((t - EMP_BACK) * 12, 1) < 0.6 ? 1 : 0; return 1; };
  S.emp = {
    build() {
      land(0.4, THEIRS); nation(0.72, 0.72, 0.8); p.target = V(0.72, 0.58);
      p.silo = plate("Silo", SILO_COL, false, dark(MINE, 0.3), plateD()); at(p.silo, 0.15, 0.7);
      p.launch = [fx("Launch1", "smoke", 8), fx("Launch2", "smoke", 8)]; p.reticle = fx("Reticle", "reticle", 12, CYAN); p.trail = trail("Trail", 10, CYAN);
      p.missile = img("Missile", REN("mega"), 13); p.flash = fx("Flash", "glow", 15, CYAN); p.rings = []; for (let i = 1; i <= 3; i++) p.rings.push(fx("Pulse" + i, "ring", 17, CYAN));
      p.white = rect("Flash", CYAN, 21, 1); Object.assign(p.white, { x: -M, y: -M, w: W + 2 * M, h: H + 2 * M });
      p.targets = []; const d = plateD();
      EMP_STRUCTS.forEach((st, j) => { const pl = plate("Struct" + (j + 1), st.col, false, dark(p.theirs_col, 0.3), d); at(pl, st.at.x, st.at.y); p.targets.push({ plate: pl, spark: fx("Spark" + (j + 1), "spark", 18, CYAN), at: st.at }); });
      const fs = Math.max(8 * u, Math.min(12 * u, H * 0.1)); p.off_label = text("Offline", "OFFLINE 30s", fs, CYAN, 23, true); at(p.off_label, 0.72, 0.37);
      p.off_bg = rect("BarBg", INK, 9, 0.35); Object.assign(p.off_bg, { round: true, ay: 0.5, w: 0.22 * W, h: Math.max(4, H * 0.06) }); p.off_bg.x = 0.72 * W - p.off_bg.w * 0.5; p.off_bg.y = 0.42 * H;
      p.off_fill = rect("BarFill", CYAN, 10); Object.assign(p.off_fill, { round: true, ay: 0.5, x: p.off_bg.x, y: p.off_bg.y, h: p.off_bg.h, full_w: p.off_bg.w });
    },
    step(t) {
      const a = V(0.15, 0.62), b = p.target, lift = 0.46, path = (s) => arc(a, b, lift, s);
      for (let i = 1; i < 3; i++) puffAt(p.launch[i - 1], 0.15 + (i - 1.5) * 0.05, 0.7, H * 0.26, t - EMP_FLY + 0.05 * i, 1);
      const s = (t - EMP_FLY) / (EMP_HIT - EMP_FLY);
      if (s > 0 && s < 1) { const xyh = arc(a, b, lift, s), md = H * 0.3 * (1 + 0.2 * Math.sin(Math.PI * s)); show(p.missile, xyh[0], xyh[1], md * 0.64, md); p.missile.rot = xyh[2] + 90 - 12; } else p.missile.vis = false;
      trailAt(p.trail, path, EMP_FLY, EMP_HIT, t, H * 0.2, 1);
      if (t > 0.15 && t < EMP_HIT) { const pulse = 1 + 0.1 * Math.sin(t * 14); show(p.reticle, b.x, b.y, H * 0.5 * pulse, H * 0.5 * pulse, 0.1); p.reticle.rot = t * 40; } else p.reticle.vis = false;
      const since = t - EMP_HIT; p.white.a = since >= 0 && since < 0.25 ? 0.55 + 0.45 * (since / 0.25) : 1;
      if (since >= 0 && since < 0.4) show(p.flash, b.x, b.y, H * (0.8 + (1.4 * since) / 0.4), -1, 0.1 + (0.9 * since) / 0.4); else p.flash.vis = false;
      for (let j = 0; j < 3; j++) { const g = p.rings[j], k = (since - 0.18 * j) / 0.9; if (k >= 0 && k < 1) { const dd = H * (0.3 + 2.2 * (1 - (1 - k) ** 2)); show(g, b.x, b.y, dd, dd, 0.1 + 0.9 * k); } else g.vis = false; }
      kick(t, EMP_HIT, 2.5, 0.35);
      const power = empPower(t), normal = dark(p.theirs_col, 0.3), offc = [38, 42, 54], live = since >= 0 && t < EMP_BACK + 0.5;
      p.targets.forEach((tg, j) => {
        tg.plate.col = mixc(offc, normal, power); tg.plate.a = 0.35 * (1 - power); const sp = tg.spark;
        if (live && fmodPos(t * 9 + j * 0.37, 1) < 0.4 && (power < 1 || t < EMP_BACK)) { show(sp, tg.at.x + 0.03 * Math.sin(t * 53 + j), tg.at.y + 0.04 * Math.cos(t * 41 + j), H * 0.16, H * 0.16, 0.2); sp.rot = t * 220 + j * 60; } else sp.vis = false;
      });
      const lab = p.off_label, onK = ramp(t, EMP_HIT + 0.3, EMP_HIT + 0.6) * (1 - ramp(t, EMP_BACK, EMP_BACK + 0.4));
      lab.vis = onK > 0; fade(lab, 1 - onK); p.off_bg.vis = lab.vis; p.off_bg.a = 1 - 0.65 * onK;
      const fillk = 1 - clamp01((t - EMP_HIT) / (EMP_BACK - EMP_HIT)); p.off_fill.vis = lab.vis; p.off_fill.a = 1 - onK; p.off_fill.w = p.off_fill.full_w * fillk;
      troops(ENEMY_TROOPS);
    },
  };

  // ---- drawing
  function draw() {
    c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.clearRect(0, 0, W, H);
    if (hasMap) { // the ground, under the scene (it stays put when the scene shakes)
      const atlas = tex(MAPS_PATH); c2.fillStyle = `rgb(${NIGHT_GROUND})`; c2.fillRect(0, 0, W, H);
      if (atlas) { const fr = p.map_scene.frames[p.map_k || 0]; c2.imageSmoothingEnabled = false; c2.drawImage(atlas, fr[0] + p.map_rect[0], fr[1] + p.map_rect[1], p.map_rw, p.map_rh, 0, 0, W, H); c2.imageSmoothingEnabled = true; }
    }
    const plates = tex(PLATES), glyphs = tex(GLYPHS);
    for (const g of parts) {
      if (!g.vis) continue; const alpha = 1 - g.a;
      if (g.t === "img") {
        const im = tex(g.path); if (!im || alpha <= 0 || g.w <= 0 || g.h <= 0) continue;
        const reg = g.reg || [0, 0, im.naturalWidth, im.naturalHeight], src = g.col === WHITE || (g.col[0] === 255 && g.col[1] === 255 && g.col[2] === 255) ? im : tinted(im, g.col);
        c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.translate(g.x + off[0] - g.ax * g.w + g.w * 0.5, g.y + off[1] - g.ay * g.h + g.h * 0.5); c2.rotate((g.rot * Math.PI) / 180); c2.scale(g.flip ? -1 : 1, 1);
        c2.globalAlpha = alpha; c2.drawImage(src, reg[0], reg[1], reg[2], reg[3], -g.w / 2, -g.h / 2, g.w, g.h); c2.globalAlpha = 1;
      } else if (g.t === "rect") {
        if (alpha <= 0) continue; c2.setTransform(dpr, 0, 0, dpr, off[0] * dpr, off[1] * dpr); const rx = g.x - g.ax * g.w, ry = g.y - g.ay * g.h; c2.globalAlpha = alpha;
        if (g.round) { c2.fillStyle = `rgb(${g.col})`; c2.beginPath(); c2.roundRect ? c2.roundRect(rx, ry, g.w, g.h, Math.min(g.w, g.h) * 0.5) : c2.rect(rx, ry, g.w, g.h); c2.fill(); }
        else if (g.grad) { const gr = c2.createLinearGradient(0, ry, 0, ry + g.h); gr.addColorStop(0, `rgb(${g.grad[0]})`); gr.addColorStop(1, `rgb(${g.grad[1]})`); c2.fillStyle = gr; c2.fillRect(rx, ry, g.w, g.h); }
        else { c2.fillStyle = `rgb(${g.col})`; c2.fillRect(rx, ry, g.w, g.h); }
        c2.globalAlpha = 1;
      } else if (g.t === "ring_line") {
        c2.setTransform(dpr, 0, 0, dpr, off[0] * dpr, off[1] * dpr); c2.globalAlpha = alpha; c2.strokeStyle = `rgb(${g.col})`; c2.lineWidth = g.th; c2.beginPath(); c2.arc(g.x, g.y, g.w * 0.5, 0, Math.PI * 2); c2.stroke(); c2.globalAlpha = 1;
      } else if (g.t === "plate") {
        if (!plates) continue; const d = g.w, ci = g.col_i; c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.translate(g.x + off[0], g.y + off[1]); c2.rotate((g.rot * Math.PI) / 180); c2.globalAlpha = alpha;
        c2.drawImage(tinted(plates, dark(g.col, 0.55)), ci * SHAPE_CELL, 0, SHAPE_CELL, SHAPE_CELL, -d / 2, -d / 2, d, d);
        c2.drawImage(tinted(plates, g.col), ci * SHAPE_CELL, SHAPE_CELL, SHAPE_CELL, SHAPE_CELL, -d / 2, -d / 2, d, d);
        if (glyphs) { const gd = d * 0.62; c2.drawImage(glyphs, ci * GLYPH_CELL, 0, GLYPH_CELL, GLYPH_CELL, -gd / 2, -gd / 2, gd, gd); }
        c2.globalAlpha = 1;
      } else if (g.t === "text") {
        if (alpha <= 0 || !g.text) continue; c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.translate(g.x + off[0], g.y + off[1]); c2.rotate((g.rot * Math.PI) / 180); c2.scale(g.scale, g.scale);
        c2.font = `${g.bold ? 700 : 900} ${g.fs}px ${fontFam}`; c2.textAlign = "center"; c2.textBaseline = "middle"; c2.lineJoin = "round";
        c2.globalAlpha = 1 - g.sa; c2.strokeStyle = `rgb(${INK})`; c2.lineWidth = Math.ceil(g.stroke * 2); c2.strokeText(g.text, 0, 0);
        c2.globalAlpha = alpha; c2.fillStyle = `rgb(${g.col})`; c2.fillText(g.text, 0, 0); c2.globalAlpha = 1;
      }
    }
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  S[key].build(); parts.sort((a, b) => (a.z !== b.z ? a.z - b.z : a.i - b.i));
  function frame() {
    if (dead) return; if (canvas.isConnected !== false) { const now = performance.now() / 1000, t = fmodPos(now + phase, loop); shake = 0; S[key].step(t); off = shake > 0.3 ? [Math.sin(t * 91) * shake, Math.cos(t * 73) * shake] : [0, 0]; draw(); }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  return { canvas, get has_map() { return hasMap; }, destroy() { dead = true; cancelAnimationFrame(raf); canvas.remove(); }, _step: (t) => { shake = 0; S[key].step(t); draw(); } };
}
