// Port of client/ui/crates.gd (the LOCKER window behind the title's CRATES button): the COSMETIC CRATE card (art, odds per
// rarity, open one for 3,000 Stars or a pack, the Stars note), the Skins / Flags tabs and the card grid (None first,
// owned first, then by rarity; tap an owned card to wear it), and the reveal show (rays, glow, the crate shaking open,
// a flash, the cards flipping in; tap to skip, tap again to close).
// The opening show is crate_opening.gd's: land, tap to open, build, burst, a card flies out and flips, WEAR IT / ANOTHER / DONE;
// a pack plays the same show with a card for every item (a tap for the next). The 3D chest falls back to the flat icon. Crates are paid on the server (wallet op crates); the owned list and the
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
  // ---- the opening show (crate_opening.gd): the chest lands, waits for a tap, builds up, bursts; then each item comes out of it as a card
  // (a pack plays the same show with a card per item, a tap for the next); the last card brings WEAR IT, ANOTHER and DONE.
  function show(items) {
    const n = items.length, rk = (i) => RANK[i.rarity] || 4, bestIt = items.reduce((a, b) => (rk(b) < rk(a) ? b : a)), bid = bestIt.rarity, bcol = RAR[bid].col;
    const BUILD = { common: 550, rare: 800, epic: 1150, legendary: 1700 }, HOLD = { common: 200, rare: 350, epic: 600, legendary: 1000 }, BURST = { common: 18, rare: 26, epic: 36, legendary: 54 };
    const mix = (hex, k) => `color-mix(in srgb, ${hex} ${Math.round((1 - k) * 100)}%, #fff)`;
    let gen = 0, closed = false, phase = "", tapped = false, hurry = false, nextTap = false, live = 0; const myGen = ++gen;
    const rev = h("div", { style: "position:absolute;inset:0;z-index:70;pointer-events:auto;cursor:pointer;overflow:hidden" }), dimR = h("div", { style: "position:absolute;inset:0;background:rgba(0,3,8,.92);opacity:0" });
    rev.append(dimR); root.append(rev); dimR.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "forwards" });
    const box = h("div", { style: "position:absolute;left:50%;top:50%;width:0;height:0" }); rev.append(box);
    const small = Math.min(ctx.vp.x, ctx.vp.y) < 560, K = Math.min(1, Math.max(0.55, (ctx.vp.y - 40) / 700)); box.style.transform = `scale(${K})`;
    const abs = (st) => `position:absolute;pointer-events:none;${st}`;
    const rays = tinted(`${ROOT}/rw/crate/rays.svg`, bcol, abs("left:-450px;top:-480px;width:900px;height:900px;opacity:0")), halo = tinted(`${ROOT}/rw/crate/glow.svg`, bcol, abs("left:-260px;top:-300px;width:520px;height:420px;opacity:0"));
    const beam = h("div", { style: abs(`left:-60px;top:-400px;width:120px;height:360px;opacity:0;background:linear-gradient(90deg,transparent,${mix(bcol, 0.35)},transparent);filter:blur(4px)`) });
    const ring = h("div", { style: abs(`left:-100px;top:-140px;width:200px;height:200px;border-radius:50%;border:4px solid ${mix(bcol, 0.35)};opacity:0`) });
    const chest = h("div", { style: abs("left:-120px;top:-170px;width:240px;height:240px;opacity:1") }), flatImg = h("img", { src: `${ROOT}/rw/crate/crate_icon.svg`, style: "width:240px;height:240px" }); chest.append(flatImg);
    const title = label("CRATE", 40, 900, T.TEXT, 8), sub = label("A SKIN OR FLAG  ·  NEVER A DUPLICATE", 12, 700, T.TEXT_2, 2); for (const t of [title, sub]) Object.assign(t.style, { position: "absolute", width: "600px", left: "-300px", textAlign: "center", opacity: 0, pointerEvents: "none" }); title.style.top = "-300px"; sub.style.top = "-244px";
    // the card: a back (rarity-bordered) and a front (picture, rarity, name, kind, NEW)
    const CW = 190, CH = 240, card = h("div", { style: abs(`left:${-CW / 2}px;top:${-CH / 2 - 60}px;width:${CW}px;height:${CH}px;display:none;transform-style:preserve-3d`) });
    const cglow = tinted(`${ROOT}/rw/crate/glow.svg`, bcol, abs("left:-150px;top:-150px;width:490px;height:540px;opacity:0")); card.append(cglow);
    const back = h("div", { style: abs("inset:0;border-radius:14px;border:3px solid #fff;display:flex;align-items:center;justify-content:center;font:900 70px Rubik,sans-serif;color:rgba(255,255,255,.7)") }), front = h("div", { style: abs("inset:0;border-radius:14px;border:3px solid #fff;display:none;flex-direction:column;align-items:center;gap:6px;padding:12px;box-sizing:border-box;overflow:hidden") });
    back.textContent = "?"; card.append(back, front); box.append(rays, halo, beam, ring, chest, cglow, card, title, sub);
    const hint = label("", 13, 700, T.TEXT, 2), hintP = h("div", { style: "position:absolute;left:0;right:0;bottom:26px;text-align:center;opacity:0;pointer-events:none" }); hintP.append(hint); rev.append(hintP);
    const flash = h("div", { style: "position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none" }); rev.append(flash);
    // the chest: 3D (lid and shake posed per frame) with the flat icon as a stand-in
    let c3 = null, P = { shake: 0, lid: 0 }, t0 = performance.now();
    chest3d(240, (c) => { c3 = c; flatImg.style.display = "none"; chest.append(c.canvas); }, () => { c3 = null; flatImg.style.display = ""; });
    const frame = () => { if (closed) return; const t = (performance.now() - t0) / 1000; if (c3) c3.pose(P.shake, P.lid, t); else chest.style.transform = `rotate(${Math.sin(t * 55) * 7 * P.shake}deg) scale(${1 + 0.04 * P.shake})`; requestAnimationFrame(frame); }; frame();
    const wait = (ms, hu) => new Promise((ok) => { const t = performance.now(); const tick = () => { if (closed) return ok(false); if (hu && hurry) { hurry = false; return ok(true); } if (performance.now() - t >= ms) return ok(true); setTimeout(tick, 16); }; tick(); });
    const pwait = async (cond) => { while (!closed && !cond()) await wait(30); return !closed; };
    const anim = (el, kf, o) => el.animate(kf, Object.assign({ fill: "forwards" }, o));
    const kick = (px) => anim(box, [{ transform: `scale(${K}) translate(${px}px,${-px * 0.6}px)` }, { transform: `scale(${K}) translate(${-px * 0.7}px,${px * 0.4}px)` }, { transform: `scale(${K})` }], { duration: 260 });
    function emit(count, x, y, o) {
      for (let i = 0; i < count && live < 150; i++) {
        live++; const a = ((o.dir ?? -90) + (Math.random() - 0.5) * (o.spread ?? 60)) * Math.PI / 180, v = (o.vmin ?? 1) + Math.random() * ((o.vmax ?? 2) - (o.vmin ?? 1)), life = (o.life[0] + Math.random() * (o.life[1] - o.life[0])) * 1000, sz = (o.size ?? 0.06) * 300 * (0.6 + Math.random() * 0.8);
        const col = o.colors[(Math.random() * o.colors.length) | 0], el = h("div", { style: abs(`left:${x}px;top:${y}px;width:${sz}px;height:${sz * (Math.random() < (o.streaks || 0) ? 2.6 : 1)}px;border-radius:${o.dust ? "50%" : "2px"};background:${col};opacity:.95;filter:${o.dust ? "blur(2px)" : "none"}`) }); box.append(el);
        const dx = Math.cos(a) * v * 130, dy = Math.sin(a) * v * 130, g = (o.grav ?? 1.5) * 90;
        anim(el, [{ transform: "translate(0,0) rotate(0)", opacity: 1 }, { transform: `translate(${dx * 0.6}px,${dy * 0.6 + g * 0.1}px) rotate(120deg)`, opacity: 0.9, offset: 0.5 }, { transform: `translate(${dx}px,${dy + g}px) rotate(300deg) scale(${o.grow || 0.4})`, opacity: 0 }], { duration: life, easing: "ease-out" }).onfinish = () => { el.remove(); live--; };
      }
    }
    const GOLDS = [css(GOLD), "#ffe296"];
    const fillCard = (it) => {
      const rc = RAR[it.rarity].col; front.replaceChildren(); front.style.borderColor = rc; front.style.background = `color-mix(in srgb, ${rc} 28%, #0e1228)`; back.style.borderColor = mix(rc, 0.2); back.style.background = `color-mix(in srgb, ${rc} 24%, #0e1228)`; cglow.style.background = rc;
      const p = picture(it, CW - 30, 120); const rl = label(RAR[it.rarity].name.toUpperCase(), 13, 800, T.TEXT, 3); rl.style.color = mix(rc, 0.15); const nm = label(it.name, 20, 900, T.TEXT); Object.assign(nm.style, { textAlign: "center", whiteSpace: "normal", lineHeight: 1.1 });
      const kd = label(it.kind === "flag" ? "FLAG · SHOWN BY YOUR NAME" : "TERRITORY SKIN", 9, 700, T.TEXT_2, 1), nw = label("NEW", 11, 900, T.TEXT, 2); Object.assign(nw.style, { position: "absolute", right: "8px", top: "8px", background: css(GOLD), color: "#2e1a04", padding: "2px 7px", borderRadius: "8px", opacity: 0 });
      const shine = h("div", { style: abs("top:0;bottom:0;left:-60px;width:50px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.55),transparent);transform:skewX(-18deg);opacity:0") });
      front.append(p, rl, nm, kd, nw, shine); return { p, rl, nm, kd, nw, shine };
    };
    async function run() {
      // land
      phase = "land"; ctx.sfx("crate_drop", -2); const dropA = anim(chest, [{ transform: "translateY(-330px) rotate(-8deg)" }, { transform: "translateY(0) rotate(0)" }], { duration: 420, easing: "cubic-bezier(.5,0,1,.6)" }); if (!(await wait(420))) return;
      ctx.sfx("crate_land", -3); anim(chest, [{ transform: "scale(1.12,.86)" }, { transform: "scale(.96,1.05)", offset: .5 }, { transform: "scale(1)" }], { duration: 320 }); kick(small ? 5 : 8);
      for (const side of [-1, 1]) emit(7, side * 70, 40, { dir: side < 0 ? 180 : 0, spread: 14, vmin: 0.5, vmax: 1.3, size: 0.13, grow: 2, life: [0.5, 0.9], colors: ["rgba(190,176,150,.55)"], dust: true, grav: -0.3 });
      emit(9, 0, 30, { dir: -90, spread: 70, vmin: 0.7, vmax: 1.6, size: 0.05, grav: 2.4, life: [0.4, 0.75], colors: GOLDS });
      ring.style.borderColor = css(GOLD, 0.6); anim(ring, [{ opacity: 0.6, transform: "translateY(60px) scale(.5,.15)" }, { opacity: 0, transform: "translateY(60px) scale(3,.7)" }], { duration: 550, easing: "ease-out" });
      anim(rays, [{ opacity: 0 }, { opacity: 0.18 }], { duration: 500 }); rays.style.background = css(GOLD); halo.style.background = css(GOLD); anim(halo, [{ opacity: 0 }, { opacity: 0.4 }], { duration: 500 });
      anim(title, [{ opacity: 0, transform: "scale(1.8)" }, { opacity: 1, transform: "scale(1)" }], { duration: 300, easing: "cubic-bezier(.2,1.4,.4,1)" }); anim(sub, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: .9, transform: "none" }], { duration: 300, delay: 120 });
      if (!(await wait(450))) return;
      // idle: it waits for a tap, wiggling now and then
      phase = "idle"; hint.textContent = ctx.touch ? "TAP TO OPEN" : "CLICK TO OPEN"; anim(hintP, [{ opacity: 0 }, { opacity: 1 }], { duration: 250 }); let nextW = 0.3, wt = -1, ti = performance.now();
      while (!tapped && !closed) { const t = (performance.now() - ti) / 1000; if (wt < 0 && t > nextW) { wt = t; ctx.sfx("crate_rattle", -6); } if (wt >= 0) { const w = t - wt; if (w < 0.7) P.shake = Math.sin(w * 32) * 0.4 * (1 - w / 0.7) + 0.0; else { P.shake = 0; wt = -1; nextW = t + 1.1; } } await wait(16); }
      if (closed) return; P.shake = 0; anim(hintP, [{ opacity: 1 }, { opacity: 0 }], { duration: 150 });
      // build up
      phase = "build"; ctx.sfx("crate_preview_" + bid, -1); const bl = BUILD[bid], tb = performance.now(); let jolt = false;
      for (;;) { const k = Math.min(1, (performance.now() - tb) / bl); P.shake = 0.15 + k * 0.85 * (Math.sin(k * 40) > -0.3 ? 1 : 0.4); P.lid = k * 0.07; halo.style.opacity = 0.4 + k * 0.4; if (k >= 1) break; await wait(16); if (closed) return; }
      // burst
      phase = "burst"; const light = mix(bcol, 0.35); P.shake = 0; ctx.sfx("crate_open", 0); anim(title, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 }); anim(sub, [{ opacity: .9 }, { opacity: 0 }], { duration: 200 });
      kick(bid === "legendary" ? 22 : bid === "epic" ? 16 : 11); flash.style.background = light; anim(flash, [{ opacity: bid === "legendary" ? 0.42 : 0.55 }, { opacity: 0 }], { duration: 450 });
      const lt0 = performance.now(); const lidLoop = () => { if (closed) return; const k = Math.min(1, (performance.now() - lt0) / 340); P.lid = 0.07 + (1 - 0.07) * (1 - Math.pow(1 - k, 3)) * (1 + Math.sin(k * Math.PI) * 0.1); if (k < 1) requestAnimationFrame(lidLoop); else P.lid = 1; }; lidLoop();
      rays.style.background = bcol; rays.animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: bid === "legendary" ? 5200 : 8000, iterations: Infinity }); anim(rays, [{ opacity: 0.75, transform: "scale(.3)" }, { opacity: bid === "legendary" ? 0.65 : 0.5, transform: "scale(1.1)" }], { duration: 600, easing: "cubic-bezier(.2,1.3,.4,1)" });
      halo.style.background = bcol; anim(halo, [{ opacity: 0.8, transform: "scale(.5)" }, { opacity: 0.5, transform: "scale(1)" }], { duration: 800, easing: "ease-out" });
      anim(beam, [{ opacity: 0.8, transform: "scaleY(.4) scaleX(.5)", transformOrigin: "50% 100%" }, { opacity: 0.8, transform: "scaleY(1) scaleX(1)", transformOrigin: "50% 100%", offset: 0.2 }, { opacity: 0, transform: "scaleY(1)", transformOrigin: "50% 100%" }], { duration: 1100 });
      ring.style.borderColor = light; anim(ring, [{ opacity: 0.85, transform: "translateY(-20px) scale(.2)" }, { opacity: 0, transform: "translateY(-20px) scale(4)" }], { duration: 600, easing: "ease-out" });
      const nB = BURST[bid]; emit(nB, 0, -30, { dir: -90, spread: 62, vmin: 1.6, vmax: 3.2, size: 0.06, grav: 2, life: [0.5, 1], colors: [bcol, light, "#fff"], streaks: 0.6 }); emit((nB * 0.6) | 0, 0, -30, { dir: -90, spread: 80, vmin: 0.6, vmax: 1.5, size: 0.07, grav: 1.1, life: [0.7, 1.3], colors: [light, bcol] });
      if (!(await wait(bid === "legendary" ? 700 : 500))) return;
      // the cards
      for (let i = 0; i < n; i++) {
        const it = items[i], rid = it.rarity, col = RAR[rid].col, last = i === n - 1, F = fillCard(it); phase = "card"; hurry = false; cglow.style.background = col; cglow.style.opacity = 0;
        card.getAnimations().forEach((x) => x.cancel()); card.style.display = ""; back.style.display = "flex"; front.style.display = "none"; card.style.transform = "none"; ctx.sfx("card_whoosh");
        const fly = anim(card, [{ transform: "translateY(120px) scale(.12) rotate(-200deg)", opacity: 1 }, { transform: "translateY(0) scale(1) rotate(0)", opacity: 1 }], { duration: 450, easing: "cubic-bezier(.2,1.5,.4,1)" }); anim(chest, [{ transform: "translateY(0) scale(1)" }, { transform: "translateY(60px) scale(.8)" }], { duration: 450, easing: "ease-out" });
        if (!(await wait(450))) return; fly.cancel(); card.style.transform = "none"; anim(cglow, [{ opacity: 0 }, { opacity: 0.65 }], { duration: 250 }); if (rid === "epic" || rid === "legendary") ctx.sfx("crate_shimmer", -3);
        if (!(await wait(HOLD[rid], true))) return;
        // the flip
        if (last) { anim(chest, [{ transform: "translateY(60px) scale(.8)", opacity: 1 }, { transform: "translateY(300px) scale(.8)", opacity: 0 }], { duration: 400, easing: "ease-in" }); P.lid = 1; }
        anim(card, [{ transform: "scaleX(1)" }, { transform: "scaleX(.04)" }], { duration: 120, easing: "ease-in" }); ctx.sfx("card_flip"); if (!(await wait(120))) return;
        back.style.display = "none"; front.style.display = "flex"; anim(card, [{ transform: "scaleX(.04) scale(1.12)" }, { transform: "scaleX(1) scale(1)" }], { duration: 300, easing: "cubic-bezier(.2,1.5,.4,1)" });
        ctx.sfx("reveal_" + rid); kick(rid === "legendary" ? 12 : 5); anim(cglow, [{ opacity: 0.85 }, { opacity: 0.55 }], { duration: 600 });
        emit(rid === "legendary" ? 34 : rid === "epic" ? 22 : 12, 0, -60, { dir: -90, spread: 180, vmin: 0.8, vmax: 2, size: 0.055, grav: 1.2, life: [0.5, 1], colors: [col, mix(col, 0.4)], streaks: 0.35 });
        if (rid === "epic" || rid === "legendary") anim(F.shine, [{ left: "-60px", opacity: 1 }, { left: CW * 1.2 + "px", opacity: 1 }], { duration: 900 });
        anim(F.nw, [{ opacity: 0, transform: "scale(0)" }, { opacity: 1, transform: "scale(1)" }], { duration: 350, easing: "cubic-bezier(.2,1.5,.4,1)" });
        [F.rl, F.nm, F.kd].forEach((l, k) => anim(l, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 300, delay: 80 * (k + 1), easing: "cubic-bezier(.2,1.4,.4,1)" }));
        if (!(await wait(500))) return;
        if (!last) {
          phase = "next"; nextTap = false; hint.textContent = `${i + 1} / ${n}  ·  ${ctx.touch ? "TAP" : "CLICK"} FOR NEXT`; anim(hintP, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
          if (!(await pwait(() => nextTap))) return; anim(hintP, [{ opacity: 1 }, { opacity: 0 }], { duration: 100 }); ctx.sfx("card_whoosh", -4); anim(card, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 }); if (!(await wait(140))) return;
        }
      }
      // the choices
      phase = "choose"; const it = items[n - 1], kind = it.kind;
      const row = h("div", { style: "position:absolute;left:0;right:0;bottom:22px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap;opacity:0;cursor:default" }), eat = (e) => e.stopPropagation(); row.addEventListener("pointerdown", eat);
      const worn = () => cos()[kind] === it.id, wear = button(worn() ? "WEARING" : "WEAR IT", "PrimaryButton", "", 46, () => { cos()[kind] = it.id; keepWorn(); save(); wear.textContent = "WEARING"; wear.disabled = true; ctx.sfx("click"); });
      wear.disabled = worn(); const left = ITEMS.length - Object.keys(cos().owned).length, again = Math.min(n, left), price = crateCost(again);
      const more = button(`ANOTHER${again > 1 ? " ×" + again : ""}  ·  ${commas(price)}`, "GhostButton", "star", 46, () => { closed = true; rev.remove(); startOpen(again); }); more.disabled = stars < price || again < 1; if (left < 1) more.style.display = "none";
      const done = button("DONE", "GhostButton", "", 46, () => { closed = true; rev.remove(); refresh(); }); row.append(wear, more, done); rev.append(row); anim(row, [{ opacity: 0 }, { opacity: 1 }], { duration: 250 });
    }
    rev.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (phase === "land" || phase === "idle") tapped = true; else if (phase === "card") hurry = true; else if (phase === "next") nextTap = true; });
    run().catch(() => {});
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
