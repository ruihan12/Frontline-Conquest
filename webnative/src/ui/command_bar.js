// Port of client/ui/command_bar.gd + build_button.gd + ratio_slider.gd + shop_slot.gd + tray_fit.gd (CommandBar.luau and
// friends): the bottom bar: nation chip, troops (cap, growth, fill), the Attack ratio stops, gold (income) and the ten
// build / nuke slots, the unlocked Arsenal slots and the gold SHOP slot. Three flows: one row (wide desktop), two rows
// (laptop / tablet) and the phone strip (numbers, a short Attack bar and a Build toggle; the slots in a tray).
import { T, css, lerp, h, label, caption, icon, setIcon, glass, swatch, show, fmtTroops, fmtNum, fmtCost, fmtPct, fmtRate, fmtTime, ownerUiColor, measure, commas, iconUrl } from "./theme.js";
import { fillBar, countLabel } from "./widgets.js";
import { ACTIONS, HOTKEYS, ARSENAL, ARSENAL_HOTKEYS, ARSENAL_ITEMS, SHORT, TITLES, isNuke, arsenalItem, troopRateText, troopRateRising, reinforceTroops, BUILD_ID } from "./rules.js";
import { RATIO_STOPS, TICK_RATE } from "./ctx.js";

const WIDE = 0, STACKED = 1, COMPACT = 2, SHOP_W = 58, STOP_TOUCH_W = 38;
const tw = (t, s, w) => Math.ceil(measure(t, s, w));
// TrayFit
const TF = { SLOT_MAX: 60, SLOT_MIN: 54, SEP: 8, SEP_TIGHT: 5, CHROME: 33, SHOP_W: 72 };
const shopWidth = (n) => (n > 0 ? TF.SHOP_W : 0);
const need = (slots, w, sep, shop) => slots * (w + sep) + shop + sep + TF.CHROME;
function trayFit(avail, slots, locked) {
  const want = shopWidth(locked); let w = TF.SLOT_MAX, sep = TF.SEP, shop = Math.max(want, w);
  if (need(slots, w, sep, shop) <= avail) return { slot_w: w, sep, shop_w: shop, two_rows: false };
  sep = TF.SEP_TIGHT; while (w > TF.SLOT_MIN && need(slots, w, sep, Math.max(want, w)) > avail) w--;
  shop = Math.max(want, w); if (need(slots, w, sep, shop) > avail) shop = Math.max(w, Math.floor(avail - need(slots, w, sep, 0)));
  if (need(slots, w, sep, shop) > avail) return { slot_w: TF.SLOT_MAX, sep: TF.SEP, shop_w: Math.max(want, TF.SLOT_MAX), two_rows: true };
  return { slot_w: w, sep, shop_w: shop, two_rows: false };
}
export const ratioStopIndex = (r, max = 1) => { let best = 0, bd = Infinity; RATIO_STOPS.forEach((s, i) => { if (s <= max + 1e-6) { const d = Math.abs(s - r); if (d < bd) { bd = d; best = i; } } }); return best; };

/** one slot (BuildButton): icon, cost, hotkey badge, owned count, a clear disabled state; stays clickable to explain why */
function buildButton(ctx, kind, hotkey, onChosen) {
  const el = h("div", { style: "position:relative;flex:0 0 auto;width:54px;height:60px;border-radius:10px;cursor:pointer;pointer-events:auto;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.035)" });
  const ic = icon(kind, 24, T.TEXT); ic.style.cssText += ";position:absolute;left:50%;transform:translate(-50%,-50%)";
  const cost = h("span", { style: "position:absolute;left:0;right:0;text-align:center;font-weight:700;font-size:11px;white-space:nowrap" });
  const lock = icon("lock", 12, T.GOLD); lock.style.cssText += ";position:absolute;left:50%;margin-left:-6px;display:none";
  const name = h("span", { style: "position:absolute;left:0;right:0;top:30px;text-align:center;font-weight:600;font-size:12px;display:none;white-space:nowrap" });
  const hk = h("span", { style: `position:absolute;left:6px;top:3px;font-weight:600;font-size:9px;color:${css(T.TEXT_3, 0.9)}` });
  const own = h("span", { style: `position:absolute;right:5px;top:3px;font-weight:600;font-size:9px;color:${css(T.TEXT_2, 0.9)}` });
  el.append(ic, lock, cost, name, hk, own);
  const b = { el, kind, hotkey, active: false, av: { ok: false, locked: true, reason: "", cost: 0, arsenal: null }, owned: -1, hover: false, down: false, flash: 0, showName: false, slotW: 0, compact: false, _key: "" };
  b._ic = ic; b._cost = cost;
  let hintTimer = 0, longT = 0, long = false;
  el.addEventListener("pointerenter", (e) => { if (e.pointerType === "touch") return; b.hover = true; b.paint(); clearTimeout(hintTimer); hintTimer = setTimeout(() => { if (b.hover) ctx.show_hint(el, b.hint_spec()); }, 280); });
  el.addEventListener("pointerleave", () => { b.hover = false; b.down = false; clearTimeout(hintTimer); clearTimeout(longT); b.paint(); ctx.hide_hint(el); });
  el.addEventListener("pointerdown", (e) => { e.stopPropagation(); b.down = true; b.paint(); long = false; if (ctx.touch) { clearTimeout(longT); longT = setTimeout(() => { if (b.down) { long = true; ctx.show_hint(el, b.hint_spec(), true); } }, 450); } });
  el.addEventListener("pointerup", () => { b.down = false; clearTimeout(longT); b.paint(); });
  el.addEventListener("click", (e) => { e.stopPropagation(); if (long) { long = false; return; } ctx.hide_hint(el); onChosen(kind); });
  b.set_active = (on) => { b.active = on; b.paint(); };
  b.set_compact = (on, touch) => { b.compact = on; b.showName = on && touch; let w = on ? 46 : 54, hh = on ? 46 : 60; if (touch && !on) { w = 56; hh = 62; } if (b.showName) { w = b.slotW > 0 ? b.slotW : 60; hh = 64; } el.style.width = w + "px"; el.style.height = hh + "px"; const ip = on ? 20 : 24; ic.style.width = ic.style.height = ip + "px"; b._key = ""; b.paint(); };
  b.set_slot_width = (w) => { if (w === b.slotW) return; b.slotW = w; if (b.showName) el.style.width = (w > 0 ? w : 60) + "px"; else if (!b.compact) el.style.width = (w > 0 ? w : ctx.touch ? 56 : 54) + "px"; };
  b.refresh = () => {
    const av = ctx.rules.availability(kind), o = ctx.rules.owned(kind);
    if (av.ok !== b.av.ok || av.locked !== b.av.locked || av.cost !== b.av.cost || av.arsenal !== b.av.arsenal || o !== b.owned || av.reason !== b.av.reason) { b.av = av; b.owned = o; b.paint(); }
  };
  b.deny = () => { b.flash = 1; el.animate([{ transform: "translateX(0)" }, { transform: "translateX(-3px)" }, { transform: "translateX(3px)" }, { transform: "translateX(0)" }], { duration: 150 }); const t0 = performance.now(); const f = () => { b.flash = Math.max(0, 1 - (performance.now() - t0) / 400); b.paint(); if (b.flash > 0) requestAnimationFrame(f); }; requestAnimationFrame(f); };
  b.paint = () => {
    const ok = b.av.ok, locked = b.av.locked, arsLocked = b.av.arsenal != null, nuke = isNuke(kind);
    let bg = [1, 1, 1, 0.035], border = [1, 1, 1, 0.07];
    if (arsLocked) { bg = [...T.GOLD.slice(0, 3), 0.05]; border = [...T.GOLD.slice(0, 3), 0.28]; }
    if (nuke && ok) { bg = [...T.RED.slice(0, 3), 0.07]; border = [...T.RED.slice(0, 3), 0.22]; }
    if (b.hover) { bg = nuke ? [...T.RED.slice(0, 3), 0.16] : [1, 1, 1, 0.1]; border = T.LINE_2; }
    if (b.hover && b.down) bg = [1, 1, 1, 0.05];
    if (b.active) { bg = [...T.AMBER.slice(0, 3), 0.2]; border = T.AMBER; }
    if (b.flash > 0) { bg = lerp(bg, [...T.RED.slice(0, 3), 0.35], b.flash); border = lerp(border, T.RED, b.flash); }
    el.style.background = css(bg); el.style.borderColor = css(border);
    let icol = nuke ? [1, 0.86, 0.84, 1] : T.TEXT; if (!ok) icol = [icol[0], icol[1], icol[2], arsLocked ? 0.55 : locked ? 0.2 : 0.5]; if (b.active) icol = T.AMBER_HI;
    ic.style.background = css(icol);
    const H = parseFloat(el.style.height) || 60;
    const cy = b.showName ? 17 : H * (H < 50 ? 0.4 : 0.42); ic.style.top = cy + "px";
    const c = b.av.cost; let ctext = c > 0 ? fmtCost(c) : c === 0 ? "FREE" : "-";
    let ccol = T.GOLD; if (locked) ccol = [...T.TEXT_3.slice(0, 3), 0.8]; else if (!ok) ccol = [...T.RED.slice(0, 3), 0.95];
    lock.style.display = arsLocked ? "" : "none"; if (arsLocked) { ctext = ""; lock.style.top = Math.floor(H - (H < 50 ? 4 : 6)) - 12 + "px"; }
    cost.textContent = ctext; cost.style.color = css(ccol); cost.style.top = H - (H < 50 ? 5 : 7) - 11 + "px";
    name.style.display = b.showName ? "" : "none"; if (b.showName) { name.textContent = SHORT[kind] || kind; name.style.color = css(T.TEXT, ok ? 0.9 : locked ? 0.45 : 0.7); }
    hk.textContent = !ctx.touch && b.hotkey ? b.hotkey : "";
    own.textContent = b.owned > 0 && !nuke ? "×" + b.owned : "";
  };
  b.is_available = () => b.av.ok;
  b.reason = () => b.av.reason;
  b.hint_spec = () => {
    const c = b.av.cost, nuke = isNuke(kind); let rows = [["Cost", c > 0 ? fmtCost(c) + " gold" : "Free", T.GOLD]];
    if (kind === "reinforce") { const o = ctx.my(); rows.push(["Brings", fmtTroops(o ? reinforceTroops(o.troops, o.max_troops) : 0) + " troops", T.TEXT]); }
    else if (!nuke) rows.push(["Owned", String(Math.max(0, b.owned)), T.TEXT]);
    else { rows.push(["Blast radius", ctx.rules.blast_text(kind), T.TEXT]); if (ctx.icbm && [7, 8, 9, 11, 12].includes(BUILD_ID[kind])) rows.push(["ICBM", "20% chance to evade SAMs", T.AMBER]); }
    const item = arsenalItem(kind); if (b.av.arsenal != null && item) { rows = []; if (item.stars != null) rows.push(["Unlock", commas(item.stars) + " Stars", T.GOLD]); }
    const spec = { title: TITLES[kind] || kind, badge: !ctx.touch ? b.hotkey : "", badge_color: T.TEXT_2, body: ctx.rules.blurb(kind), rows };
    if (b.av.arsenal != null) Object.assign(spec, { hint: "Locked: " + (ctx.touch ? "tap" : "click") + " to unlock it in the Arsenal", hint_color: T.GOLD, hint_icon: "lock" });
    else if (b.av.ok) Object.assign(spec, { hint: kind === "reinforce" ? "Click to call them in" : nuke ? "Click, then pick a target" : "Click, then choose a spot on your land", hint_color: T.CYAN, hint_icon: "target" });
    else Object.assign(spec, { hint: b.av.reason, hint_color: T.RED, hint_icon: "info" });
    return spec;
  };
  b.paint();
  return b;
}

/** port-only ICBM toggle (IcbmSlot), drawn like a build slot in the nuke group */
function icbmSlot(ctx) {
  const b = buildButton(ctx, "icbm", "I", () => { ctx.set_icbm(!ctx.icbm); b.refresh(); });
  b.refresh = () => b.paint();
  const basePaint = b.paint;
  b.paint = () => {
    basePaint(); const on = !!ctx.icbm, el = b.el;
    el.style.background = css(on ? [...T.AMBER.slice(0, 3), 0.2] : b.hover ? [...T.RED.slice(0, 3), 0.16] : [...T.RED.slice(0, 3), 0.07]);
    el.style.borderColor = css(on ? T.AMBER : b.hover ? T.LINE_2 : [...T.RED.slice(0, 3), 0.22]);
    const ic = b._ic, cost = b._cost; ic.style.background = css(on ? T.AMBER_HI : [1, 0.86, 0.84, 1]); cost.textContent = on ? "ON" : "+10%"; cost.style.color = css(on ? T.AMBER_HI : T.GOLD);
  };
  b.hint_spec = () => ({ title: "ICBM mode", badge: "I", badge_color: T.TEXT_2, body: "Each bomb you launch has a 20% chance to evade SAMs, flies 20% faster, and its silo reloads 20% sooner.", rows: [["Cost", "+10% per launch", T.GOLD], ["SAMs", "20% chance to evade SAMs", T.AMBER], ["Flight", "+20% speed, -20% silo cooldown", T.AMBER]], hint: ctx.icbm ? "On" : "Click to switch on", hint_color: ctx.icbm ? T.AMBER : T.CYAN, hint_icon: "target" });
  ctx.on("icbm", () => b.paint());
  setIcon(b._ic, "target");
  b.paint();
  return b;
}

/** the Attack bar (RatioSlider): five stops, tap or drag; the wheel steps one stop */
function ratioSlider(ctx) {
  const el = h("div", { style: "position:relative;width:170px;height:26px;pointer-events:auto;cursor:pointer;touch-action:none" });
  const track = h("div", { style: "position:absolute;left:0;right:0;border-radius:10px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12)" });
  const glowE = h("div", { style: `position:absolute;border-radius:10px;background:${css(T.AMBER, 0.3)};display:none` });
  const thumb = h("div", { style: `position:absolute;border-radius:8px;background:${css(T.AMBER)}` });
  const stopsE = h("div", { style: "position:absolute;left:0;right:0;display:flex" });
  el.append(track, glowE, thumb, stopsE);
  const labels = RATIO_STOPS.map((r) => { const l = h("span", { style: "flex:1 1 0;text-align:center;font-weight:700;white-space:nowrap", text: Math.round(r * 100) + "%" }); stopsE.append(l); return l; });
  const sl = { el, track_height: 26, font_size: 12, shown: ratioStopIndex(ctx.ratio, ctx.ratio_max), drag: false, hover: -1 };
  const stopAt = (x) => Math.max(0, Math.min(RATIO_STOPS.length - 1, Math.floor((x / Math.max(el.clientWidth, 1)) * RATIO_STOPS.length)));
  const localX = (e) => { const r = el.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * el.clientWidth; };
  el.addEventListener("pointerdown", (e) => { e.stopPropagation(); sl.drag = true; el.setPointerCapture(e.pointerId); ctx.set_ratio(RATIO_STOPS[stopAt(localX(e))]); ctx.sfx("click", -10); sl.paint(); });
  el.addEventListener("pointermove", (e) => { const i = stopAt(localX(e)); if (sl.drag) { const before = ctx.ratio; ctx.set_ratio(RATIO_STOPS[i]); if (ctx.ratio !== before) ctx.sfx("click", -14); } if (i !== sl.hover) { sl.hover = i; sl.paint(); } });
  el.addEventListener("pointerup", () => { sl.drag = false; sl.paint(); });
  el.addEventListener("pointerleave", () => { sl.hover = -1; sl.paint(); });
  el.addEventListener("wheel", (e) => { e.preventDefault(); e.stopPropagation(); const i = ratioStopIndex(ctx.ratio, ctx.ratio_max) + (e.deltaY < 0 ? 1 : -1); ctx.set_ratio(RATIO_STOPS[Math.max(0, Math.min(RATIO_STOPS.length - 1, i))]); }, { passive: false });
  el.addEventListener("click", (e) => e.stopPropagation());
  sl.update = (dt) => { const target = ratioStopIndex(ctx.ratio, ctx.ratio_max); if (sl.shown !== target) { sl.shown += (target - sl.shown) * (1 - Math.exp(-dt * 24)); if (Math.abs(sl.shown - target) < 0.004) sl.shown = target; sl.paint(); } };
  sl.paint = () => {
    const H = el.clientHeight || parseFloat(el.style.height) || 26, W = el.clientWidth || parseFloat(el.style.width) || 170, th = Math.min(sl.track_height, H), ty = (H - th) / 2, n = RATIO_STOPS.length, cw = W / n, radius = Math.min(th / 2, 10), inset = 2;
    Object.assign(track.style, { top: ty + "px", height: th + "px", borderRadius: radius + "px" });
    const x = sl.shown * cw + inset;
    Object.assign(thumb.style, { left: x + "px", top: ty + inset + "px", width: cw - inset * 2 + "px", height: th - inset * 2 + "px", borderRadius: radius - inset + "px", background: css(sl.drag ? T.AMBER_HI : T.AMBER) });
    glowE.style.display = sl.drag ? "" : "none"; Object.assign(glowE.style, { left: x - 2 + "px", top: ty + inset - 2 + "px", width: cw - inset * 2 + 4 + "px", height: th - inset * 2 + 4 + "px", borderRadius: radius - inset + 2 + "px" });
    Object.assign(stopsE.style, { top: ty + "px", height: th + "px", lineHeight: th + "px" });
    const at = ratioStopIndex(ctx.ratio, ctx.ratio_max), top = ctx.ratio_max + 1e-6;
    labels.forEach((l, i) => { const on = i === at, locked = RATIO_STOPS[i] > top; l.style.fontSize = sl.font_size + "px"; l.style.fontWeight = on ? 800 : 700; l.style.color = css(on ? T.INK : locked ? [...T.TEXT_3.slice(0, 3), 0.4] : i === sl.hover ? T.TEXT : T.TEXT_2); });
  };
  sl.setSize = (w, hh) => { el.style.width = w + "px"; el.style.height = hh + "px"; sl.paint(); };
  sl.stop_rect = (ratio) => { const i = RATIO_STOPS.findIndex((s) => Math.abs(s - ratio) < 1e-6); if (i < 0) return null; const r = el.getBoundingClientRect(); return { x: r.left + (i * r.width) / RATIO_STOPS.length, y: r.top, w: r.width / RATIO_STOPS.length, h: r.height }; };
  ctx.on("ratio", () => sl.paint());
  return sl;
}

/** the gold SHOP slot (ShopSlot): cycles the items not yet unlocked, a sheen, a red count badge and a wiggle until pressed */
function shopSlot(ctx, onWanted) {
  const CYCLE_S = 2.4, FADE_S = 0.3, SHINE_S = 3.2, WIGGLE_S = 6.4, CAPTION_H = 17;
  const cv = h("canvas", { style: "display:block;cursor:pointer;pointer-events:auto;flex:0 0 auto" });
  const g = cv.getContext("2d");
  const sh = { el: cv, items: [], nLocked: 0, sig: "?", seen: localStorage.getItem("fcui.shopSeen") === "1", t: 0, scale: 1, hover: false, w: 58, h: 60 };
  const imgs = {}; const art = (k) => { if (!(k in imgs)) { const im = new Image(); im.src = `../assets/rw/arsenal/renders/${k}.png`; imgs[k] = im; } return imgs[k]; };
  const arsIcon = new Image(); arsIcon.src = iconUrl("arsenal");
  cv.addEventListener("pointerenter", () => { sh.hover = true; if (!ctx.touch) ctx.sfx("hover", -12); });
  cv.addEventListener("pointerleave", () => (sh.hover = false));
  cv.addEventListener("pointerdown", (e) => e.stopPropagation());
  cv.addEventListener("click", (e) => { e.stopPropagation(); sh.seen = true; localStorage.setItem("fcui.shopSeen", "1"); onWanted(sh.current(), "match"); });
  sh.locked = () => ARSENAL_ITEMS.filter((it) => !(ctx.hooks.hasUnlock && ctx.hooks.hasUnlock(it.key)));
  sh.current = () => (sh.items.length ? sh.items[Math.floor(sh.t / CYCLE_S) % sh.items.length].key : null);
  sh.refresh = () => { const items = sh.locked(), sig = items.map((i) => i.key).join(","); if (sig === sh.sig) return false; sh.sig = sig; sh.items = items; sh.nLocked = items.length; return true; };
  sh.set_block = (w, hh) => { sh.w = w; sh.h = hh; const dpr = Math.min(3, (window.devicePixelRatio || 1) * 2); cv.width = Math.round((w + 16) * dpr); cv.height = Math.round((hh + 16) * dpr); cv.style.width = w + 16 + "px"; cv.style.height = hh + 16 + "px"; cv.style.margin = "-8px"; sh.dpr = dpr; };
  sh.update = (dt) => {
    sh.t += dt; const target = sh.hover ? 1.06 : 1; sh.scale += (target - sh.scale) * Math.min(1, dt * 12);
    const w = sh.w, hh = sh.h, t = sh.t; g.setTransform(sh.dpr, 0, 0, sh.dpr, 0, 0); g.clearRect(0, 0, w + 16, hh + 16);
    let rot = 0; if (!sh.seen) { const wk = (t % WIGGLE_S) / 0.55; if (wk < 1) rot = ((Math.sin(wk * Math.PI * 4) * 7 * (1 - wk)) * Math.PI) / 180; }
    g.translate(8 + w / 2, 8 + hh / 2); g.rotate(rot); g.scale(sh.scale, sh.scale); g.translate(-w / 2, -hh / 2);
    const r = Math.min(10, Math.min(w, hh) / 2);
    g.beginPath(); g.roundRect ? g.roundRect(0, 0, w, hh, r) : g.rect(0, 0, w, hh);
    const gr = g.createLinearGradient(0, 0, 0, hh); gr.addColorStop(0, "rgb(255,226,122)"); gr.addColorStop(1, "rgb(238,148,28)"); g.fillStyle = gr; g.fill();
    g.save(); g.clip();
    const artH = Math.max(8, hh - CAPTION_H - 5), artW = w - 10, artCy = 3 + artH / 2, n = sh.items.length;
    if (n > 0) {
      const i = Math.floor(t / CYCLE_S), k = Math.min(1, (t % CYCLE_S) / FADE_S), bob = Math.sin(t * 2.2) * artH * 0.03, pop = 0.82 + 0.18 * (1 - Math.pow(1 - k, 3)), tilt = ((Math.sin(t * 1.4) * 3) * Math.PI) / 180;
      const draw = (im, s, a) => { if (!im || !im.complete || !im.naturalWidth || a <= 0) return; const sc = Math.min((artW * s) / im.naturalWidth, (artH * s) / im.naturalHeight); g.save(); g.globalAlpha = a; g.translate(w / 2, artCy + bob); g.rotate(tilt); g.drawImage(im, (-im.naturalWidth * sc) / 2, (-im.naturalHeight * sc) / 2, im.naturalWidth * sc, im.naturalHeight * sc); g.restore(); };
      if (n > 1 && k < 1) draw(art(sh.items[(((i - 1) % n) + n) % n].key), 1, 1 - k);
      draw(art(sh.items[i % n].key), pop, k);
    } else if (arsIcon.complete && arsIcon.naturalWidth) { const sz = artH * 0.8; g.drawImage(arsIcon, w / 2 - sz / 2, artCy - sz / 2, sz, sz); g.globalCompositeOperation = "source-atop"; g.fillStyle = "rgb(52,28,2)"; g.fillRect(w / 2 - sz / 2, artCy - sz / 2, sz, sz); g.globalCompositeOperation = "source-over"; }
    const sk = (t % SHINE_S) / 0.75;
    if (sk < 1) { const x = (-0.3 + 1.6 * sk) * w, band = w * 0.2, slant = hh * 0.45; g.fillStyle = "rgba(255,255,255,.4)"; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + band, 0); g.lineTo(x + band - slant, hh); g.lineTo(x - slant, hh); g.closePath(); g.fill(); }
    g.restore();
    g.lineWidth = 1; g.strokeStyle = "rgba(52,28,2,.75)"; g.beginPath(); g.roundRect ? g.roundRect(0.5, 0.5, w - 1, hh - 1, r) : g.rect(0.5, 0.5, w - 1, hh - 1); g.stroke();
    g.fillStyle = "rgb(52,28,2)"; g.font = "800 12px Rubik, system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("SHOP", w / 2, hh - 3 - CAPTION_H / 2);
    if (sh.nLocked > 0 && !sh.seen) { const bx = w - 3, by = 3; g.fillStyle = "rgb(90,10,10)"; g.beginPath(); g.arc(bx, by, 9.5, 0, 7); g.fill(); g.fillStyle = "rgb(232,52,52)"; g.beginPath(); g.arc(bx, by, 8, 0, 7); g.fill(); g.fillStyle = "#fff"; g.font = "800 11px Rubik, system-ui"; g.fillText(String(sh.nLocked), bx, by + 0.5); }
  };
  sh.set_block(58, 60); sh.refresh();
  return sh;
}

export function createCommandBar(ctx, parent, hooks) {
  const s = ctx.state;
  const panel = glass(18, 12); panel.style.borderRadius = "14px"; parent.append(panel);
  const tray = glass(10, 8); tray.style.display = "none"; parent.append(tray);
  // nation chip
  const swatchE = swatch(T.AMBER, 14, 4); const nameE = label("Commander", 15, 700); nameE.classList.add("ell"); const crown = icon("crown", 14, T.GOLD); crown.style.opacity = 0;
  const landE = label("0.0% of the world", 12, 500, T.TEXT_2); landE.classList.add("ell");
  const nation = h("div.row", { style: "gap:10px" }, swatchE, h("div.col", {}, h("div.row", { style: "gap:6px" }, nameE, crown), landE));
  // troops
  const growth = label("+0/s", 11, 700, T.GREEN); growth.style.textAlign = "right"; growth.classList.add("tab");
  const troopsE = label("0", 20, 700); troopsE.style.textAlign = "right"; troopsE.classList.add("tab"); const troops = countLabel(troopsE, fmtTroops);
  const cap = label("/ 0", 13, 500, T.TEXT_3); cap.classList.add("tab");
  const troopsBar = fillBar(4, T.CYAN); troopsBar.el.style.flex = "1 1 auto"; troopsBar.el.style.height = "8px";
  const committed = label("", 11, 700, T.ORANGE); committed.style.textAlign = "right"; committed.style.opacity = 0;
  const troopsBox = h("div.col", { style: "gap:3px" }, h("div.row", { style: "gap:6px" }, icon("troops", 12, T.TEXT_3), caption("Troops"), h("span", { style: "flex:1" }), growth), h("div.row", { style: "gap:5px;align-items:flex-end" }, troopsE, cap), h("div.row", { style: "gap:6px" }, troopsBar.el, committed));
  // gold
  const income = label("+0/s", 11, 700, T.GREEN); income.style.textAlign = "right";
  const goldE = label("0", 20, 700, T.GOLD); goldE.classList.add("tab"); const gold = countLabel(goldE, fmtNum);
  const goldBox = h("div.col", { style: "gap:3px" }, h("div.row", { style: "gap:6px" }, icon("gold", 12, T.TEXT_3), caption("Gold"), h("span", { style: "flex:1" }), income), h("div.row", { style: "gap:6px" }, goldE));
  // attack ratio
  const ratioPct = label("35%", 13, 800, T.AMBER); ratioPct.style.textAlign = "right";
  const ratioHead = h("div.row", { style: "gap:6px" }, icon("attack", 12, T.TEXT_3), caption("Attack"), h("span", { style: "flex:1" }), ratioPct);
  const slider = ratioSlider(ctx);
  const ratioInline = label("Sends", 12, 600, T.TEXT_3); ratioInline.style.textAlign = "right"; ratioInline.style.display = "block";
  const ratioSends = label("", 13, 700, T.TEXT); ratioSends.style.textAlign = "right"; ratioSends.style.display = "block";
  const ratioInlineBox = h("div.col", {}, ratioInline, ratioSends);
  const ratioLine = h("div.row", { style: "gap:8px" });
  const ratioSub = label("Sends 0 troops", 11, 500, T.TEXT_3);
  const ratioBox = h("div.col", { style: "gap:2px" }, ratioHead, ratioLine, ratioSub);
  // phone strip
  const mTroopsE = label("0", 15, 700); const mTroops = countLabel(mTroopsE, fmtTroops); const mGrowth = label("+0/s", 12, 700, T.GREEN);
  const mBar = fillBar(3, T.CYAN); mBar.glow = false; mBar.el.style.height = "3px";
  const mGoldE = label("0", 15, 700, T.GOLD); const mGold = countLabel(mGoldE, fmtNum);
  const mStats = h("div.row", { style: "gap:10px;justify-content:center;height:44px;cursor:pointer;pointer-events:auto" }, h("div.col", { style: "gap:1px" }, h("div.row", { style: "gap:5px" }, icon("troops", 14, T.TEXT_2), mTroopsE, mGrowth), mBar.el), h("div.row", { style: "gap:5px" }, icon("gold", 14, T.GOLD), mGoldE));
  mStats.addEventListener("click", (e) => { e.stopPropagation(); hooks.statsTapped && hooks.statsTapped(); });
  const mRatio = h("div.row", { style: "gap:6px" });
  const trayBtn = h("button", { style: "position:relative;width:52px;min-height:44px;height:44px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);flex-direction:column;justify-content:flex-start;padding:5px 0 0;gap:0" }, icon("city", 16, T.TEXT));
  const trayCap = label("Build", 12, 700, T.TEXT); trayCap.style.cssText += ";position:absolute;left:0;right:0;bottom:3px;text-align:center"; trayBtn.append(trayCap);
  trayBtn.addEventListener("click", (e) => { e.stopPropagation(); api.set_tray(!trayOpen); });
  // slots
  const builds = h("div.row", { style: "gap:4px" }), builds2 = h("div.row", { style: "gap:8px;justify-content:center" }), trayV = h("div.col", { style: "gap:8px" });
  const buttons = {}; const chosen = (k) => hooks.buildChosen && hooks.buildChosen(k);
  const nukeDiv = h("div.div-v", { style: "height:40px" }); const nukeWrap = h("div.row", { style: "padding:0 6px" }, nukeDiv);
  ACTIONS.forEach((k, i) => { if (k === "atom") builds.append(nukeWrap); const b = buildButton(ctx, k, HOTKEYS[i], chosen); buttons[k] = b; builds.append(b.el); });
  for (const k of ARSENAL) buttons[k] = buildButton(ctx, k, "", chosen);
  const icbm = icbmSlot(ctx); const portSlots = [icbm];
  const shop = shopSlot(ctx, (key, from) => hooks.arsenalWanted && hooks.arsenalWanted(key, from));
  const arsenalWrap = h("div.row", { style: "padding-left:6px" }, shop.el);
  // the touch placement chip
  const placeText = label("", 13, 600);
  const cancel = h("button.b-glass", { style: "min-height:44px;font-size:13px;gap:8px" }, icon("close", 12, "currentColor"), "Cancel");
  cancel.addEventListener("click", (e) => { e.stopPropagation(); hooks.cancelPlacement && hooks.cancelPlacement(); });
  const placeChip = glass(14, 6, 999); placeChip.style.display = "none"; placeChip.append(h("div.row", { style: "gap:10px" }, icon("target", 16, T.AMBER), placeText, cancel)); parent.append(placeChip);

  let flow = -1, rootBox = null, trayOpen = false, arsenalSig = "", rate = 0, rateUp = true, lastGrowth = NaN, poll = 0, dirty = true, stackVp = 0, placing = "";
  const unlockedArsenal = () => ARSENAL.filter((k) => !ctx.rules.arsenal_locked(k));
  const keyedArsenal = () => unlockedArsenal().filter((k) => k !== "reinforce"); // (Reinforce keeps R, so it does not use up a letter)
  const detach = (e) => e && e.parentNode && e.parentNode.removeChild(e);

  function arrangeSlots(twoRows) {
    const nukes = [buttons.atom, buttons.hydrogen, buttons.mirv]; for (const n of nukes) detach(n.el); for (const ps of portSlots) detach(ps.el); detach(nukeWrap); detach(arsenalWrap); for (const k of ARSENAL) detach(buttons[k].el);
    const unlocked = unlockedArsenal(); arsenalSig = unlocked.join(",");
    const keyed = keyedArsenal();
    for (const k of ARSENAL) { const at = keyed.indexOf(k), hk = k === "reinforce" ? "R" : at >= 0 && at < ARSENAL_HOTKEYS.length ? ARSENAL_HOTKEYS[at] : ""; if (buttons[k].hotkey !== hk) { buttons[k].hotkey = hk; buttons[k].paint(); } }
    let row = builds; if (twoRows) row = builds2; else builds.append(nukeWrap);
    for (const n of nukes) row.append(n.el); for (const ps of portSlots) row.append(ps.el); for (const k of unlocked) row.append(buttons[k].el); row.append(arsenalWrap);
  }
  function fixedWidths(compact) {
    const vf = compact ? 17 : 20, cf = compact ? 12 : 13, small = 11;
    const wVal = tw("888.8M", vf, 700) + 2, wGold = tw("8888.8M", vf, 700) + 2, wCap = tw("/ 888.8M", cf, 500) + 2, wRate = tw("+888.8K/s", small, 700) + 2, wWar = tw("888.8M at war", small, 700) + 2;
    troopsE.style.width = wVal + "px"; troopsE.style.fontSize = vf + "px"; cap.style.width = wCap + "px"; cap.style.fontSize = cf + "px"; growth.style.width = wRate + "px"; committed.style.width = wWar + "px"; goldE.style.width = wGold + "px"; goldE.style.fontSize = vf + "px"; income.style.width = wRate + "px";
    let troopsW = Math.max(wVal + 5 + wCap, 12 + 6 + tw("TROOPS", small, 700) + 6 + 8 + wRate); troopsW = Math.max(troopsW, 40 + 6 + wWar); troopsBox.style.width = troopsW + "px";
    goldBox.style.width = Math.max(wGold, 12 + 6 + tw("GOLD", small, 700) + 4 + 8 + wRate) + "px";
    ratioPct.style.width = tw("100%", 13, 800) + 2 + "px";
    const inlineW = Math.max(tw("Sends", 12, 600), tw("888.8K", 13, 700)) + 2; ratioInline.style.width = ratioSends.style.width = inlineW + "px";
    const ratioW = compact ? 188 : 180; ratioBox.style.width = ratioW + "px"; ratioSub.style.width = ratioW + "px";
    mTroopsE.style.width = tw("888.8M", 15, 700) + 2 + "px"; mGrowth.style.width = tw("+888.8K/s", 12, 700) + 2 + "px"; mGoldE.style.width = tw("888.8M", 15, 700) + 2 + "px";
    const nameW = compact ? 84 : 118; nameE.style.width = nameW + "px"; nameE.style.fontSize = (compact ? 13 : 15) + "px"; landE.style.width = nameW + 20 + "px"; nation.style.width = nameW + 20 + 24 + "px";
  }
  function reflow() {
    for (const c of [nation, troopsBox, goldBox, ratioBox, builds, builds2, trayBtn, trayV, mStats, mRatio]) detach(c);
    detach(slider.el); detach(ratioInlineBox);
    const host = flow === COMPACT ? mRatio : ratioLine; host.append(slider.el, ratioInlineBox);
    arrangeSlots(false); shop.refresh();
    if (rootBox) { detach(rootBox); rootBox = null; }
    const compact = flow === COMPACT;
    for (const b of [...Object.values(buttons), ...portSlots]) b.set_compact(compact, ctx.touch);
    builds.style.gap = (ctx.touch ? 8 : 4) + "px";
    fixedWidths(compact);
    const stopW = Math.max(STOP_TOUCH_W, tw("75%", 12, 800) + 10);
    slider.track_height = ctx.touch ? 36 : 26; slider.setSize(compact ? stopW * RATIO_STOPS.length : parseFloat(ratioBox.style.width), ctx.touch ? 44 : 26);
    show(ratioSub, !compact); ratioHead.style.display = compact ? "none" : "flex"; ratioInlineBox.style.display = compact ? "flex" : "none"; show(nation, !compact);
    nukeDiv.style.height = (compact ? 32 : 40) + "px";
    panel.style.padding = compact ? "0 4px 0 8px" : "12px 18px";
    const order = [nation, troopsBox, ratioBox, goldBox];
    if (flow === WIDE) {
      rootBox = h("div.row", { style: "gap:16px;justify-content:center" });
      for (const c of order) { rootBox.append(c, h("div.div-v", { style: "height:44px" })); }
      rootBox.append(builds);
      for (const b of [...Object.values(buttons), ...portSlots]) b.set_slot_width(0);
      shop.set_block(Math.max(SHOP_W, shopWidth(shop.locked().length)), ctx.touch ? 62 : 60);
      api.set_tray(false);
    } else if (compact) {
      rootBox = h("div.row", { style: "gap:8px;justify-content:center" });
      const wStats = 14 + 5 + parseFloat(mTroopsE.style.width) + 5 + parseFloat(mGrowth.style.width) + 10 + 14 + 5 + parseFloat(mGoldE.style.width);
      mStats.style.width = wStats + 4 + "px";
      rootBox.append(mStats, mRatio, trayBtn);
      builds.style.justifyContent = "center";
      const avail = ctx.vp.x - ctx.insets.x - ctx.insets.z - 16;
      const fit = trayFit(avail, 10 + unlockedArsenal().length, shop.locked().length);
      for (const b of [...Object.values(buttons), ...portSlots]) b.set_slot_width(fit.slot_w);
      shop.set_block(fit.shop_w, 64); builds.style.gap = builds2.style.gap = fit.sep + "px";
      arrangeSlots(fit.two_rows); trayV.append(builds); if (fit.two_rows) trayV.append(builds2); if (!trayV.parentNode) tray.append(trayV);
      // CUSTOM (owner 2026-12-28, a phone screenshot: "still overflows"): a row with more slots than fit wraps onto another line instead of running off both sides
      for (const r of [builds, builds2]) { r.style.flexWrap = "wrap"; r.style.rowGap = "8px"; r.style.maxWidth = avail + "px"; r.style.justifyContent = "center"; }
    } else {
      rootBox = h("div.col", { style: "gap:10px;align-items:center" });
      const stats = h("div.row", { style: "gap:16px;justify-content:center" });
      for (const c of order) { stats.append(c); if (c !== goldBox) stats.append(h("div.div-v", { style: "height:40px" })); }
      rootBox.append(stats);
      stackVp = ctx.vp.x;
      const availS = ctx.vp.x - ctx.insets.x - ctx.insets.z - 36 - 16 - 90, lockedS = shop.locked().length;
      let fit = trayFit(availS, 10 + portSlots.length + unlockedArsenal().length, lockedS);
      if (fit.two_rows) { fit = trayFit(availS, 3 + portSlots.length + unlockedArsenal().length, lockedS); fit.two_rows = true; }
      const slotW = fit.two_rows || fit.slot_w < TF.SLOT_MAX ? fit.slot_w : 0;
      builds.style.gap = builds2.style.gap = fit.sep + "px";
      arrangeSlots(fit.two_rows); builds.style.justifyContent = "center"; rootBox.append(builds); if (fit.two_rows) rootBox.append(builds2);
      for (const b of [...Object.values(buttons), ...portSlots]) b.set_slot_width(slotW);
      shop.set_block(slotW === 0 ? Math.max(SHOP_W, shopWidth(lockedS)) : Math.max(fit.shop_w, slotW), ctx.touch ? 62 : 60);
      api.set_tray(false);
    }
    panel.append(rootBox);
  }
  function anchorBottomCenter(c, bottom) { c.style.left = "50%"; c.style.transform = "translateX(-50%)"; c.style.bottom = bottom + "px"; c.style.top = ""; }
  function committedTroops() { let n = 0; for (const a of s.attacks()) if (a.a === ctx.me()) n += a.troops || 0; return n; }
  function refreshRatio() { ratioPct.textContent = Math.round(ctx.ratio * 100) + "%"; ratioSends.textContent = fmtTroops(ctx.troops_for_ratio()); ratioSub.textContent = `Sends ${fmtTroops(ctx.troops_for_ratio())} troops`; }
  ctx.on("ratio", refreshRatio);
  const api = {
    panel, tray, buttons, slider, placeChip, trayBtn, troopsEl: () => (troopsBox.offsetParent !== null ? troopsBox : mStats),
    apply_layout() {
      let f = WIDE; if (ctx.compact) f = COMPACT; else if (!ctx.wide) f = STACKED;
      if (f !== flow || (f === STACKED && ctx.vp.x !== stackVp)) { flow = f; reflow(); }
      // CUSTOM (owner 2026-12-28, "some UI don't fit on a phone screen"): the phone strip (numbers, ratio, Build) is ~570 px wide; on a narrower screen it shrinks to fit instead of running off both sides
      panel.style.zoom = ""; if (ctx.compact && panel.style.display !== "none") { const need = panel.offsetWidth, have = ctx.vp.x - ctx.insets.x - ctx.insets.z - 8; if (need > have && need > 0) panel.style.zoom = String(Math.max(0.5, have / need)); }
      const bottom = !ctx.compact ? 12 + ctx.insets.w : Math.max(6, ctx.insets.w);
      anchorBottomCenter(panel, bottom);
      const above = bottom + panel.offsetHeight + 8; anchorBottomCenter(tray, above);
      { const vt = document.getElementById("fc-version"); if (vt) vt.style.bottom = ctx.compact && panel.style.display !== "none" ? Math.ceil(bottom + panel.getBoundingClientRect().height / (ctx.ui_scale || 1) + 2) + "px" : "1px"; } // (the version tag sat on the phone strip's Build button)
      if (ctx.compact) { Object.assign(placeChip.style, { left: ctx.insets.x + 12 + "px", transform: "", bottom: "", top: ctx.reserved_top_left.end.y + 6 + "px", padding: "0 0 0 12px" }); }
      else { placeChip.style.padding = "6px 14px"; placeChip.style.top = ""; anchorBottomCenter(placeChip, above); }
    },
    port_slots: portSlots, icbm,
    extra_width() { return 62 * unlockedArsenal().length + Math.max(SHOP_W, shopWidth(shop.locked().length)) + 4; },
    top_edge() { if (panel.style.display === "none") return ctx.vp.y - ctx.insets.w; let y = panel.offsetTop; if (tray.style.display !== "none") y = Math.min(y, tray.offsetTop); if (placeChip.style.display !== "none" && !ctx.compact) y = Math.min(y, placeChip.offsetTop); return y; },
    base_edge() { return panel.style.display === "none" ? ctx.vp.y - ctx.insets.w : panel.offsetTop; },
    get tray_open() { return trayOpen; },
    set_tray(on) {
      if (flow !== COMPACT) on = false; trayOpen = on;
      trayBtn.style.background = on ? css(T.AMBER, 0.22) : "rgba(255,255,255,.05)"; trayBtn.style.borderColor = on ? css(T.AMBER) : "rgba(255,255,255,.08)"; trayCap.style.color = css(on ? T.AMBER_HI : T.TEXT); trayBtn.firstChild.style.background = css(on ? T.AMBER_HI : T.TEXT);
      const vis = tray.style.display !== "none"; if (on === vis) return;
      tray.style.display = on ? "" : "none"; if (on) { tray.style.animation = "ui-pop .25s"; api.refresh_buttons(); ctx.sfx("open", -8); }
      hooks.footprintChanged && hooks.footprintChanged();
    },
    set_placing(kind) {
      placing = kind; api.set_active(kind); if (kind) api.set_tray(false);
      const showChip = !!kind && ctx.touch;
      if (showChip) { const t = SHORT[kind] || kind; placeText.textContent = kind === "warship" ? "Tap water near your port, then confirm" : isNuke(kind) ? "Tap a target, then confirm to launch" : `Tap your land, then confirm to build the ${t}`; }
      const was = placeChip.style.display !== "none"; placeChip.style.display = showChip ? "" : "none"; if (showChip && !was) placeChip.style.animation = "ui-pop .25s";
    },
    set_active(kind) { for (const k in buttons) buttons[k].set_active(k === kind); },
    button(kind) { return buttons[kind]; },
    arsenal_kind_for_key(key) { const at = ARSENAL_HOTKEYS.indexOf(key.toUpperCase()), u = keyedArsenal(); return at >= 0 && at < u.length ? u[at] : ""; },
    refresh(animate = true) {
      const o = ctx.my(); if (!o) return;
      const col = ownerUiColor(o.color); swatchE.style.background = css(o.color); nameE.textContent = o.name;
      landE.textContent = `${fmtPct(s.land_share(o.id))} of the world`;
      const leader = ctx.leader(); crown.style.opacity = leader && leader.id === o.id ? 1 : 0;
      troops.set(o.troops, !animate); cap.textContent = "/ " + fmtTroops(o.max_troops);
      const barCol = lerp(col, T.CYAN, 0.35); troopsBar.fill_color = barCol; troopsBar.set_target(o.troops / Math.max(o.max_troops, 1), !animate);
      gold.set(o.gold, !animate); mTroops.set(o.troops, !animate); mGold.set(o.gold, !animate); mBar.fill_color = barCol; mBar.set_target(o.troops / Math.max(o.max_troops, 1), !animate);
      const inc = s.income(o.id); income.textContent = fmtRate(inc); income.style.color = css(inc > 0 ? T.GREEN : T.TEXT_3);
      rate = s.troop_growth(o.id); growth.textContent = troopRateText(rate); growth.style.color = css(rateUp ? T.GREEN : T.ORANGE); mGrowth.textContent = growth.textContent; mGrowth.style.color = growth.style.color;
      const atWar = committedTroops(); committed.style.opacity = atWar > 0 ? 1 : 0; committed.textContent = atWar > 0 ? `${fmtTroops(atWar)} at war` : "";
      refreshRatio(); dirty = true;
    },
    sample_growth() { const o = ctx.my(); if (!o) return; const r = s.troop_growth(o.id); rateUp = troopRateRising(r, lastGrowth); lastGrowth = r; },
    reset_rate() { rate = 0; rateUp = true; lastGrowth = NaN; },
    refresh_buttons() { dirty = true; },
    stats_spec() {
      const o = ctx.my(); if (!o) return null;
      const rows = [["Troops", `${fmtTroops(o.troops)} / ${fmtTroops(o.max_troops)}`], ["Growth", growth.textContent, rateUp ? T.GREEN : T.ORANGE]];
      const atWar = committedTroops(); if (atWar > 0) rows.push(["At war", fmtTroops(atWar), T.ORANGE]);
      rows.push(["Gold", fmtNum(o.gold), T.GOLD]); const inc = s.income(o.id); rows.push(["Income", fmtRate(inc), inc > 0 ? T.GREEN : T.TEXT_3]); rows.push(["Land", fmtPct(s.land_share(o.id))]);
      rows.push(["Each order sends", `${Math.round(ctx.ratio * 100)}% · ${fmtTroops(ctx.troops_for_ratio())}`, T.AMBER]);
      return { title: o.name, swatch: o.color, rows, footer: "Cities raise your troop cap. More land, more gold." };
    },
    stats_el() { return mStats.offsetParent ? mStats : panel; },
    set visible(v) { show(panel, v); if (!v) { tray.style.display = "none"; placeChip.style.display = "none"; } }, get visible() { return panel.style.display !== "none"; },
    update(dt) {
      troops.update(dt); gold.update(dt); mTroops.update(dt); mGold.update(dt); troopsBar.update(dt); mBar.update(dt); slider.update(dt);
      if (panel.style.display !== "none" && (flow !== COMPACT ? true : trayOpen) && shop.el.offsetParent) shop.update(dt);
      poll += dt; if (poll >= 0.5) { poll = 0; dirty = true; }
      if (dirty && panel.style.display !== "none") {
        dirty = false; const changed = shop.refresh(), sig = unlockedArsenal().join(",");
        if (sig !== arsenalSig || changed) { arsenalSig = sig; hooks.slotsChanged && hooks.slotsChanged(); reflow(); hooks.footprintChanged && hooks.footprintChanged(); }
        for (const b of Object.values(buttons)) b.refresh();
      }
    },
  };
  return api;
}
