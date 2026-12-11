// Port of client/ui/radial_menu.gd (RadialMenu.luau): the ring menu (hold on touch, right-click on desktop): segments with an
// icon and label, disabled ones dimmed with the reason in the caption, sub-rings (the centre goes back), a title pill above
// and a caption pill below. A press-slide-release picks in one move. Drawn on a canvas over the HUD (logical px).
import { T, css, iconUrl, fmtCost, fmtTroops, measure } from "./theme.js";

const SLIDE_PICK_PX = 30, SEG_GAP = 3, TAU = Math.PI * 2;
const easeBack = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const rgba = (c, a) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

export function createRadialMenu(ctx, parent) {
  const cv = document.createElement("canvas"); Object.assign(cv.style, { position: "absolute", left: 0, top: 0, display: "none", pointerEvents: "none", zIndex: 40, touchAction: "none" }); parent.append(cv);
  const g = cv.getContext("2d");
  const icons = {}; const iconImg = (n) => { if (!(n in icons)) { const im = new Image(); im.src = iconUrl(n) || iconUrl("info"); icons[n] = im; } return icons[n]; };
  const tint = document.createElement("canvas"), tg = tint.getContext("2d");
  const rm = { tile: -1, center: [0, 0], items: [], title: "", title_color: T.TEXT, is_open: false, bottom_limit: null, r_in: 44, r_out: 116, picked: null, closed: null };
  let root = [], inSub = false, stack = [], subTitle = "", hover = -1, centerHover = false, anim = 0, closing = false, sawPress = false, pressPos = [0, 0], slid = false, openAt = 0, dirty = true;
  const local = (e) => ctx.to_ui(e.clientX, e.clientY);
  function size() { const dpr = (window.devicePixelRatio || 1) * ctx.ui_scale; cv.width = Math.round(ctx.vp.x * dpr); cv.height = Math.round(ctx.vp.y * dpr); cv.style.width = ctx.vp.x + "px"; cv.style.height = ctx.vp.y + "px"; rm.dpr = dpr; }
  Object.assign(rm, {
    open_at(t, pos, its, titleText, titleCol) {
      rm.tile = t; root = its; rm.items = its; inSub = false; stack = []; rm.title = titleText; rm.title_color = titleCol || T.TEXT;
      rm.r_in = ctx.touch ? 50 : 44; rm.r_out = ctx.touch ? 128 : 116; if (ctx.compact) { rm.r_in = 44; rm.r_out = 112; }
      let area = ctx.clear_rect();
      if (rm.bottom_limit) { const b = rm.bottom_limit(); if (b > area.y + 200 && b < area.y + area.h) area = { x: area.x, y: area.y, w: area.w, h: b - 4 - area.y }; }
      const fit = (area.h - 34 - 40) / 2; if (rm.r_out > fit) { rm.r_in = Math.max(34, (rm.r_in * fit) / rm.r_out); rm.r_out = Math.max(80, fit); }
      const m = rm.r_out + 12, loY = area.y + rm.r_out + 34;
      rm.center = [Math.min(Math.max(pos[0], area.x + m), Math.max(area.x + m, area.x + area.w - m)), Math.min(Math.max(pos[1], loY), Math.max(loY, area.y + area.h - rm.r_out - 40))];
      rm.is_open = true; closing = false; sawPress = false; pressPos = pos; slid = false; hover = -1; anim = 0; openAt = performance.now();
      size(); cv.style.display = ""; cv.style.pointerEvents = "auto"; ctx.sfx("open", -6); dirty = true;
    },
    close(emit = true) { if (!rm.is_open) return; rm.is_open = false; closing = true; cv.style.pointerEvents = "none"; if (emit && rm.closed) rm.closed(); },
    update(dt) {
      if (closing) { anim = Math.max(0, anim - dt * 7); if (anim <= 0) { closing = false; cv.style.display = "none"; } dirty = true; }
      else if (rm.is_open && anim < 1) { anim = Math.min(1, anim + dt * 6); dirty = true; }
      if (dirty && cv.style.display !== "none") { dirty = false; draw(); }
    },
  });
  function enterSub(it) { if (inSub) stack.push({ items: rm.items, title: subTitle }); rm.items = (it.sub || []).slice(); inSub = true; subTitle = String(it.label || ""); hover = -1; anim = 0.35; ctx.sfx("click", -4); dirty = true; }
  function back() { if (stack.length) { const p = stack.pop(); rm.items = p.items; subTitle = p.title; } else { rm.items = root; inSub = false; } hover = -1; anim = 0.35; ctx.sfx("click", -6); dirty = true; }
  function indexAt(p) {
    const dx = p[0] - rm.center[0], dy = p[1] - rm.center[1], r = Math.hypot(dx, dy); centerHover = r < rm.r_in - 4; const n = rm.items.length;
    if (r < rm.r_in - 4 || r > rm.r_out + 18 || !n) return -1;
    const span = TAU / n, a = (((Math.atan2(dy, dx) + Math.PI / 2 + span / 2) % TAU) + TAU) % TAU; return Math.min(n - 1, Math.max(0, Math.floor(a / span)));
  }
  const setHover = (i) => { if (i !== hover && i >= 0) ctx.sfx("hover", -12); hover = i; dirty = true; };
  const pick = (it) => { const id = String(it.id || ""), t = rm.tile; rm.close(false); rm.picked && rm.picked(id, t); };
  function press(p, right) {
    if (!rm.is_open) return; sawPress = true;
    if (right) { inSub ? back() : rm.close(); return; }
    const i = indexAt(p); hover = i;
    if (i < 0) { centerHover && inSub ? back() : rm.close(); return; }
    const it = rm.items[i]; if (!it.ok) { ctx.sfx("deny", -4); dirty = true; return; }
    if (it.sub) return enterSub(it); pick(it);
  }
  function releaseAt(p) { sawPress = true; if (!slid) return; const i = indexAt(p); if (i < 0) return; const it = rm.items[i]; if (it.ok && !it.sub) pick(it); else if (it.sub && it.ok) enterSub(it); }
  cv.addEventListener("contextmenu", (e) => e.preventDefault());
  cv.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); if (e.button === 2) { if (sawPress || performance.now() - openAt > 250) press(local(e), true); } else press(local(e), false); });
  // the release of the press that opened the menu arrives here (the map's pointer is still down) or on the window
  const onUp = (e) => { if (!rm.is_open || sawPress || e.button !== 0) return; releaseAt(local(e)); };
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointermove", (e) => { if (!rm.is_open) return; const p = local(e); if (!sawPress && Math.hypot(p[0] - pressPos[0], p[1] - pressPos[1]) > SLIDE_PICK_PX) slid = true; setHover(indexAt(p)); });
  function sector(ri, ro, rad, span) {
    const a0 = rad - Math.PI / 2 - span / 2, a1 = a0 + span, gi = SEG_GAP / 2 / Math.max(ri, 1), go = SEG_GAP / 2 / Math.max(ro, 1), steps = Math.max(4, Math.ceil(span / 0.08));
    g.beginPath();
    for (let k = 0; k <= steps; k++) { const a = a0 + go + (a1 - go - (a0 + go)) * (k / steps); g.lineTo(Math.cos(a) * ro, Math.sin(a) * ro); }
    for (let k = 0; k <= steps; k++) { const a = a1 - gi + (a0 + gi - (a1 - gi)) * (k / steps); g.lineTo(Math.cos(a) * ri, Math.sin(a) * ri); }
    g.closePath();
  }
  function drawIcon(name, x, y, s, col, a) {
    const im = iconImg(name); if (!im.complete || !im.naturalWidth) { im.onload = () => (dirty = true); return; }
    const px = Math.ceil(s * rm.dpr); tint.width = tint.height = px; tg.clearRect(0, 0, px, px); tg.globalCompositeOperation = "source-over"; tg.drawImage(im, 0, 0, px, px); tg.globalCompositeOperation = "source-in"; tg.fillStyle = rgba(col, a); tg.fillRect(0, 0, px, px);
    g.drawImage(tint, x, y, s, s);
  }
  function pill(cx, cy, text, col, a, fs, w8) {
    if (!text || a <= 0) return; const w = measure(text, fs, w8) + 22, hh = fs + 12, x = cx - w / 2, y = cy - hh / 2;
    g.fillStyle = `rgba(10,14,28,${a})`; g.strokeStyle = `rgba(255,255,255,${0.12 * a})`; g.lineWidth = 1; g.beginPath(); g.roundRect(x, y, w, hh, hh / 2); g.fill(); g.stroke();
    g.fillStyle = rgba(col, a); g.font = `${w8} ${fs}px Rubik, system-ui`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, cx, cy + 0.5);
  }
  function draw() {
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); if (anim <= 0) return;
    const e = easeBack(anim), s = 0.72 + 0.28 * e, alpha = Math.min(1, Math.max(0, anim * 1.6)), [cx, cy] = rm.center, ri = rm.r_in, ro = rm.r_out, n = rm.items.length, span = TAU / Math.max(n, 1);
    g.setTransform(rm.dpr * s, 0, 0, rm.dpr * s, rm.dpr * cx, rm.dpr * cy);
    g.fillStyle = `rgba(0,3,10,${0.36 * alpha})`; g.beginPath(); g.arc(0, 0, ro + 36, 0, TAU); g.fill();
    for (let i = 0; i < n; i++) {
      const it = rm.items[i], ok = it.ok === true, danger = it.danger === true, hov = i === hover;
      let fill = [0.06, 0.085, 0.17], edgeA = 0.12, icol = T.TEXT, icolA = 1;
      if (danger && ok) icol = [1, 0.8, 0.8, 1];
      if (!ok) { fill = [0.05, 0.065, 0.12]; icol = T.TEXT; icolA = 0.28; }
      if (hov && ok) { fill = danger ? T.RED : T.AMBER; edgeA = 0.5; icol = danger ? [1, 1, 1, 1] : T.INK; } else if (hov) fill = [0.12, 0.13, 0.2];
      const ro2 = ro + (hov && ok ? 6 : 0), rad = i * span;
      if (n === 1) { g.fillStyle = rgba(fill, alpha); g.beginPath(); g.arc(0, 0, ro2, 0, TAU); g.arc(0, 0, ri, 0, TAU, true); g.fill(); g.strokeStyle = `rgba(255,255,255,${edgeA * alpha})`; g.lineWidth = 1; g.beginPath(); g.arc(0, 0, ro2, 0, TAU); g.stroke(); g.beginPath(); g.arc(0, 0, ri, 0, TAU); g.stroke(); }
      else { sector(ri, ro2, rad, span); g.fillStyle = rgba(fill, alpha); g.fill(); g.strokeStyle = `rgba(255,255,255,${edgeA * alpha})`; g.lineWidth = 1; g.stroke(); }
      const mid = rad - Math.PI / 2, rmid = (ri + ro2) / 2, ix = Math.cos(mid) * (rmid - 5), iy = Math.sin(mid) * (rmid - 5);
      drawIcon(String(it.icon || "info"), ix - 12, iy - 17, 24, icol, icolA * alpha);
      g.fillStyle = rgba(icol, icolA * alpha * (ok ? 0.95 : 1)); g.font = "600 11px Rubik, system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(it.label || ""), ix, iy + 15.5, 90);
    }
    g.fillStyle = `rgba(5,8,18,${0.55 * alpha})`; g.beginPath(); g.arc(0, 0, ri - 1, 0, TAU); g.fill();
    const cr = ri - 8, cc = centerHover ? [0.14, 0.18, 0.3] : [0.09, 0.12, 0.22];
    g.fillStyle = rgba(cc, alpha); g.beginPath(); g.arc(0, 0, cr, 0, TAU); g.fill(); g.strokeStyle = `rgba(255,255,255,${0.16 * alpha})`; g.stroke();
    drawIcon(inSub ? "retreat" : "close", -8, -8, 16, T.TEXT_2, alpha);
    g.setTransform(rm.dpr, 0, 0, rm.dpr, 0, 0);
    pill(cx, cy - ro * s - 16, inSub ? subTitle.toUpperCase() : rm.title, inSub ? T.TEXT : rm.title_color, alpha, 13, 800);
    let capText = "", capCol = T.TEXT;
    if (hover >= 0 && hover < n) {
      const it = rm.items[hover], cap = String(it.label || ""), pct = Math.round(ctx.ratio * 100); let sub = "", subCol = T.TEXT_2;
      if (!it.ok) { sub = String(it.reason || ""); subCol = [1, 0.6, 0.62, 1]; }
      else if (it.cost != null) { sub = fmtCost(it.cost) + " gold"; subCol = T.GOLD; }
      else if (it.note != null) sub = String(it.note);
      else if (it.id === "donate" && it.troops != null) sub = it.capped ? `${fmtTroops(it.troops)} troops (fills their cap)` : `${fmtTroops(it.troops)} troops (${pct}%)`;
      else if (it.id === "attack" || it.id === "boat" || it.id === "donate") sub = `${fmtTroops(ctx.troops_for_ratio())} troops (${pct}%)`;
      capText = sub ? cap + "  ·  " + sub : cap; capCol = sub ? subCol : T.TEXT;
    }
    pill(cx, cy + ro * s + 26, capText, capCol, alpha, 12, 600);
  }
  return rm;
}
