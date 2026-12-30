// The PLAY SOLO panel (client/ui/title_screen.gd _build_solo_menu + map_picker.gd): map, difficulty, bot players, your colour, START.
// Only used when the match runs in this page (offline). API: createSoloMenu(ctx, parent, {maps, thumbOf, ids, start(opts)}) -> {open(), close(), is_open}
// start({mapId, mapIndex, diff, bots, color, capitals}). Settings are remembered: solo_map, difficulty, solo_bots, player_color, solo_capitals.
import { T, css, h, label, caption, button, glass, setText } from "./theme.js";

const DIFFS = ["Relaxed", "Standard", "Brutal"];
const DIFF_BLURB = ["Gentle AI: slower growth and a long early peace.", "A fair fight: nations respect a short early peace.", "Aggressive AI that grows fast and hunts you early."];
const GRACE = [300, 180, 120]; // RoWorld human grace per difficulty (SimRules.human_grace_ticks / 10)
const BOT_OPTS = [0, 4, 9, 19, 29];
const CAPS_BLURB = "On: place a capital first; losing it can knock you out. Off: spawn and play without one.";
const BOT_BLURB = "Bot players look and play like people: 2 play smart, the rest are novices. Bot matches also give players a 30 s spawn shield.";
export const PLAYER_COLORS = ["#268cff", "#e53935", "#43a047", "#fdd835", "#8e24aa", "#fb8c00", "#00acc1", "#ec407a", "#7cb342", "#6d4c41", "#26c6da", "#ff7043"];
const TABS = ["featured", "world", "europe", "asia", "africa", "north_america", "south_america", "oceania", "antarctica", "continental", "regional", "others"];
const fmtT = (s) => { s = Math.round(s); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };

export function createSoloMenu(ctx, parent, on) {
  const root = h("div", { style: "position:absolute;inset:0;display:none;pointer-events:auto;z-index:66" }); parent.append(root);
  for (const ev of ["pointerdown", "wheel", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());
  const dim = h("div", { style: `position:absolute;inset:0;background:${css([0.01, 0.015, 0.05, 0.62])}` }); root.append(dim); dim.addEventListener("click", () => api.close());
  const panel = glass(22, 20, 18, { tint: [0.045, 0.065, 0.13, 0.95] }); Object.assign(panel.style, { position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", width: "min(440px, calc(100% - 24px))", maxHeight: "calc(100% - 24px)", overflowY: "auto", display: "flex", flexDirection: "column", gap: "12px" }); root.append(panel);
  const maps = []; let byId = new Map(), loaded = false;
  const st = { map: ctx.setting("solo_map", "world"), diff: +ctx.setting("difficulty", 1) || 1, bots: +ctx.setting("solo_bots", 0) || 0, color: ctx.setting("player_color", PLAYER_COLORS[0]), caps: ![false, "false", 0, "0"].includes(ctx.setting("solo_capitals", true)) };
  const nameOf = (id) => (byId.get(id) || {}).name || id;

  // ---- main view
  const main = h("div", { style: "display:flex;flex-direction:column;gap:12px" });
  const head = h("div.row", { style: "gap:10px;align-items:center" }); const title = label("PLAY SOLO", 17, 800, T.TEXT, 2); title.style.flex = "1";
  const x = button("", "GhostButton", "close", 44, () => api.close()); x.style.width = "44px"; x.style.padding = "0"; head.append(title, x); main.append(head);
  const mapBtn = button("", "GlassButton", "globe", 42, () => showMaps()); mapBtn.style.justifyContent = "flex-start"; main.append(mapBtn);
  const chips = (cap, opts, get, set, fmt) => { const row = h("div.row", { style: "gap:8px;flex-wrap:wrap" }), c = caption(cap); c.style.minWidth = "84px"; if (innerWidth < 520) c.style.flex = "1 0 100%"; row.append(c); const bs = opts.map((o, i) => { const b = button(fmt(o, i), "ChipButton", "", 34, () => { set(o, i); paint(); }); b.style.flex = "1"; row.append(b); return b; }); return { row, paint: () => bs.forEach((b, i) => b.classList.toggle("on", opts[i] === get())) }; };
  const dc = chips("Difficulty", [0, 1, 2], () => st.diff, (o) => { st.diff = o; ctx.set_setting("difficulty", o); }, (o, i) => DIFFS[i]);
  const dd = label("", 12, 500, T.TEXT_2); Object.assign(dd.style, { textAlign: "center", whiteSpace: "pre-line" });
  const bc = chips("Bot players", BOT_OPTS, () => st.bots, (o) => { st.bots = o; ctx.set_setting("solo_bots", o); }, (o) => (o === 0 ? "Off" : String(o)));
  const kc = chips("Capitals", [true, false], () => st.caps, (o) => { st.caps = o; ctx.set_setting("solo_capitals", o); }, (o) => (o ? "On" : "Off")); // CUSTOM (owner 2026-12-30): capitals are a solo-only option
  const kd = label(CAPS_BLURB, 12, 500, T.TEXT_3); Object.assign(kd.style, { textAlign: "center", whiteSpace: "normal" });
  const bd = label(BOT_BLURB, 12, 500, T.TEXT_3); Object.assign(bd.style, { textAlign: "center", whiteSpace: "normal" });
  const cr = h("div.row", { style: "gap:8px;align-items:center;flex-wrap:wrap" }), cc = caption("Your colour"); cc.style.minWidth = "84px"; if (innerWidth < 520) cc.style.flex = "1 0 100%"; const grid = h("div", { style: "display:grid;grid-template-columns:repeat(6,1fr);gap:6px;flex:1" }); cr.append(cc, grid);
  const sws = PLAYER_COLORS.map((hx) => { const b = h("button", { style: `height:34px;border-radius:8px;border:0;cursor:pointer;background:${hx}` }); b.addEventListener("click", (e) => { e.stopPropagation(); st.color = hx; ctx.set_setting("player_color", hx); paint(); }); grid.append(b); return b; });
  const go = button("START", "PrimaryButton", "play", 58, () => { if (!loaded) return; const e = byId.get(st.map) || byId.get("world"); api.close(); on.start({ mapId: e.id, mapIndex: e.index, diff: st.diff, bots: st.bots, color: st.color, capitals: st.caps }); }); go.style.fontSize = "19px";
  main.append(dc.row, dd, bc.row, bd, kc.row, kd, cr, go); panel.append(main);
  function paint() {
    setText(mapBtn, "Map:  " + nameOf(st.map)); dc.paint(); bc.paint(); kc.paint();
    dd.textContent = DIFF_BLURB[st.diff] + "\nNations leave you alone for " + fmtT(GRACE[st.diff]) + ".";
    sws.forEach((b, i) => { const on = PLAYER_COLORS[i].toLowerCase() === String(st.color).toLowerCase(); b.style.outline = on ? "3px solid #fff" : "none"; b.style.outlineOffset = "-3px"; });
  }

  // ---- map picker view
  const pick = h("div", { style: "display:none;flex-direction:column;gap:12px" }); panel.append(pick);
  const ph = h("div.row", { style: "gap:10px;align-items:center" }), pt = label("CHOOSE A MAP", 20, 800, T.TEXT, 3); pt.style.flex = "1";
  const back = button("", "GhostButton", "close", 44, () => showMain()); back.style.width = "44px"; back.style.padding = "0"; ph.append(pt, back); pick.append(ph);
  const tabsEl = h("div.row", { style: "gap:6px;flex-wrap:wrap" }); pick.append(tabsEl);
  const gridEl = h("div", { style: "display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;max-height:min(560px,64vh);overflow-y:auto;padding:2px" }); pick.append(gridEl);
  const foot = label("Made with Natural Earth and NOAA ETOPO1 data (public domain)", 11, 500, T.TEXT_3); foot.style.textAlign = "center"; pick.append(foot);
  let tab = "featured", tabBtns = [];
  function cats() { const seen = new Set(); for (const m of maps) for (const c of m.categories || []) seen.add(c); return TABS.filter((t) => seen.has(t)); /* (the OpenFront maps carry sub-tags such as arcade and cosmic: they sit under Others, as in Godot) */ }
  function showTabs() { tabsEl.textContent = ""; tabBtns = cats().map((c) => { const b = button(c.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" "), "ChipButton", "", 36, () => { tab = c; fillGrid(); }); b.style.fontSize = "14px"; b._c = c; tabsEl.append(b); return b; }); }
  function fillGrid() {
    tabBtns.forEach((b) => b.classList.toggle("on", b._c === tab)); gridEl.textContent = "";
    for (const m of maps.filter((q) => (q.categories || []).includes(tab))) {
      const c = h("button", { style: `display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:12px;cursor:pointer;text-align:left;color:inherit;font:inherit;background:rgba(255,255,255,.05);border:2px solid ${m.id === st.map ? css(T.CYAN) : "rgba(255,255,255,.12)"}` });
      const im = h("img", { style: "width:100%;aspect-ratio:296/164;object-fit:cover;border-radius:6px;background:#1a2a44", draggable: false }); const src = on.thumbOf(m.id); if (src) im.src = src;
      const nm = label(m.name, 16, 800, T.TEXT); nm.style.whiteSpace = "nowrap"; nm.style.overflow = "hidden"; nm.style.textOverflow = "ellipsis";
      const sub = label(`${m.width}×${m.height} · ${m.nations} nations · ${m.default_tribes} tribes`, 12, 500, T.TEXT_3); sub.style.whiteSpace = "normal";
      c.append(im, nm, sub); c.addEventListener("click", (e) => { e.stopPropagation(); st.map = m.id; ctx.set_setting("solo_map", m.id); showMain(); }); gridEl.append(c);
      if (!src) { const t = setInterval(() => { const s = on.thumbOf(m.id); if (s) { im.src = s; clearInterval(t); } else if (!root.isConnected || pick.style.display === "none") clearInterval(t); }, 300); }
    }
  }
  function showMaps() { main.style.display = "none"; pick.style.display = "flex"; panel.style.width = "min(1040px, calc(100% - 24px))"; const m = byId.get(st.map); tab = m && (m.categories || []).includes(tab) ? tab : m && m.categories ? m.categories[0] : "featured"; showTabs(); fillGrid(); }
  function showMain() { pick.style.display = "none"; main.style.display = "flex"; panel.style.width = "min(440px, calc(100% - 24px))"; paint(); }

  async function load() {
    if (loaded) return;
    try {
      const idx = await (await fetch(`${on.maps}/index.json`)).json(), order = on.ids ? await on.ids() : idx.maps.map((m) => m.id);
      for (const m of idx.maps) { const e = { ...m, index: order.indexOf(m.id) }; maps.push(e); byId.set(m.id, e); }
      // the imported OpenFront maps (index.json "others", sim/upstream_maps.gd ids()): one small json each, listed under their own categories
      const rest = await Promise.allSettled((idx.others || []).map(async (id) => { const r = await fetch(`${on.maps}/${id}.json`); if (!r.ok) throw new Error(id); const m = await r.json(); return { id: String(id), name: m.name || String(id), categories: m.categories || ["others"], width: m.width, height: m.height, nations: Array.isArray(m.nations) ? m.nations.length : (m.nations | 0), default_tribes: m.default_tribes | 0 }; }));
      for (const r of rest) if (r.status === "fulfilled") { const e = { ...r.value, index: order.indexOf(r.value.id) }; maps.push(e); byId.set(e.id, e); }
      if (!byId.has(st.map)) st.map = "world"; loaded = true; paint();
    } catch (e) { setText(mapBtn, "Map:  (could not load the list)"); }
  }
  const api = {
    is_open: false,
    open() { api.is_open = true; root.style.display = ""; showMain(); load(); panel.animate([{ opacity: 0, transform: "translate(-50%,-50%) scale(.94)" }, { opacity: 1, transform: "translate(-50%,-50%) scale(1)" }], { duration: 250, easing: "cubic-bezier(.34,1.56,.64,1)" }); ctx.sfx && ctx.sfx("open"); },
    close() { if (!api.is_open) return; api.is_open = false; root.style.display = "none"; ctx.sfx && ctx.sfx("close"); },
  };
  return api;
}
