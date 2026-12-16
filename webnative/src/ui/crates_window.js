// Port of client/ui/crates.gd (the LOCKER window behind the title's CRATES button): the COSMETIC CRATE card (art, odds per
// rarity, open one for 3,000 Stars or a pack, the Stars note), the Skins / Flags tabs and the card grid (None first,
// owned first, then by rarity; tap an owned card to wear it), and the reveal show (rays, glow, the crate shaking open,
// a flash, the cards flipping in; tap to skip, tap again to close).
// Simplified: the 3D ChestView is the crate icon, and the single-crate show (crate_opening.gd, 1,100 lines of staged
// animation) uses the same reveal as the pack. Crates are paid on the server (wallet op crates); the owned list and the
// worn skin and flag live in /progress cosmetics, as before.
import { T, css, h, label, button, glass, commas, swatch } from "./theme.js";
import { ITEMS, RARITIES, roll, CRATE_COST, PACK_SIZE, crateCost } from "../cosmetics.js";
import * as acct from "../account.js";
import { createChest } from "./chest_view.js";
const NO3D = new URLSearchParams(location.search).get("chest") === "0";
/** the 3D chest (client/ui/chest_view.gd) as a canvas of px x px, or null when WebGL is not there; flat() is told when it is lost */
function chest3d(px, onReady, flat) { if (NO3D) return null; try { const c = createChest(`${ROOT}/rw/crate/`, (err) => { if (!err) onReady(c); }, flat); if (c) Object.assign(c.canvas.style, { width: px + "px", height: px + "px", pointerEvents: "none" }); return c; } catch { return null; } }
/** white art painted in a colour, as Godot's modulate does */
const tinted = (src, col, st) => h("div", { style: `background:${col};-webkit-mask:url("${src}") center/100% 100% no-repeat;mask:url("${src}") center/100% 100% no-repeat;pointer-events:none;` + st });

const ROOT = new URLSearchParams(location.search).get("uiassets") || "../assets";
const CRATE_W = 250, COMPACT_CRATE_W = 196, GRID = [560, 430], SKIN_CARD = [116, 128], FLAG_CARD = [104, 96];
const RANK = { legendary: 1, epic: 2, rare: 3, common: 4 };
const RAR = Object.fromEntries(RARITIES.map(([id, name, odds, col]) => [id, { id, name, odds, col }]));
const BYID = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
const GOLD = [1, 200 / 255, 61 / 255, 1];
function skinUrl(it) {
  const rows = it.mask, w = Math.max(...rows.map((r) => r.length)), hgt = rows.length, n = 16, sc = it.scale | 0;
  const base = [0.30, 0.55, 0.85]; let sec;
  if (it.accent >= 0) sec = [((it.accent >> 16) & 255) / 255, ((it.accent >> 8) & 255) / 255, (it.accent & 255) / 255];
  else { const t = it.tone ?? -0.2; sec = t >= 0 ? base.map((c) => c + (1 - c) * t) : base.map((c) => c * (1 + t)); }
  const cv = document.createElement("canvas"); cv.width = cv.height = n; const g = cv.getContext("2d"); if (!g) return "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const row = rows[((y >> sc) % hgt)] || ""; const bit = row[((x >> sc) % w)] === "#"; const c = bit ? sec : base; g.fillStyle = `rgb(${c[0] * 255},${c[1] * 255},${c[2] * 255})`; g.fillRect(x, y, 1, 1); }
  try { return cv.toDataURL(); } catch { return ""; }
}
const texCache = {};
const texOf = (it) => (texCache[it.id] ??= it.kind === "skin" ? skinUrl(it) : `${ROOT}/rw/flags/${it.code}.svg`);
const picture = (it, w, hh, alpha = 1) => h("img", { src: texOf(it), draggable: false, style: `width:${w}px;height:${hh}px;object-fit:contain;opacity:${alpha};${it.kind === "skin" ? "image-rendering:pixelated;" : ""}` });

/** onStars(n) when the wallet changes */
export function createCratesWindow(ctx, parent, onStars) {
  const root = h("div", { style: "position:absolute;inset:0;display:none;pointer-events:auto;z-index:60" }); parent.append(root);
  for (const ev of ["pointerdown", "wheel", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());
  const dim = h("div", { style: "position:absolute;inset:0;background:rgba(3,4,13,.78)" }); root.append(dim); dim.addEventListener("pointerdown", () => api.close());
  const panel = glass(22, 20, 18, { tint: [0.045, 0.065, 0.13, 0.96] }); Object.assign(panel.style, { position: "absolute", display: "flex", flexDirection: "column", gap: "12px" }); root.append(panel);
  const head = h("div.row", { style: "gap:12px" }); const count = label("", 13, 600, T.TEXT_2); count.style.flex = "1";
  const x = button("", "GhostButton", "close", 34, () => api.close()); Object.assign(x.style, { width: "34px", padding: "0", justifyContent: "center" });
  head.append(label("LOCKER", 20, 800, T.TEXT, 3), count, x); panel.append(head);
  const body = h("div.row", { style: "gap:16px;align-items:flex-start" }); const foot = label("Flags: Wikimedia Commons (public domain)", 11, 500, T.TEXT_3); panel.append(body, foot);
  let tab = 0, note = "", stars = 0, prog = null, busy = false;
  const cos = () => (prog.cosmetics = Object.assign({ owned: {}, skin: "", flag: "", opened: 0, last: "" }, prog && prog.cosmetics));
  const keepWorn = () => { const c = cos(); localStorage.setItem("fcflag", c.flag || ""); localStorage.setItem("fcskin", c.skin || ""); };
  const save = async () => { try { await acct.saveProgress(prog); } catch (e) { note = e.message; } };
  function odds(owned) {
    const out = RARITIES.map(([id]) => { const left = ITEMS.filter((i) => i.rarity === id && !owned[i.id]).length; return { r: RAR[id], left, odds: left ? RAR[id].odds : 0 }; });
    const tot = out.reduce((a, e) => a + e.odds, 0); for (const e of out) e.odds = tot > 0 ? e.odds / tot : 0; return out;
  }
  function card(it, slot, owned, wearing) {
    const own = !it || !!owned[it.id], eq = it ? wearing === it.id : wearing === ""; let [cw, chh] = slot === "skin" ? SKIN_CARD : FLAG_CARD; if (ctx.compact) { cw = Math.floor(cw * 0.82); chh = Math.floor(chh * 0.82); }
    const b = h("button", { style: `position:relative;width:${cw}px;height:${chh}px;border-radius:10px;background:rgba(255,255,255,.06);border:${eq ? 2 : 1}px solid ${eq ? css(GOLD) : "rgba(255,255,255,.12)"};cursor:pointer;pointer-events:auto;padding:0;flex:0 0 auto;font:inherit` });
    b.onmouseenter = () => (b.style.background = "rgba(255,255,255,.12)"); b.onmouseleave = () => (b.style.background = "rgba(255,255,255,.06)");
    if (it) { const p = picture(it, cw - 20, chh - 46, own ? 1 : 0.3); Object.assign(p.style, { position: "absolute", left: "10px", top: "10px" }); b.append(p); }
    const nm = label(it ? it.name : "None", 12, 700, own ? T.TEXT : [1, 1, 1, 0.55]); Object.assign(nm.style, { position: "absolute", left: "8px", right: "8px", top: chh - 34 + "px", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", textAlign: "left" });
    let sub = "", sc = [150 / 255, 158 / 255, 180 / 255, 1]; if (eq) { sub = "WEARING"; sc = T.AMBER; } else if (!own) sub = "LOCKED"; else if (it) { sub = RAR[it.rarity].name.toUpperCase(); sc = RAR[it.rarity].col; }
    const sl = label(sub, 10, 500, sc); Object.assign(sl.style, { position: "absolute", left: "8px", right: "8px", top: chh - 18 + "px", textAlign: "left" }); if (typeof sc === "string") sl.style.color = sc;
    b.append(nm, sl);
    b.addEventListener("click", (e) => { e.stopPropagation(); if (!own || !prog) { ctx.sfx("deny", -6); return; } ctx.sfx("click"); cos()[slot] = it ? it.id : ""; keepWorn(); refresh(); save(); });
    return b;
  }
  function crateCard(owned, width) {
    const compact = ctx.compact; const cardEl = h("div", { style: `width:${width}px;box-sizing:border-box;padding:14px 16px;border-radius:16px;background:${css(T.GOLD, 0.07)};border:1px solid ${css(T.GOLD, 0.45)};display:flex;flex-direction:column;gap:${compact ? 5 : 8}px;align-items:stretch;flex:0 0 auto` });
    if (!compact) {
      const art = h("div", { style: "position:relative;height:150px;display:flex;align-items:center;justify-content:center" });
      const flat = h("img", { src: `${ROOT}/rw/crate/crate_icon.svg`, style: "position:relative;width:120px;height:120px;animation:fcbob 2.4s ease-in-out infinite" });
      art.append(tinted(`${ROOT}/rw/crate/glow.svg`, css(GOLD), "position:absolute;width:190px;height:150px;opacity:.5"), flat);
      const c3 = chest3d(150, (c) => { flat.style.display = "none"; art.append(c.canvas); Object.assign(c.canvas.style, { position: "relative" }); const loop = () => { if (!c.canvas.isConnected && !flat.isConnected) return; c.tick(1 / 60); requestAnimationFrame(loop); }; loop(); }, () => (flat.style.display = ""));
      cardEl.append(art);
    }
    const t = label("COSMETIC CRATE", compact ? 13 : 16, 800, T.TEXT, 2); t.style.textAlign = "center"; cardEl.append(t);
    if (!compact) { const s = label("A territory skin or a flag you don't own yet", 12, 500, T.TEXT_2); s.style.textAlign = "center"; s.style.whiteSpace = "normal"; cardEl.append(s); }
    const total = ITEMS.length, nOwned = Object.keys(owned).length, left = total - nOwned, line = (text) => { const n = label(text, 11, 500, T.TEXT_3); n.style.textAlign = "center"; n.style.whiteSpace = "normal"; cardEl.append(n); return n; };
    if (left > 0) {
      const ob = h("div", { style: `display:flex;flex-direction:column;gap:${compact ? 1 : 3}px` }); const fs = compact ? 11 : 12;
      for (const e of odds(owned)) { const r = h("div.row", { style: "gap:8px" }); const sw = swatch([0, 0, 0, 1], 10, 3); sw.style.background = e.r.col; const nm = label(e.r.name, fs, 600, T.TEXT); nm.style.flex = "1"; r.append(sw, nm, label(e.left > 0 ? Math.round(e.odds * 100) + "%" : "all owned", fs, 700, T.TEXT)); ob.append(r); }
      cardEl.append(ob);
      let many = Math.min(PACK_SIZE, left); while (many > 1 && crateCost(many) > stars) many--;
      const ob1 = button(commas(CRATE_COST), "PrimaryButton", "star", compact ? 40 : 48, () => startOpen(1)); ob1.disabled = stars < CRATE_COST || busy; cardEl.append(ob1);
      if (left >= 2) { const pack = many >= 2 ? many : Math.min(10, left); const tb = button(`Open ×${pack}  ·  ${commas(crateCost(pack))}`, "GhostButton", "", compact ? 34 : 42, () => startOpen(pack)); tb.style.fontSize = (compact ? 12 : 13) + "px"; tb.disabled = many < 2 || busy; cardEl.append(tb); }
      line(note || (prog ? `You have ${commas(stars)} Stars  ·  Never a duplicate` : "Loading…"));
    } else line("You own every skin and flag.");
    return cardEl;
  }
  function refresh() {
    body.replaceChildren(); const c = prog ? cos() : { owned: {}, skin: "", flag: "" }, owned = c.owned || {};
    count.textContent = `${Object.keys(owned).length} of ${ITEMS.length} unlocked`;
    const compact = ctx.compact, vp = ctx.vp, ins = ctx.insets, area = { x: ins.x, y: ins.y, w: vp.x - ins.x - ins.z, h: vp.y - ins.y - ins.w };
    const cw = compact ? COMPACT_CRATE_W : CRATE_W; panel.style.padding = compact ? "10px 14px" : "20px 22px"; panel.style.gap = (compact ? 8 : 12) + "px"; foot.style.display = compact ? "none" : "";
    body.append(crateCard(owned, cw));
    const right = h("div", { style: "display:flex;flex-direction:column;gap:10px" }); body.append(right);
    const tabs = h("div.row", { style: "gap:6px" }); ["Skins", "Flags"].forEach((n, i) => { const b = button(n, "ChipButton", "", 32, () => { tab = i; refresh(); }); b.style.fontSize = "12px"; b.classList.toggle("on", i === tab); tabs.append(b); }); right.append(tabs);
    const slot = tab === 0 ? "skin" : "flag", gw = Math.min(GRID[0], Math.max(120, area.w - cw - 110)), gh = Math.min(GRID[1], Math.max(120, area.h - (compact ? 120 : 170)));
    const sc = h("div", { style: `width:${gw}px;max-height:${gh}px;overflow-y:auto;overflow-x:hidden;pointer-events:auto` }); const fl = h("div", { style: "display:flex;flex-wrap:wrap;gap:8px" }); sc.append(fl); right.append(sc);
    const list = ITEMS.filter((i) => i.kind === slot).sort((a, b) => (!!owned[b.id] - !!owned[a.id]) || (RANK[a.rarity] || 9) - (RANK[b.rarity] || 9) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const wearing = c[slot] || ""; fl.append(card(null, slot, owned, wearing)); for (const it of list) fl.append(card(it, slot, owned, wearing));
    requestAnimationFrame(() => { const r = ctx.rect_of(panel); panel.style.left = Math.floor(area.x + (area.w - r.w) / 2) + "px"; panel.style.top = Math.floor(Math.max(area.y + 4, area.y + (area.h - r.h) / 2)) + "px"; });
  }
  async function startOpen(n) {
    if (busy || !prog) return; busy = true; note = "";
    try {
      const r = await acct.crates(n); if (r.result && r.result.ok === false) { note = "Not enough Stars"; busy = false; refresh(); return; }
      const c = cos(), got = []; for (let k = 0; k < n; k++) { const id = roll(c.owned); if (!id) break; c.owned[id] = 1; c.opened = (c.opened || 0) + 1; c.last = id; got.push(BYID[id]); }
      const w = r.wallet || r; stars = w.stars != null ? w.stars | 0 : stars - crateCost(n); onStars && onStars(stars);
      if (got.length) tab = got[got.length - 1].kind === "flag" ? 1 : 0; await save(); busy = false; refresh(); if (got.length) show(got);
    } catch (e) { busy = false; note = e.message; refresh(); }
  }
  // ---- the reveal show
  function show(items) {
    const n = items.length, best = Math.min(...items.map((i) => RANK[i.rarity] || 4)), col = RAR[items.find((i) => (RANK[i.rarity] || 4) === best).rarity].col;
    const rev = h("div", { style: "position:absolute;inset:0;z-index:70;pointer-events:auto;cursor:pointer" }); const dimR = h("div", { style: "position:absolute;inset:0;background:rgba(0,3,8,.9)" }); rev.append(dimR); root.append(rev);
    const box = h("div", { style: "position:absolute;left:50%;top:50%;width:0;height:0" }); rev.append(box);
    const rays = tinted(`${ROOT}/rw/crate/rays.svg`, col, "position:absolute;left:-450px;top:-450px;width:900px;height:900px;opacity:0"), glow = tinted(`${ROOT}/rw/crate/glow.svg`, col, "position:absolute;left:-260px;top:-210px;width:520px;height:420px;opacity:0");
    const chest = h("div", { style: "position:absolute;left:-110px;top:-120px;width:220px;height:220px" }), flatImg = h("img", { src: `${ROOT}/rw/crate/crate_icon.svg`, style: "width:220px;height:220px" }); chest.append(flatImg);
    let c3 = null, t0 = performance.now(), opened = false;
    chest3d(220, (c) => { c3 = c; flatImg.style.display = "none"; chest.append(c.canvas); const loop = () => { if (!rev.isConnected || (revealed && !opened)) return; const t = (performance.now() - t0) / 1000; c3 && c3.pose(Math.max(0, Math.min(1, (t - 0.7) / 1.6)), opened ? 1 : 0, t); requestAnimationFrame(loop); }; loop(); }, () => { c3 = null; flatImg.style.display = ""; });
    const flash = h("div", { style: "position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none" }); box.append(rays, glow, chest); rev.append(flash);
    let done = false, revealed = false; const timers = [];
    const reveal = () => {
      if (revealed) return; revealed = true; timers.forEach(clearTimeout); ctx.sfx("unlock"); if (c3) { opened = true; c3.pose(0.2, 1, 1); } // (the lid flies open as the chest bursts)
      chest.animate([{ transform: "scale(1)", opacity: 1 }, { transform: "scale(1.4)", opacity: 0 }], { duration: 250, fill: "forwards" });
      flash.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 600, easing: "ease-out" });
      rays.style.opacity = glow.style.opacity = 0.55; rays.animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: 24000, iterations: Infinity });
      const area = { w: ctx.vp.x, h: ctx.vp.y }, wideRow = n === 1 ? 1 : n > 6 ? 5 : 3, gap = 12, cw = n === 1 ? 190 : 112, chh = n === 1 ? 230 : 138;
      const per = Math.max(1, Math.min(wideRow, Math.floor((area.w - 12 + gap) / (cw + gap)))), rows = Math.ceil(n / per), totalH = rows * chh + (rows - 1) * gap;
      box.style.transform = `scale(${Math.min(1, Math.max(0.4, (area.h - 60) / totalH))})`;
      items.forEach((it, i) => {
        const r = Math.floor(i / per), c = i % per, inRow = Math.min(per, n - r * per), rowW = inRow * cw + (inRow - 1) * gap, rc = RAR[it.rarity].col;
        const cd = h("div", { style: `position:absolute;left:${c * (cw + gap) - rowW / 2}px;top:${r * (chh + gap) - totalH / 2 - 20}px;width:${cw}px;height:${chh}px;border-radius:14px;border:2px solid ${rc};background:color-mix(in srgb, ${rc} 16%, transparent);display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px;box-sizing:border-box;opacity:0` });
        const p = picture(it, cw - 24, chh - (n === 1 ? 90 : 62)); const nm = label(it.name, n === 1 ? 18 : 12, 800, T.TEXT); Object.assign(nm.style, { textAlign: "center", whiteSpace: "normal", lineHeight: 1.1 });
        const rl = label(RAR[it.rarity].name.toUpperCase(), n === 1 ? 12 : 10, 700, T.TEXT); rl.style.color = rc; cd.append(p, nm, rl); box.append(cd);
        cd.animate([{ opacity: 0, transform: "rotateY(90deg) scale(.6)" }, { opacity: 1, transform: "rotateY(0) scale(1)" }], { duration: 380, delay: 120 + i * 90, easing: "cubic-bezier(.2,1.4,.4,1)", fill: "forwards" });
      });
      timers.push(setTimeout(() => { done = true; const tip = label("Tap to close", 12, 600, T.TEXT_2); Object.assign(tip.style, { position: "absolute", left: "0", right: "0", bottom: "24px", textAlign: "center" }); rev.append(tip); }, 400 + n * 90));
    };
    chest.animate([{ transform: "translateY(-260px) scale(.7)" }, { transform: "translateY(0) scale(1.06)", offset: 0.7 }, { transform: "scale(1)" }], { duration: 650, easing: "ease-in" });
    timers.push(setTimeout(() => chest.animate([0, -6, 6, -9, 9, -12, 12, 0].map((d) => ({ transform: `rotate(${d}deg)` })), { duration: 1200 }), 800));
    timers.push(setTimeout(() => (glow.animate([{ opacity: 0 }, { opacity: 0.5 }], { duration: 1200, fill: "forwards" })), 800));
    timers.push(setTimeout(reveal, 2600));
    rev.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (done) { rev.remove(); refresh(); } else if (!revealed) reveal(); });
    ctx.sfx("open");
  }
  const st = document.createElement("style"); st.textContent = "@keyframes fcbob{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}"; document.head.append(st);
  const api = {
    is_open: false,
    async open() {
      if (!api.is_open) { api.is_open = true; root.style.display = ""; dim.animate([{ opacity: 0 }, { opacity: 1 }], 200); panel.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "scale(1)" }], { duration: 300, easing: "cubic-bezier(.2,1.4,.4,1)" }); ctx.sfx("open"); }
      note = ""; refresh();
      try { const [p, w] = await Promise.all([acct.progress(), acct.wallet()]); prog = p || {}; stars = (w && w.stars) | 0; onStars && onStars(stars); keepWorn(); } catch (e) { note = e.message || "Can't reach the account server."; }
      if (api.is_open) refresh();
    },
    close() { if (!api.is_open) return; api.is_open = false; ctx.sfx("close"); const a = root.animate([{ opacity: 1 }, { opacity: 0 }], 150); a.onfinish = () => { if (!api.is_open) root.style.display = "none"; }; },
    apply_layout() { if (api.is_open) refresh(); },
  };
  return api;
}
