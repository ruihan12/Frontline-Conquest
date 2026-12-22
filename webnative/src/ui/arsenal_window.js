// Port of client/ui/arsenal.gd (the ARSENAL window): the grouped list (NUKES, ARMY, BOOSTS) with prices or OWNED, the
// detail pane (coloured preview with the item's render, title, chips, plain line) and the UNLOCK button that asks
// PRESS AGAIN TO SPEND before it pays; a progress bar when the Stars are short. Stars and unlocks are server-held
// (wallet op buy); the unlock list is kept in localStorage fcunlocks for the match's build bar.
// The preview plays what the item does in a match (ui/arsenal_demo.js, ArsenalDemo); items with no demo keep the gradient and the item's render.
import { T, css, h, label, icon, glass, commas } from "./theme.js";
import { fillBar } from "./widgets.js";
import * as acct from "../account.js";
import { createArsenalDemo } from "./arsenal_demo.js";

const ROOT = new URLSearchParams(location.search).get("uiassets") || "../assets";
// client/data/arsenal.gd ITEMS (key, local_id, title, kind, icon, plain, facts, stars, colour pair)
export const ITEMS = [
  ["mega", "mega", "Mega Nuke", "nuke", "mega", "A nuke that blows up 4 times the area of an Atom Bomb. Launch it from your Missile Silos.", ["4x blast", "Launch from silos"], 20000, [0xE2483A, 0x7A1420]],
  ["scatter", "scatter", "Scattershot (MRV)", "nuke", "scatter", "One nuke that splits into 4 to 6 warheads. A single SAM can't stop them all. Not to be confused with MIRV.", ["4-6 warheads", "Beats SAMs"], 40000, [0xF08A24, 0x8A3A0C]],
  ["emp", "emp", "EMP", "nuke", "emp", "Switches off enemy buildings in a wide circle for 30 seconds. Nobody dies and no land changes hands. Launch it from your Missile Silos.", ["30 s blackout", "Launch from silos"], 30000, [0x2FB8D8, 0x0B4A63]],
  ["reinforce", "reinf", "Reinforcements", "call", "reinforce", "Pay gold to get 20% more troops at once. Ready again every 30 seconds.", ["+20% troops", "Every 30 s"], 40000, [0x35B86B, 0x0E5A34]],
  ["artillery", "art", "Artillery", "structure", "artillery", "Build cannons that fire by themselves at every enemy within 113 tiles.", ["Fires by itself", "+5,000 free Stars"], 50000, [0x4C8DF0, 0x1A3A8A]],
  ["airfield", "air", "Air Strike", "structure", "airfield", "Build airfields and bomb anything up to 390 tiles away. SAMs can't stop it.", ["390-tile range", "+5,000 free Stars"], 200000, [0x2FB7C9, 0x0D5670]],
  ["railgun", "rail", "Railgun", "structure", "railgun", "Hit any building anywhere on the map. Nothing can stop the shot.", ["No range limit", "Unstoppable"], 500000, [0xA35BFF, 0x3D1A8A]],
  ["stars2x", "x2", "2x Stars", "boost", "star", "Every match pays you double Stars, forever.", ["2x Stars", "Every match"], 15000, [0xFFC83D, 0x9A6200]],
  ["reload2x", "reload", "Rapid Reload", "boost", "reload", "Your silos, SAMs, cannons, airfields and railguns reload twice as fast.", ["2x reload", "Everything you build"], 10000, [0xE85BB0, 0x7A1A5A]],
].map(([key, local_id, title, kind, ic, plain, facts, stars, color]) => ({ key, local_id, title, kind, icon: ic, plain, facts, stars, color }));
const RENDERS = new Set(["mega", "scatter", "reinforce", "artillery", "airfield", "railgun", "stars2x", "reload2x"]);
const GROUPS = [["NUKES", ["nuke"]], ["ARMY", ["call", "structure"]], ["BOOSTS", ["boost"]]];
const KIND_TAGS = { structure: "BUILDING", nuke: "NUKE", call: "ORDER", boost: "BOOST" };
const LIST_W = 236, LIST_W_PHONE = 190, ROW_H = 46, ROW_H_PHONE = 38, DETAIL_W = 470, PREVIEW_H = 228, CONFIRM_S = 3, NOTE_S = 4;
const c8 = (r, g, b) => [r / 255, g / 255, b / 255, 1], hx = (n) => c8((n >> 16) & 255, (n >> 8) & 255, n & 255), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const GOLD = c8(255, 200, 61), GOLD_DARK = c8(64, 40, 4), GREEN_TOP = c8(86, 216, 130), GREEN_BOTTOM = c8(34, 166, 90), GREEN_LIP = c8(18, 108, 56);
const OWNED_GREEN = c8(110, 230, 155), MUTED = c8(170, 182, 211), ROW = c8(24, 33, 58), ROW_ON = c8(38, 53, 90), CHIP = c8(38, 53, 90), NIGHT = c8(8, 12, 26);
const short = (n) => (n >= 10000 && n % 1000 === 0 ? commas(n / 1000) + "K" : commas(n));
const render = (it) => (RENDERS.has(it.key) ? `${ROOT}/rw/arsenal/renders/${it.key}.png` : "");

/** onStars(n) when the wallet changes */
export function createArsenalWindow(ctx, parent, onStars) {
  const root = h("div", { style: "position:absolute;inset:0;display:none;pointer-events:auto;z-index:60" }); parent.append(root);
  for (const ev of ["pointerdown", "wheel", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());
  const dim = h("div", { style: "position:absolute;inset:0;background:rgba(3,4,13,.8)" }); root.append(dim); dim.addEventListener("pointerdown", () => api.close());
  const panel = glass(20, 16, 18, { tint: [0.045, 0.065, 0.13, 0.97] }); Object.assign(panel.style, { position: "absolute", display: "flex", flexDirection: "column", gap: "12px" }); root.append(panel);
  const head = h("div.row", { style: "gap:12px" }); const tv = h("div", { style: "display:flex;flex-direction:column;flex:1" });
  const sub = label("Unlock once, keep it forever. Earn Stars by playing matches.", 12, 500, T.TEXT_2); tv.append(label("ARSENAL", 20, 800, T.TEXT, 3), sub);
  const bal = h("div.row", { style: `gap:6px;padding:6px 12px;border-radius:999px;background:${css([1, 0.78, 0.24, 0.12])}` }); const balance = label("0", 16, 800, T.GOLD); bal.append(icon("star", 16, T.GOLD), balance);
  const x = h("button", { style: "width:34px;height:34px;border:0;border-radius:8px;background:transparent;display:flex;align-items:center;justify-content:center;cursor:pointer;pointer-events:auto" }); x.append(icon("close", 13, T.TEXT_2)); x.addEventListener("click", (e) => { e.stopPropagation(); api.close(); });
  x.onmouseenter = () => (x.style.background = css(T.FILL)); x.onmouseleave = () => (x.style.background = "transparent");
  head.append(icon("arsenal", 26, T.GOLD), tv, bal, x); panel.append(head);
  const body = h("div.row", { style: "gap:14px;align-items:flex-start" }); panel.append(body);
  const listHost = h("div", { style: "overflow-y:auto;overflow-x:hidden;flex:0 0 auto" }); const list = h("div", { style: "display:flex;flex-direction:column;gap:4px" }); listHost.append(list);
  const detailHost = h("div", { style: "position:relative;flex:0 0 auto" }); body.append(listHost, detailHost);
  let demo = null, stars = 0, owned = new Set(JSON.parse(localStorage.getItem("fcunlocks") || "[]")), sel = "", confirm = "", confirmUntil = 0, note = "", noteUntil = 0, noteColor = GOLD, rows = {}, cta = null, flash = null, sticker = null, timer = 0, dw = DETAIL_W, dh = 400, busy = false;
  const item = (k) => ITEMS.find((i) => i.key === k);
  const isOwned = (it) => owned.has(it.local_id);
  function pick(focus) { if (item(focus)) return focus; return (ITEMS.find((i) => !isOwned(i) && stars >= i.stars) || ITEMS.find((i) => !isOwned(i)) || ITEMS[0]).key; }
  function buildList() {
    list.replaceChildren(); rows = {}; const compact = ctx.compact, rh = compact ? ROW_H_PHONE : ROW_H;
    for (const [g, kinds] of GROUPS) {
      const gl = label(g, 10, 700, MUTED, 1); gl.style.minHeight = "18px"; gl.style.display = "flex"; gl.style.alignItems = "center"; list.append(gl);
      for (const it of ITEMS) if (kinds.includes(it.kind)) {
        const b = h("button", { style: `position:relative;height:${rh}px;border:0;border-radius:10px;cursor:pointer;pointer-events:auto;padding:0;text-align:left;flex:0 0 auto` });
        const th = rh - 10; const tile = h("div", { style: `position:absolute;left:5px;top:5px;width:${th}px;height:${th}px;border-radius:8px;background:${css(mix(hx(it.color[1]), NIGHT, 0.35))};display:flex;align-items:center;justify-content:center` });
        const src = render(it); tile.append(src ? h("img", { src, draggable: false, style: `width:${th * 0.86}px;height:${th * 0.86}px;object-fit:contain` }) : icon(it.icon, th * 0.7, T.WHITE));
        const pw = compact ? 52 : 60; const nm = label(it.title, compact ? 12 : 14, 700, T.WHITE); Object.assign(nm.style, { position: "absolute", left: th + 13 + "px", right: pw + 10 + "px", top: "0", bottom: "0", display: "flex", alignItems: "center", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" });
        const right = h("div.row", { style: `position:absolute;right:8px;top:0;bottom:0;width:${pw}px;gap:3px;justify-content:flex-end` }); const pic = icon("star", 13, GOLD); const tx = label("", compact ? 11 : 12, 900, GOLD); right.append(pic, tx);
        b.append(tile, nm, right); b.addEventListener("click", (e) => { e.stopPropagation(); select(it.key, true); }); list.append(b); rows[it.key] = { b, pic, tx };
      }
    }
  }
  function refreshList() {
    for (const k in rows) {
      const r = rows[k], on = sel === k, it = item(k); r.b.style.background = css(on ? ROW_ON : ROW); r.b.style.boxShadow = on ? `inset 0 0 0 2px ${css(GOLD)}` : "none";
      r.b.onmouseenter = () => { if (sel !== k) r.b.style.background = css(mix(ROW, ROW_ON, 0.5)); }; r.b.onmouseleave = () => { r.b.style.background = css(sel === k ? ROW_ON : ROW); };
      if (isOwned(it)) { r.pic.style.display = "none"; r.tx.textContent = "OWNED"; r.tx.style.color = css(OWNED_GREEN); }
      else { const can = stars >= it.stars; r.pic.style.display = ""; r.pic.style.background = css(can ? GOLD : MUTED); r.tx.textContent = short(it.stars); r.tx.style.color = css(can ? GOLD : MUTED); }
    }
  }
  const chip = (text, col) => { const c = label(text, 10, 700, col); Object.assign(c.style, { background: css(CHIP), borderRadius: "6px", padding: "3px 8px" }); return c; };
  function buildDetail() {
    detailHost.replaceChildren(); const it = item(sel); if (!it) return; const compact = ctx.compact, side = compact;
    const pv = side ? [Math.floor(Math.min(dw * 0.42, dh * 1.25)), dh] : [dw, PREVIEW_H]; const top = hx(it.color[0]), bottom = hx(it.color[1]);
    demo && demo.destroy(); demo = createArsenalDemo(it.key, pv[0], pv[1], ROOT); // what the item does in a match (ArsenalDemo), over the map; the gradient is the fallback
    const ground = h("div", { style: `position:absolute;left:0;top:0;width:${pv[0]}px;height:${pv[1]}px;border-radius:12px;overflow:hidden;${demo ? "background:#1e263a" : `background:linear-gradient(to bottom, ${css(mix(top, NIGHT, 0.42))}, ${css(mix(bottom, NIGHT, 0.8))})`}` });
    if (demo) ground.append(demo.canvas);
    const src = render(it); let sh = (demo ? 0.36 : 0.8) * pv[1], mw = pv[0] * (demo ? 0.28 : 0.8), sw = Math.min(mw, sh);
    if (demo && src) { sw = sh * 0.6; if (sw > mw) { sh *= mw / sw; sw = mw; } } // (the render is a sticker in the top left corner, as upstream; centred by the same translate the shake animation uses)
    const cx = demo ? 8 + sw / 2 : null, cy = demo ? 6 + sh / 2 : null, pos = demo ? `left:${cx}px;top:${cy}px` : "left:50%;top:50%";
    sticker = src ? h("img", { src, draggable: false, style: `position:absolute;${pos};width:${sw}px;height:${sh}px;object-fit:contain;transform:translate(-50%,-50%)` }) : icon(it.icon, Math.min(mw, sh) * 0.6, T.WHITE);
    if (!src) Object.assign(sticker.style, { position: "absolute", left: demo ? cx + "px" : "50%", top: demo ? cy + "px" : "50%", transform: "translate(-50%,-50%)" });
    flash = h("div", { style: `position:absolute;inset:0;border-radius:12px;background:${css(top)};opacity:0;pointer-events:none` }); ground.append(sticker, flash);
    const x0 = side ? pv[0] + 14 : 0, y0 = side ? 0 : pv[1] + 12;
    const col = h("div", { style: `position:absolute;left:${x0}px;top:${y0}px;width:${dw - x0}px;display:flex;flex-direction:column;gap:${compact ? 6 : 8}px` });
    const title = label(it.title.toUpperCase(), compact ? 18 : 24, 900, T.WHITE); Object.assign(title.style, { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" });
    const chips = h("div.row", { style: "gap:6px;flex-wrap:wrap" }); if (!compact) chips.append(chip(KIND_TAGS[it.kind] || "", T.WHITE), chip("FOREVER", OWNED_GREEN)); for (const f of it.facts) chips.append(chip(f.toUpperCase(), GOLD));
    const plain = label(it.plain, compact ? 12 : 14, 500, c8(214, 222, 240)); plain.style.whiteSpace = "normal"; plain.style.minHeight = ((compact ? 12 : 14) + 4) * 2 + "px";
    cta = h("div", { style: "display:flex;flex-direction:column;gap:8px" }); col.append(title, chips, plain, cta); detailHost.append(ground, col); buildCta();
    col.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 250, delay: 80, easing: "cubic-bezier(.33,1,.68,1)", fill: "backwards" });
  }
  function line(text, col) { const l = label(text, ctx.compact ? 11 : 12, 500, col); l.style.whiteSpace = "normal"; cta.append(l); }
  function wide(hh, fill, border, bw, lip) {
    const b = h("button", { style: `height:${hh}px;border-radius:12px;border:${bw}px solid ${css(border)};${lip ? `border-bottom:4px solid ${css(lip)};` : ""}background:${css(fill)};display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;pointer-events:auto;font:inherit` });
    b.onmouseenter = () => (b.style.filter = "brightness(1.08)"); b.onmouseleave = () => (b.style.filter = ""); cta.append(b); return b;
  }
  const words = (row, text, fs, col) => row.append(label(text, fs, 900, col, 1));
  function buildCta() {
    if (!cta) return; cta.replaceChildren(); const it = item(sel); if (!it) return; const compact = ctx.compact, bh = compact ? 38 : 48;
    if (isOwned(it)) { const b = wide(bh, [...OWNED_GREEN.slice(0, 3), 0.08], OWNED_GREEN, 2); b.disabled = true; b.style.cursor = "default"; b.append(icon("check", 18, OWNED_GREEN)); words(b, "OWNED", compact ? 15 : 17, OWNED_GREEN); line(it.kind === "boost" ? "It's always on, in every match." : "It's in your build bar in every match.", MUTED); }
    else if (stars >= it.stars) {
      const cf = confirm === it.key && performance.now() < confirmUntil, ink = cf ? GOLD_DARK : T.WHITE;
      const b = wide(bh, cf ? GOLD : mix(GREEN_BOTTOM, GREEN_TOP, 0.5), T.CLEAR, 0, cf ? GOLD_DARK : GREEN_LIP);
      words(b, cf ? "PRESS AGAIN TO SPEND" : "UNLOCK", compact ? 15 : 18, ink); b.append(icon("star", 16, cf ? ink : GOLD)); words(b, commas(it.stars), compact ? 15 : 18, ink);
      b.addEventListener("click", (e) => { e.stopPropagation(); press(it); }); line(`You have ${commas(stars)} Stars.`, MUTED);
    } else {
      const row = h("div.row", { style: "gap:4px" }); row.append(label("Earn it by playing:", compact ? 11 : 12, 500, MUTED), icon("star", 12, GOLD), label(`${commas(stars)} of ${commas(it.stars)}`, compact ? 11 : 12, 700, GOLD)); cta.append(row);
      const bar = fillBar(4, GOLD); bar.glow = false; bar.el.style.height = "8px"; bar.set_target(Math.min(1, Math.max(0.02, stars / Math.max(1, it.stars))), true); cta.append(bar.el);
    }
    if (note && performance.now() < noteUntil) line(note, noteColor);
  }
  function select(k, byPlayer) { if (!item(k)) return; if (k !== sel) { sel = k; confirm = ""; note = ""; buildDetail(); if (byPlayer) ctx.sfx("tab"); } refreshList(); }
  function say(text, col = GOLD) { note = text; noteColor = col; noteUntil = performance.now() + NOTE_S * 1000; buildCta(); }
  function setWallet(w) { if (!w) return; if (w.stars != null) stars = w.stars | 0; if (Array.isArray(w.unlocked)) { owned = new Set(w.unlocked); localStorage.setItem("fcunlocks", JSON.stringify([...owned])); } balance.textContent = commas(stars); onStars && onStars(stars); }
  async function press(it) {
    if (isOwned(it) || busy) return;
    if (stars < it.stars) { ctx.sfx("deny"); say("Not enough Stars yet.", T.RED); return; }
    if (confirm !== it.key || performance.now() >= confirmUntil) { confirm = it.key; confirmUntil = performance.now() + CONFIRM_S * 1000; ctx.sfx("click"); buildCta(); return; }
    confirm = ""; busy = true;
    try { const r = await acct.buy(it.local_id); setWallet(r.wallet || r); busy = false; if (!isOwned(it)) throw new Error(); unlocked(it); }
    catch { busy = false; ctx.sfx("deny"); say("That did not go through.", T.RED); }
  }
  function unlocked(it) {
    ctx.sfx("unlock"); say(it.title.toUpperCase() + " UNLOCKED!", GOLD); refreshList(); buildCta();
    if (it.key === sel && flash) { flash.animate([{ opacity: 0.85 }, { opacity: 0 }], { duration: 700, easing: "ease-out" });
      sticker.animate(Array.from({ length: 13 }, (_, i) => { const k = i / 12; return { transform: `translate(-50%,-50%) rotate(${-14 * (1 - k) ** 2 * Math.cos(k * Math.PI * 2.5)}deg)` }; }), { duration: 600 }); }
  }
  function tick() { const now = performance.now(); let dirty = false; if (confirm && now >= confirmUntil) { confirm = ""; dirty = true; } if (note && now >= noteUntil) { note = ""; dirty = true; } if (dirty) buildCta(); }
  const api = {
    is_open: false, ITEMS,
    async open(focus) {
      confirm = ""; note = "";
      if (!api.is_open) { api.is_open = true; root.style.display = ""; dim.animate([{ opacity: 0 }, { opacity: 1 }], 200); panel.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "scale(1)" }], { duration: 300, easing: "cubic-bezier(.2,1.4,.4,1)" }); ctx.sfx("open"); timer = setInterval(tick, 200); }
      sel = pick(focus); api.apply_layout();
      try { setWallet(await acct.wallet()); sel = pick(focus); api.apply_layout(); } catch (e) { say(e.message || "Can't reach the account server.", T.RED); }
    },
    close() { if (!api.is_open) return; api.is_open = false; clearInterval(timer); if (demo) { demo.destroy(); demo = null; } ctx.sfx("close"); const a = root.animate([{ opacity: 1 }, { opacity: 0 }], 150); a.onfinish = () => { if (!api.is_open) root.style.display = "none"; }; },
    set_wallet: setWallet,
    apply_layout() {
      if (!api.is_open) return; const compact = ctx.compact, vp = ctx.vp, ins = ctx.insets;
      const area = { x: ins.x, y: ins.y, w: vp.x - ins.x - ins.z, h: vp.y - ins.y - ins.w };
      panel.style.padding = compact ? "10px 14px" : "16px 20px"; panel.style.gap = (compact ? 8 : 12) + "px"; sub.style.fontSize = (compact ? 10 : 12) + "px";
      const lw = compact ? LIST_W_PHONE : LIST_W, chrome = compact ? 34 + 8 + 20 : 40 + 12 + 32, bodyH = Math.floor(area.h - chrome - 8);
      const listH = GROUPS.length * 18 + ITEMS.length * (compact ? ROW_H_PHONE : ROW_H) + (GROUPS.length + ITEMS.length - 1) * 4 + 6;
      if (compact) { dw = Math.min(560, Math.max(300, area.w - lw - 14 - 40)); dh = Math.min(300, Math.max(180, bodyH)); } else { dw = DETAIL_W; dh = Math.min(Math.max(320, bodyH), Math.max(320, Math.max(listH, PREVIEW_H + 250))); }
      listHost.style.width = lw + "px"; listHost.style.height = (compact ? Math.min(dh, Math.max(listH, 120)) : dh) + "px"; detailHost.style.width = dw + "px"; detailHost.style.height = dh + "px";
      balance.textContent = commas(stars); buildList(); refreshList(); buildDetail();
      const pw = lw + 14 + dw + (compact ? 28 : 40), ph = dh + chrome + (compact ? 20 : 32);
      panel.style.left = Math.floor(area.x + (area.w - pw) / 2) + "px"; panel.style.top = Math.floor(Math.max(area.y + 4, area.y + (area.h - ph) / 2)) + "px";
    },
  };
  return api;
}
