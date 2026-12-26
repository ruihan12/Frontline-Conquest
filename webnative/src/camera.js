// Port of client/map/map_camera.gd (upstream MapCamera): the 2D map camera. Scale is CSS px per tile; the territory's
// view (device px per tile) is written from it every tick.
//   limits: min = the map fitted with a 0.9 margin, max = 44 px per tile at a 900 px tall view (scaled with its height)
//   zoom eases toward its target (ZOOM_TAU 70 ms) about an anchor map point that stays under the same screen point
//   drag: the map follows the pointer; let go and it coasts (velocity decays to 0.4% a second; none if the pointer
//   rested 90 ms before release; capped at 2.5 view widths a second)
//   clamp: zoomed in, the view stays on the map; zoomed out, the map centres (clamp_axis, from 75% of the view)
//   focus(u, v, scale, s): an eased glide; a long hop pulls back in the middle
const MAX_SCALE_900 = 44, FIT_MARGIN = 0.9, ZOOM_TAU = 0.07, INERTIA_DECAY = 0.004, INERTIA_HOLD_MS = 90, CENTRE_FROM = 0.75;

export function clampAxis(c, size, before, after) {
  const span = before + after; if (!isFinite(span)) return size * 0.5;
  const centre = (size - after + before) * 0.5, t = Math.max(0, Math.min(1, (span / size - CENTRE_FROM) / (1 - CENTRE_FROM)));
  const lo = centre * t, hi = Math.max(lo, size + (centre - size) * t);
  return Math.max(lo, Math.min(hi, c));
}
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) * 0.5);

/** terr: the territory (view {cx, cy, zoom, dpr}, canvas); W, H: map size */
export function createCamera(terr, W, H) {
  const view = terr.view; let vw = 1600, vh = 900;
  let shakeAmp = 0, shakeT = 0, shakeOff = [0, 0];
  let scale = 1, target = 1, dragging = false, lastDrag = 0, vel = [0, 0], anchor = null, focusJob = null;
  const now = () => performance.now();
  const cam = {
    get scale() { return scale; },
    viewport(w, h) { vw = Math.max(1, w); vh = Math.max(1, h); },
    viewportHeight() { return vh; },
    minScale() { return Math.min(vw / W, vh / H) * FIT_MARGIN; },
    maxScale() { return Math.max((MAX_SCALE_900 * Math.max(vh, 300)) / 900, cam.minScale() * 2); },
    clampScale(s) { return Math.max(cam.minScale(), Math.min(cam.maxScale(), s)); },
    /** the map point under a CSS point, held inside the map (globe_hit) */
    hit(x, y) { return [Math.max(0, Math.min(W, view.cx + (x - vw / 2) / scale)), Math.max(0, Math.min(H, view.cy + (y - vh / 2) / scale))]; },
    toScreen(u, v) { return [(u - view.cx) * scale + vw / 2, (v - view.cy) * scale + vh / 2]; },
    clamp() { view.cy = clampAxis(view.cy, H, vh / 2 / scale, vh / 2 / scale); view.cx = clampAxis(view.cx, W, vw / 2 / scale, vw / 2 / scale); },
    sync() { view.zoom = scale * (view.dpr || 1); },
    /** CUSTOM (owner 2026-12-26, "any window resize snaps the camera back to the whole world"): a resized window keeps the centre and zoom, clamped to what the new size allows (fit() recentred and zoomed out). */
    refit() { scale = cam.clampScale(scale); target = cam.clampScale(target); cam.clamp(); cam.sync(); },
    fit() { view.cx = W / 2; view.cy = H / 2; cam.halt(); scale = target = cam.minScale(); cam.clamp(); cam.sync(); }, // (set_map: the map fitted with its margin)
    beginDrag() { dragging = true; focusJob = null; anchor = null; vel = [0, 0]; },
    dragBy(dx, dy) {
      view.cx -= dx / scale; view.cy -= dy / scale; const t = now(), dt = Math.max((t - lastDrag) / 1000, 1 / 240);
      if (t - lastDrag < 100) { const v = [-dx / scale / dt, -dy / scale / dt]; vel = [vel[0] + (v[0] - vel[0]) * 0.5, vel[1] + (v[1] - vel[1]) * 0.5]; } else vel = [0, 0];
      lastDrag = t; cam.clamp(); cam.sync();
    },
    endDrag() {
      dragging = false; if (now() - lastDrag > INERTIA_HOLD_MS) vel = [0, 0];
      const cap = (2.5 * vw) / scale, l = Math.hypot(vel[0], vel[1]); if (l > cap) vel = [(vel[0] / l) * cap, (vel[1] / l) * cap];
    },
    /** main.gd _fx_shake_at / map shake: strength x 10 CSS px, only for a blast within 200 px of the screen */
    shakeAt(u, v, strength) { const [x, y] = cam.toScreen(u, v); if (x < -200 || y < -200 || x > vw + 200 || y > vh + 200) return; shakeAmp = Math.max(shakeAmp, strength * 10); },
    halt() { dragging = false; vel = [0, 0]; focusJob = null; target = scale; anchor = null; },
    /** pan by dir (unit vector) * amount view heights (keys) */
    pan(dx, dy, amount) { focusJob = null; view.cx += (dx * amount * vh) / scale; view.cy += (dy * amount * vh) / scale; cam.clamp(); cam.sync(); },
    /** zoom by factor, easing; with a map point anchor, that point stays under its screen point */
    zoomBy(f, at) { if (f <= 0) return; focusJob = null; target = cam.clampScale(target * f); if (at) { anchor = { map: at, screen: cam.toScreen(at[0], at[1]) }; } else anchor = null; },
    focus(u, v, toScale = 0, dur = 0.8) { const s1 = toScale > 0 ? cam.clampScale(toScale) : scale; focusJob = { from: [view.cx, view.cy, scale], to: [u, v, s1], dur: Math.max(dur, 0.01), t: 0 }; vel = [0, 0]; anchor = null; target = s1; },
    /** is_moving: gliding, or coasting faster than pxPerS CSS px a second */ moving(pxPerS = 4) { if (focusJob) return true; if (dragging) return false; return Math.hypot(vel[0], vel[1]) * scale > pxPerS; },
    tick(dt) {
      view.cx -= shakeOff[0]; view.cy -= shakeOff[1]; shakeOff = [0, 0]; // (the shake is drawn on top, never kept)
      scale = cam.clampScale(scale); target = cam.clampScale(target);
      if (focusJob) {
        const j = focusJob; j.t += dt / j.dur; const t = easeInOut(Math.min(j.t, 1)), a = j.from, b = j.to;
        view.cx = a[0] + (b[0] - a[0]) * t; view.cy = a[1] + (b[1] - a[1]) * t;
        let ls = Math.log(a[2]) + (Math.log(b[2]) - Math.log(a[2])) * t; const bump = Math.max(0, Math.min(0.6, ((Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1])) * a[2]) / (vw * 3)));
        ls -= bump * Math.sin(t * Math.PI); scale = cam.clampScale(Math.exp(ls)); target = scale;
        if (j.t >= 1) { focusJob = null; scale = target = cam.clampScale(b[2]); }
      } else if (Math.abs(target - scale) > 1e-4 * scale) {
        const k = 1 - Math.exp(-dt / ZOOM_TAU); scale = Math.exp(Math.log(scale) + (Math.log(target) - Math.log(scale)) * k); if (Math.abs(target - scale) <= 1e-4 * scale) scale = target;
        if (anchor) { view.cx = anchor.map[0] - (anchor.screen[0] - vw / 2) / scale; view.cy = anchor.map[1] - (anchor.screen[1] - vh / 2) / scale; }
      } else anchor = null;
      if (!dragging && !focusJob && Math.hypot(vel[0], vel[1]) > 1e-3) { view.cx += vel[0] * dt; view.cy += vel[1] * dt; const d = Math.pow(INERTIA_DECAY, dt); vel = [vel[0] * d, vel[1] * d]; if (Math.hypot(vel[0], vel[1]) * scale < 4) vel = [0, 0]; }
      cam.clamp();
      if (shakeAmp > 0.05) { shakeT += dt * 42; shakeAmp = Math.max(0, shakeAmp - shakeAmp * 14 * dt - 4 * dt); shakeOff = [(Math.sin(shakeT * 1.9 + 0.5) * shakeAmp) / scale, (Math.cos(shakeT * 2.5) * shakeAmp) / scale]; view.cx += shakeOff[0]; view.cy += shakeOff[1]; } else shakeAmp = 0;
      cam.sync();
    },
  };
  return cam;
}
