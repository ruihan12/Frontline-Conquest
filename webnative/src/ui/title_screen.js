// Port of client/ui/title_screen.gd (TitleScreen) with arsenal_button.gd / crate_button.gd: the backdrop (the World map
// drifting under the INK vignette, as the loading page; the Godot title runs a live AI match there, which needs the sim),
// the compass emblem, the gradient wordmark with its entry and shine sweep, the CONQUER THE WORLD tag, the dock (greeting,
// PLAY SOLO, Account, help, PUBLIC MATCHES, Casual / Ranked, one Quick Play card per kind), the Arsenal and Crates buttons
// top right, the credits and the version. The party panel and the windows (account, arsenal, crates) are their own files.
import { T, css, h, label, caption, icon, iconUrl, glass, button, setText, uiRoot, onLayout, viewport, ASSET_ROOT, commas } from "./theme.js";
import { createChest } from "./chest_view.js";

export const VERSION = "v1.2.4.23-web";
const NAME = "FRONTLINE CONQUEST", TAG = "CONQUER THE WORLD", WORD_MAX_W = 0.62, JOIN_CLOSE_S = 5;
const CREDITS = "A port of RoWorld  ·  © OpenFront and Contributors  ·  Music by Rodrigo Flores  ·  GNU AGPL v3, no warranty: See Help & Credits";
const CREDITS_PORTRAIT = "© OpenFront and Contributors  ·  AGPL v3";
const CREDITS_SHORT = "© OpenFront and Contributors  ·  Music: Rodrigo Flores  ·  GNU AGPL v3";
const INK = [0.01, 0.015, 0.05, 1];
const KIND_TITLE = { team: "TEAM GAME", world: "WORLD", ranked: "RANKED MATCH", ranked_world: "RANKED WORLD", ranked_team: "RANKED TEAM GAME" };
export const modeOf = (lb) => { const m = lb.mode || "ffa"; if (lb.ranked) return m === "team" ? "ranked_team" : m === "world" ? "ranked_world" : "ranked"; return m === "team" || m === "world" ? m : "ffa"; };
export const joinArgs = (kind) => ({ team: ["teams", false], world: ["world", false], ranked: ["ffa", true], ranked_world: ["world", true], ranked_team: ["teams", true] })[kind] || ["ffa", false];
const isRanked = (k) => k.startsWith("ranked");
const fmtTime = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const GOLD = "rgb(255,200,61)", GOLD_LIGHT = "rgb(255,232,160)";

/** a corner button (ArsenalButton / CrateButton): rays, glow, the art, a sparkle and the gold pill; stars: the badge */
function cornerButton(art, text, withBadge, onClick) {
  const S = 132;
  const root = h("div", { style: `position:absolute;width:${S}px;height:${S * 1.08}px;pointer-events:auto;cursor:pointer` });
  const body = h("div", { style: "position:absolute;inset:0;transition:transform .12s ease-out" }); root.append(body);
  const img = (src, st) => { const e = h("img", { src, draggable: false, style: "position:absolute;pointer-events:none;" + st }); body.append(e); return e; };
  // (the white art tinted GOLD as Godot's modulate does: a mask painted in gold)
  const tint = (src, st) => { const e = h("div", { style: `position:absolute;pointer-events:none;background:rgb(255,200,61);-webkit-mask:url("${src}") center/100% 100% no-repeat;mask:url("${src}") center/100% 100% no-repeat;` + st }); body.append(e); return e; };
  const rays = tint(`${ASSET_ROOT}/rw/crate/rays.svg`, "opacity:.16");
  const glow = tint(`${ASSET_ROOT}/rw/crate/glow.svg`, "opacity:.5");
  let shade = null, main, chest = null;
  if (art === "arsenal") {
    const mk = (bg) => { const e = h("div", { style: `position:absolute;-webkit-mask:url("${iconUrl("arsenal")}") center/contain no-repeat;mask:url("${iconUrl("arsenal")}") center/contain no-repeat;background:${bg}` }); body.append(e); return e; };
    shade = mk("rgba(60,34,0,.75)"); main = mk("linear-gradient(to bottom, rgb(255,232,160), rgb(240,150,30))");
  } else {
    main = img(`${ASSET_ROOT}/rw/crate/crate_icon.svg`, ""); // (the flat icon until the 3D chest is ready, or for good without WebGL)
    let tries = 0; // (a lost GL context shows the flat icon, then the chest is rebuilt once; ?chest=0 keeps the flat icon)
    const mkChest = () => { try { chest = createChest(`${ASSET_ROOT}/rw/crate/`, (err) => { if (!err && chest) { main.style.display = "none"; body.insertBefore(chest.canvas, spark); Object.assign(chest.canvas.style, { position: "absolute", pointerEvents: "none" }); size(); } }, () => { chest = null; main.style.display = ""; if (tries++ < 1) setTimeout(mkChest, 2000); }); } catch (e) { chest = null; } };
    if (new URLSearchParams(location.search).get("chest") !== "0") mkChest();
  }
  const spark = img(`${ASSET_ROOT}/rw/crate/sparkle.svg`, "opacity:0");
  const pill = h("div", { style: `position:absolute;display:flex;align-items:center;justify-content:center;background:rgb(249,187,75);border:2px solid rgba(70,40,6,.8);font-weight:800;color:rgb(46,26,4);white-space:nowrap` }); pill.textContent = text; body.append(pill);
  let badge = null, badgeT = null; if (withBadge) { badge = h("div", { style: `position:absolute;display:none;align-items:center;gap:3px;background:rgb(20,28,52);border:2px solid ${GOLD};white-space:nowrap` }); const bi = h("span", { style: `display:inline-block;background:${GOLD};-webkit-mask:url("${iconUrl("star")}") center/contain no-repeat;mask:url("${iconUrl("star")}") center/contain no-repeat` }); badgeT = h("span", { style: `font-weight:800;color:${GOLD_LIGHT}` }); badge.append(bi, badgeT); badge._i = bi; body.append(badge); }
  let k = 1, s = S, cy = S * 0.46, t = 0, hover = false, stars = -1;
  const place = (e, cx, cyy, w, hh) => Object.assign(e.style, { left: cx - w / 2 + "px", top: cyy - hh / 2 + "px", width: w + "px", height: hh + "px" });
  function size() {
    s = S * k; cy = s * 0.46; root.style.width = s + "px"; root.style.height = s * 1.08 + "px";
    place(rays, s / 2, cy, s * 1.4, s * 1.4); place(glow, s / 2, cy, s * 1.2, s * 1.1);
    if (art === "arsenal") { place(main, s / 2, cy, s * 0.7, s * 0.7); place(shade, s / 2, cy + s * 0.03, s * 0.7, s * 0.7); } else { place(main, s / 2, cy, s * 0.8, s * 0.8); if (chest) place(chest.canvas, s / 2, cy, s * 0.95, s * 0.95); }
    place(spark, s * 0.66, cy - s * 0.2, s * 0.14, s * 0.14);
    const pw = s * 0.86, ph = Math.max(22, s * 0.22); Object.assign(pill.style, { width: pw + "px", height: ph + "px", left: s / 2 - pw / 2 + "px", top: s * 1.08 - ph + "px", borderRadius: ph / 2 + "px", fontSize: Math.floor(ph * 0.56) + "px" });
    if (badge) { const bh = Math.max(20, s * 0.2); Object.assign(badge.style, { height: bh + "px", minWidth: bh * 1.8 + "px", borderRadius: bh / 2 + "px", padding: `0 ${bh * 0.35}px`, left: s * 0.78 + "px", top: s * 0.12 - bh / 2 + "px", transform: "translateX(-50%)" }); Object.assign(badge._i.style, { width: bh * 0.6 + "px", height: bh * 0.6 + "px" }); badgeT.style.fontSize = Math.floor(bh * 0.62) + "px"; }
  }
  root.addEventListener("pointerenter", () => { hover = true; body.style.transform = "scale(1.06)"; });
  root.addEventListener("pointerleave", () => { hover = false; body.style.transform = ""; });
  root.addEventListener("pointerdown", (e) => { e.stopPropagation(); body.style.transform = "scale(.94)"; });
  root.addEventListener("pointerup", () => (body.style.transform = hover ? "scale(1.06)" : ""));
  root.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  size();
  return {
    el: root,
    set_scale_k(v) { if (v !== k) { k = v; size(); } },
    size_px: () => [S * k, S * k * 1.08],
    set_stars(n) { if (!badge) return; badge.style.display = n == null ? "none" : "flex"; if (n == null || n === stars) return; const grew = stars >= 0 && n > stars; stars = n; badgeT.textContent = commas(n); if (grew) badge.animate([{ transform: "translateX(-50%) scale(1.5)" }, { transform: "translateX(-50%) scale(1)" }], { duration: 500, easing: "cubic-bezier(.3,1.6,.5,1)" }); },
    update(dt) {
      t += dt; const bob = Math.sin(t * 2 + (art === "arsenal" ? 0 : 1)) * s * 0.018;
      if (art === "arsenal") { const rot = Math.sin(t * 1.3) * 3; main.style.transform = shade.style.transform = `translateY(${bob}px) rotate(${rot}deg)`; } else if (chest && chest.ready()) chest.tick(dt); else { const w = t % 2.4, k2 = w < 0.7 ? 1 - w / 0.7 : 0; main.style.transform = `translateY(${bob}px) rotate(${Math.sin(w * 32) * 5 * k2}deg)`; }
      glow.style.opacity = 1 - (0.56 - 0.12 * (0.5 + 0.5 * Math.sin(t * 3.2)));
      rays.style.transform = `rotate(${(-t * 12) % 360}deg)`;
      const kk = ((t + (art === "arsenal" ? 0 : 1.3)) % 2.6) / 0.9; if (kk < 1) { spark.style.opacity = Math.sin(kk * Math.PI) * 0.9; spark.style.transform = `translateY(${bob}px) rotate(${kk * 90}deg)`; } else spark.style.opacity = 0;
    },
  };
}

/** hooks: soloPlay(), joinKind(kind), leaveLine(), retry(), openHelp(), openAccount(), openArsenal(), openCrates(), signedIn(), username(),
 *  stars() (null: unknown), quick() -> {state: idle|line|going, mode, since}, hub() -> {status, lobbies, kinds, ranked_kinds, at, inParty, isLeader} */
export function createTitleScreen(ctx, hooks) {
  const root = h("div", { style: "position:absolute;inset:0;pointer-events:none;overflow:hidden" }); uiRoot().append(root);
  // ---- backdrop
  const map = h("div", { style: `position:absolute;inset:-6%;background:url("img/world.jpg") center/cover no-repeat;animation:fcdrift 80s ease-in-out infinite alternate` });
  const st = document.createElement("style"); st.textContent = "@keyframes fcdrift{from{transform:scale(1.08) translate(-1.5%,-1%)}to{transform:scale(1.16) translate(1.5%,1%)}}"; document.head.append(st);
  const vignette = h("div", { style: `position:absolute;inset:0;background:${css(INK)};-webkit-mask:url("${ASSET_ROOT}/rw/ui_shapes/title_vignette.png") center/100% 100% no-repeat;mask:url("${ASSET_ROOT}/rw/ui_shapes/title_vignette.png") center/100% 100% no-repeat` });
  const bottomShade = h("div", { style: `position:absolute;left:0;right:0;top:50%;bottom:0;background:linear-gradient(to bottom, ${css(INK, 0)}, ${css(INK, 0.8)})` });
  const topShade = h("div", { style: "position:absolute;left:0;right:0;top:0;height:50%;background:linear-gradient(to bottom, rgba(1,3,9,.92), rgba(1,3,9,.6) 55%, rgba(1,3,9,0))" });
  const fade = h("div", { style: "position:absolute;inset:0;background:rgba(1,2,8,.72);opacity:0" });
  const glowImg = h("img", { src: `${ASSET_ROOT}/rw/ui_shapes/title_glow.png`, draggable: false, style: "position:absolute;pointer-events:none;opacity:0" });
  root.append(map, vignette, bottomShade, topShade, glowImg, fade);
  // ---- head: emblem, wordmark, tag
  const head = h("div", { style: "position:absolute;left:0;right:0;display:flex;flex-direction:column;align-items:center;pointer-events:none" });
  const emblem = h("canvas", { style: "opacity:0" });
  const word = h("div", { style: "font-weight:900;white-space:nowrap;line-height:1.05;-webkit-background-clip:text;background-clip:text;color:transparent;opacity:0;position:relative" }); word.textContent = NAME;
  const wordShadow = h("div", { style: "position:absolute;inset:0;color:rgb(0,5,20);opacity:.5;filter:blur(1.5px);z-index:-1;white-space:nowrap;font-weight:900" }); wordShadow.textContent = NAME;
  const wordWrap = h("div", { style: "position:relative;isolation:isolate" }); wordWrap.append(wordShadow, word);
  const tagRow = h("div.row", { style: "gap:16px;opacity:0" });
  const tagL = h("div", { style: `height:2px;width:72px;background:linear-gradient(to right, ${css(T.AMBER, 0)}, ${css(T.AMBER, 0.85)})` }), tagR = h("div", { style: `height:2px;width:72px;background:linear-gradient(to right, ${css(T.AMBER, 0.85)}, ${css(T.AMBER, 0)})` });
  const tag = label(TAG, 15, 600, [0.86, 0.89, 0.97, 1], 6); tagRow.append(tagL, tag, tagR);
  head.append(emblem, wordWrap, tagRow); root.append(head);
  const baseGrad = "linear-gradient(180deg, rgb(255,255,255) 18%, rgb(255,204,133) 84%)"; word.style.backgroundImage = baseGrad;
  function drawEmblem(px) {
    const dpr = Math.min(3, devicePixelRatio || 1) * (ctx.ui_scale || 1); emblem.width = emblem.height = Math.round(px * dpr); emblem.style.width = emblem.style.height = px + "px";
    const g = emblem.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); const k = px / 80, o = px / 2;
    g.fillStyle = "rgb(26,41,82)"; g.strokeStyle = "rgba(255,255,255,.25)"; g.lineWidth = 2; g.beginPath(); g.roundRect(1, 1, px - 2, px - 2, 20 * k); g.fill(); g.stroke();
    g.strokeStyle = css(T.AMBER); g.lineWidth = 3 * k; g.beginPath(); g.arc(o, o, 26 * k, 0, 6.2832); g.stroke();
    for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2, d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0]]; g.fillStyle = i % 2 === 0 ? "#fff" : "rgb(140,191,255)"; g.beginPath(); g.moveTo(o + d[0] * 30 * k, o + d[1] * 30 * k); g.lineTo(o + n[0] * 6 * k, o + n[1] * 6 * k); g.lineTo(o - n[0] * 6 * k, o - n[1] * 6 * k); g.closePath(); g.fill(); }
    g.fillStyle = "rgb(242,89,77)"; g.beginPath(); g.arc(o, o, 5 * k, 0, 6.2832); g.fill();
  }
  // ---- dock
  const dock = glass(20, 18, 18); Object.assign(dock.style, { position: "absolute", left: "50%", transform: "translateX(-50%)", opacity: 0 }); root.append(dock);
  dock.addEventListener("pointerdown", (e) => e.stopPropagation());
  const dv = h("div", { style: "display:flex;flex-direction:column;gap:12px" }); dock.append(dv);
  const greet = label("", 13, 500, T.TEXT_2); greet.style.textAlign = "center"; dv.append(greet);
  const row = h("div.row", { style: "gap:10px" }); dv.append(row);
  const solo = button("PLAY SOLO", "PrimaryButton", "play", 58, () => hooks.soloPlay()); Object.assign(solo.style, { flex: "1", fontSize: "19px" });
  const accountBtn = button("Account", "GlassButton", "", 42, () => hooks.openAccount());
  const help = button("", "GlassButton", "help", 62, () => hooks.openHelp()); Object.assign(help.style, { width: "62px", padding: "0", justifyContent: "center" }); help.title = "How to play";
  row.append(solo, accountBtn, help);
  const div = h("div.row", { style: "gap:10px" }); const line = () => h("div", { style: "flex:1;height:1px;background:rgba(255,255,255,.1)" });
  div.append(line(), caption("Public matches", 11, T.CYAN), line()); dv.append(div);
  let rankedView = !!ctx.setting("mp_ranked", false);
  const modeRow = h("div.row", { style: "gap:8px;display:none" }); const modeChips = [];
  for (let i = 0; i < 2; i++) { const c = button(i ? "Ranked" : "Casual", "ChipButton", "", 32, () => setRanked(i === 1)); c.style.flex = "1"; modeChips.push(c); modeRow.append(c); }
  dv.append(modeRow);
  const cardsBox = h("div", { style: "display:flex;flex-direction:column;gap:10px" }); dv.append(cardsBox);
  const cards = [0, 1, 2].map((i) => lobbyCard(i)); for (const c of cards) cardsBox.append(c.btn);
  // CUSTOM (owner 2027-01-01, "make it on the title screen"): the Windows app, a slim row at the bottom of the dock (zip at the same address whatever the version)
  const dlBtn = button("Download for Windows", "GhostButton", "globe", 34, () => { location.href = "/download/FrontlineConquest-win64.zip"; }); dlBtn.style.fontSize = "12px"; dlBtn.style.justifyContent = "center"; dv.append(dlBtn);
  function setRanked(on) { modeChips.forEach((c, j) => c.classList.toggle("on", (j === 1) === on)); if (on === rankedView) return; rankedView = on; ctx.set_setting("mp_ranked", on); refreshMp(); }
  modeChips.forEach((c, j) => c.classList.toggle("on", (j === 1) === rankedView));
  function lobbyCard(i) {
    const btn = button("", i === 0 ? "PublicButton" : "GlassButton", "", 74, () => onCard(card, i)); btn.style.justifyContent = "flex-start"; btn.style.padding = "0 12px 0 10px"; btn.style.gap = "12px";
    if (btn._t) btn._t.remove();
    const thumb = h("img", { style: "width:96px;height:56px;object-fit:contain;border-radius:5px;display:none;flex:0 0 auto", draggable: false });
    const uic = icon("users", 22, T.CYAN);
    const mv = h("div", { style: "display:flex;flex-direction:column;gap:1px;flex:1;min-width:0;text-align:left" });
    const title = label("PUBLIC MATCH", 15, 800, T.TEXT, 2); Object.assign(title.style, { overflow: "hidden", textOverflow: "ellipsis" });
    const sr = h("div.row", { style: "gap:6px" }); const dot = h("span", { style: `width:7px;height:7px;border-radius:4px;flex:0 0 auto;background:${css(T.TEXT_3)}` });
    const status = label("Connecting…", 12, 500, T.TEXT_2); Object.assign(status.style, { overflow: "hidden", textOverflow: "ellipsis", minWidth: "60px" }); sr.append(dot, status); mv.append(title, sr);
    const pill = h("div", { style: `padding:3px 10px;border-radius:999px;flex:0 0 auto` }); const pl = label("JOIN", 11, 800, T.CYAN, 1); pill.append(pl);
    btn.append(thumb, uic, mv, pill); btn.style.display = i === 0 ? "" : "none";
    const card = { btn, thumb, icon: uic, title, dot, status, pill, pl, mode: "", lobby: null, pillC: null };
    pillColor(card, T.CYAN); return card;
  }
  function pillColor(c, col) { if (c.pillC === col) return; c.pillC = col; c.pill.style.background = css(col, 0.14); c.pill.style.border = `1px solid ${css(col, 0.5)}`; c.pl.style.color = css(col); }
  function onCard(card, i) {
    const mode = card.mode;
    if (mode) { if (isRanked(mode) && !hooks.signedIn()) { hooks.openAccount(); return; } const q = hooks.quick(); if (q.state === "line" && q.mode === mode) hooks.leaveLine(); else if (q.state === "idle") hooks.joinKind(mode); }
    else if (i === 0) hooks.retry();
  }
  let tight = false;
  function refreshMp() {
    const hub = hooks.hub();
    if (hub.lobbies) { refreshCards(hub); return; }
    modeRow.style.display = "none"; for (let i = 1; i < cards.length; i++) cards[i].btn.style.display = "none";
    const c = cards[0]; c.btn.style.display = ""; c.thumb.style.display = "none"; c.icon.style.display = ""; c.lobby = null; c.mode = "";
    let dot = T.TEXT_3, text = "", join = "JOIN", click = true;
    if (hub.status === "connecting") { dot = T.AMBER; text = ctx.compact ? "Connecting…" : "Connecting to server…"; join = "RETRY"; }
    else if (hub.status !== "connected") { text = ctx.compact ? "Offline" : "Offline  ·  play solo later"; join = "RETRY"; }
    else { dot = T.GREEN; text = "Server online"; join = ""; click = false; }
    c.title.textContent = "PUBLIC MATCH"; c.pill.style.display = join ? "" : "none"; c.pl.textContent = join; pillColor(c, hub.status === "connected" ? T.CYAN : T.TEXT_2);
    c.status.textContent = text; c.dot.style.background = css(dot); c.btn.disabled = !click; c.title.style.color = css(hub.status === "connected" ? T.TEXT : T.TEXT_2);
  }
  const leftOf = (lb, el) => (lb.waiting ? lb.starts_in || 0 : Math.max(0, (lb.starts_in || 0) - el));
  function refreshCards(hub) {
    const el = (performance.now() - (hub.at || performance.now())) / 1000, open = [];
    for (const lb of hub.lobbies) { if (!lb || lb.live) continue; const left = leftOf(lb, el); if ((!(lb.max > 0) || (lb.players || 0) < lb.max) && lb.joinable !== false && (lb.waiting || Math.ceil(left) > JOIN_CLOSE_S)) open.push(lb); }
    const soonest = {}; let hasTeam = false; for (const lb of open) { const k = modeOf(lb); if (!soonest[k]) soonest[k] = lb; hasTeam = hasTeam || k === "team"; }
    const cardsOf = Object.assign({}, soonest); const w = soonest.world, f = soonest.ffa; const fixedRooms = Object.keys(hub.kind_rooms || {}).length > 0; if (!fixedRooms && w && (!f || (w.starts_in || 0) < (f.starts_in || 0))) cardsOf.ffa = w;
    let kinds = Array.isArray(hub.kinds) ? hub.kinds : hasTeam ? ["ffa", "team"] : ["ffa"];
    const rk = Array.isArray(hub.ranked_kinds) ? hub.ranked_kinds : []; modeRow.style.display = rk.length ? "flex" : "none";
    if (rankedView && rk.length) kinds = rk.map((k) => (k === "team" ? "ranked_team" : k === "world" ? "ranked_world" : "ranked"));
    tight = ctx.compact && kinds.length >= 3;
    cards.forEach((card, i) => { const kind = kinds[i] || ""; card.mode = kind; card.btn.style.display = kind ? "" : "none"; if (!kind) { card.lobby = null; return; } card.lobby = cardsOf[kind] || null; refreshKind(card, kind, card.lobby, el, hub); });
  }
  function refreshKind(card, kind, l, el, hub) {
    const q = hooks.quick(), ps = q.state || "idle", mine = ps !== "idle" && q.mode === kind, busyOther = ps !== "idle" && !mine, follower = hub.inParty && !hub.isLeader, going = mine && ps === "going" && q.info;
    let mapId = null, mapName = null;
    if (going) { mapId = q.info.map || ""; mapName = q.info.map_name || ""; } else if (kind === "world" || kind === "ranked_world") { mapId = "world"; mapName = "World"; } else if (mine && ps === "line") mapId = null; else if (l) { mapId = l.map || ""; mapName = l.map_name || l.map || ""; }
    let nextMap = null; if ((kind === "ffa" || kind === "ranked") && !going) { nextMap = mapName; mapId = null; mapName = null; }
    if (tight) { card.icon.style.display = card.thumb.style.display = "none"; card.title.textContent = going ? String(mapName || mapId).toUpperCase() : KIND_TITLE[kind] || "PUBLIC MATCH"; }
    else if (mapId) { const src = hooks.thumb ? hooks.thumb(mapId) : ""; card.thumb.src = src || ""; card.thumb.style.display = src ? "" : "none"; card.icon.style.display = src ? "none" : ""; card.title.textContent = String(mapName || mapId).toUpperCase(); }
    else { card.icon.style.display = ""; card.thumb.style.display = "none"; card.title.textContent = KIND_TITLE[kind] || "PUBLIC MATCH"; }
    if (isRanked(kind) && !going) card.title.textContent = KIND_TITLE[kind];
    const teamKind = kind === "team" || kind === "ranked_team"; if (teamKind && !(tight && going)) card.title.textContent = KIND_TITLE[kind]; // (TEAM GAME / RANKED TEAM GAME, the map goes in the line under it)
    let teams = null; if (l && (modeOf(l) === "team" || modeOf(l) === "ranked_team") && l.teams != null && String(l.teams) !== "") teams = typeof l.teams === "number" ? `${l.teams} Teams` : l.teams === "Humans Vs Nations" && ctx.compact ? "H vs N" : String(l.teams);
    let text = "";
    const since = q.since ? fmtTime((performance.now() - q.since) / 1000) : "0:00";
    if (mine && ps === "line") text = ctx.compact ? "In line  ·  " + since : "Waiting for a free seat  ·  " + since;
    else if (mine) text = ps === "going" ? "Joining…" : "Finding a seat…";
    else if (l) {
      const waiting = !!l.waiting, left = Math.max(0, Math.ceil(leftOf(l, el))), np = l.players || 0, mx = l.max || 0, players = `${np} / ${mx} players`, when = waiting ? "waiting for players" : fmtTime(left);
      const mapPart = teamKind && mapName ? String(mapName) : "";
      if (teams) { const sh = mapPart ? (waiting ? "waiting" : fmtTime(left)) : when; text = (mapPart ? mapPart + (ctx.compact ? " · " : "  ·  ") : "") + (ctx.compact ? `${teams} · ${np}/${mx} · ${sh}` : `${teams}  ·  ${mapPart ? np + " / " + mx : players}  ·  ${sh}`); } // (with the map in front the line gets "0 / 6  ·  waiting" so it fits the card)
      else if (mapPart) text = mapPart + (ctx.compact ? ` · ${np}/${mx} · ${waiting ? "waiting" : fmtTime(left)}` : `  ·  ${np} / ${mx}  ·  ${waiting ? "waiting" : "starts in " + fmtTime(left)}`);
      else { text = ctx.compact ? `${np}/${mx}  ·  ${when}` : `${players}  ·  ${waiting ? "waiting for players" : "starts in " + when}`; if (nextMap) text = (ctx.compact ? "" : "Next: ") + nextMap + "  ·  " + text; }
    } else text = ctx.compact ? "Next match soon" : "Next match opening soon";
    if (tight && mine && ps === "line") text = "In line  ·  " + since + "  ·  tap to cancel";
    const logIn = isRanked(kind) && !hooks.signedIn() && !mine; if (logIn) text = (teamKind && mapName ? String(mapName) + "  ·  " : "") + (ctx.compact ? "Log in to play" : "Log in to play ranked");
    card.status.textContent = text; card.dot.style.background = css(l || mine ? T.GREEN : T.AMBER); card.pill.style.display = tight ? "none" : "";
    let pill = "JOIN"; if (follower) pill = "LEADER"; else if (mine && ps === "line") pill = "CANCEL"; else if (mine) pill = "…"; else if (logIn) pill = "LOG IN"; else if (teams && !ctx.compact) pill = "JOIN TEAMS";
    card.pl.textContent = pill; pillColor(card, logIn ? T.AMBER : T.CYAN); card.title.style.color = css(T.TEXT);
    card.btn.disabled = !(logIn || (!follower && !busyOther && (ps === "idle" || (mine && ps === "line"))));
  }
  // ---- credits, version, corner buttons
  const credits = label(CREDITS, 11, 500, [...T.TEXT_3.slice(0, 3), 0.85], 1); Object.assign(credits.style, { position: "absolute", left: "0", right: "0", textAlign: "center", opacity: 0 }); root.append(credits);
  // (the version is the HUD's own tag on every screen: src/ui/theme.js versionTag, client_hud.gd _add_version_tag)
  const arsenal = cornerButton("arsenal", "ARSENAL", true, () => hooks.openArsenal()); arsenal.el.style.opacity = 0;
  const crates = cornerButton("crate", "CRATES", false, () => hooks.openCrates()); crates.el.style.opacity = 0;
  root.append(arsenal.el, crates.el);
  // ---- layout (TitleScreen.apply_layout)
  let wordPx = 120, wordSpacing = 14, wordTarget = 14;
  function sizeWord(px) { wordPx = px; wordTarget = wordSpacing = Math.floor(px * 0.12); for (const e of [word, wordShadow]) { e.style.fontSize = px + "px"; e.style.letterSpacing = wordSpacing + "px"; } wordShadow.style.transform = `translateY(${Math.round(px * 0.02)}px)`; wordShadow.style.webkitTextStroke = `${Math.floor(px * 0.06)}px rgb(0,5,20)`; }
  const clusterW = () => { arsenal.set_scale_k(1); crates.set_scale_k(1); return ctx.insets.z + 28 + crates.size_px()[0] + 6 + arsenal.size_px()[0]; };
  function layout() {
    const vp = viewport(); ctx.vp = vp; ctx.compact = vp.y < 560 || vp.x < 900; const compact = ctx.compact;
    let px = Math.max(44, Math.min(132, Math.min(vp.x * 0.078, vp.y * 0.15))); sizeWord(px);
    let cap = vp.x * WORD_MAX_W; if (!compact) cap = Math.min(cap, 2 * (vp.x * 0.5 - clusterW() - 24)); else if (vp.x >= vp.y) { arsenal.set_scale_k(0.6); crates.set_scale_k(0.6); cap = Math.min(cap, 2 * (vp.x * 0.5 - (Math.max(14, ctx.insets.z * 0.45) + crates.size_px()[0] + 10 + arsenal.size_px()[0]) - 12)); } // (the corner buttons sit beside the wordmark on a landscape phone)
    let wNow = word.offsetWidth || px * 9; if (wNow > cap) { px = Math.max(compact ? 22 : 44, (px * cap) / wNow); sizeWord(px); wNow = word.offsetWidth || px * 9; }
    const emblemPx = compact ? 0 : Math.max(44, Math.min(76, px * 0.56)); emblem.style.display = emblemPx ? "" : "none"; if (emblemPx) drawEmblem(emblemPx);
    tag.style.fontSize = (compact ? 11 : 15) + "px"; tagL.style.width = tagR.style.width = (compact ? 40 : 72) + "px";
    let headTop = (compact ? 56 : Math.max(vp.y * 0.07, 40)) + ctx.insets.y; if (compact && vp.x < vp.y) headTop = Math.max(headTop, 52 + 52 + 22 + ctx.insets.y);
    head.style.top = headTop + "px";
    const wh = word.offsetHeight || px * 1.1, gw = wNow * 1.5, gh = wh * 2.4, gy = headTop + emblemPx + wh * 0.5 - gh * 0.5;
    Object.assign(glowImg.style, { left: vp.x / 2 - gw / 2 + "px", top: gy + "px", width: gw + "px", height: gh + "px" });
    const dockW = compact ? Math.min(760, vp.x - ctx.insets.x - ctx.insets.z - 16) : 560; dock.style.width = dockW + "px"; dock.style.padding = compact ? "8px 10px" : "18px 20px";
    solo.style.minHeight = (compact ? 52 : 50) + "px"; solo.style.fontSize = (compact ? 15 : 17) + "px"; solo.style.minWidth = compact ? "150px" : "";
    help.style.width = help.style.minHeight = (compact ? 56 : 62) + "px";
    const portrait = compact && vp.x < vp.y; cardsBox.style.flexDirection = compact && !portrait ? "row" : "column"; cardsBox.style.gap = (compact ? 8 : 10) + "px"; for (const c of cards) { c.btn.style.minHeight = (compact ? 52 : 62) + "px"; c.btn.style.flex = compact ? "1" : ""; }
    div.style.display = compact ? "none" : "flex"; accountBtn.style.minHeight = (compact ? 44 : 50) + "px"; greet.style.display = compact ? "none" : "";
    const bottom = (compact ? 20 : 40) + ctx.insets.w; dock.style.bottom = bottom + "px";
    credits.textContent = portrait ? CREDITS_PORTRAIT : compact ? CREDITS_SHORT : CREDITS; credits.style.fontSize = (compact ? 10 : 11) + "px"; credits.style.bottom = (compact ? 2 : 14) + ctx.insets.w + "px"; credits.style.textAlign = portrait ? "left" : "center"; credits.style.paddingLeft = portrait ? "10px" : "";
    arsenal.set_scale_k(compact ? 0.6 : 1); crates.set_scale_k(compact ? 0.6 : 1);
    let right = compact ? vp.x - Math.max(14, ctx.insets.z * 0.45) : vp.x - ctx.insets.z - 28; const top = compact ? Math.max(6, ctx.insets.y * 0.5) : headTop, gap = compact ? 10 : 6;
    const cs = crates.size_px(); crates.el.style.left = right - cs[0] + "px"; crates.el.style.top = top + "px"; right -= cs[0] + gap;
    const as = arsenal.size_px(); arsenal.el.style.left = right - as[0] + "px"; arsenal.el.style.top = top + "px";
    if (api.party) api.party.apply_layout();
  }
  // ---- entry animation (on_show) and the shine sweep
  let sweepT = -1, dotT = 0, accum = 0, shown = false, raf = 0, last = 0;
  const anim = (el, kf, dur, delay = 0, easing = "ease-out") => el.animate(kf, { duration: dur * 1000, delay: delay * 1000, easing, fill: "both" });
  function onShow() {
    refreshGreeting(); layout();
    anim(fade, [{ opacity: 1 }, { opacity: 0 }], 1.8, 0, "cubic-bezier(.39,.58,.57,1)");
    anim(emblem, [{ opacity: 0 }, { opacity: 1 }], 0.7, 0.5);
    anim(word, [{ opacity: 0 }, { opacity: 1 }], 0.8, 1.0, "cubic-bezier(.22,1,.36,1)");
    anim(wordWrap, [{ transform: "scale(1.18)", letterSpacing: "0" }, { transform: "scale(1)" }], 1.2, 1.0, "cubic-bezier(.16,1,.3,1)");
    for (const e of [word, wordShadow]) anim(e, [{ letterSpacing: wordTarget + 30 + "px" }, { letterSpacing: wordTarget + "px" }], 1.5, 1.0, "cubic-bezier(.16,1,.3,1)");
    anim(glowImg, [{ opacity: 0 }, { opacity: 1 }], 1.6, 1.4); anim(tagRow, [{ opacity: 0 }, { opacity: 1 }], 0.7, 2.1);
    anim(dock, [{ opacity: 0, transform: "translate(-50%, 40px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], 0.7, 1.7, "cubic-bezier(.16,1,.3,1)");
    anim(credits, [{ opacity: 0 }, { opacity: 1 }], 0.8, 2.6); anim(arsenal.el, [{ opacity: 0 }, { opacity: 1 }], 0.7, 2.1); anim(crates.el, [{ opacity: 0 }, { opacity: 1 }], 0.7, 2.1);
    sweepT = 0;
  }
  function refreshGreeting() { const n = hooks.username(); greet.textContent = n && n !== "Commander" ? "Welcome, Commander " + n : "Welcome, Commander"; }
  function frame(now) {
    if (!api.visible) { raf = 0; return; }
    const dt = Math.min(0.25, last ? (now - last) / 1000 : 0); last = now;
    arsenal.update(dt); crates.update(dt);
    if (sweepT >= 0) {
      sweepT += dt; const k = Math.max(0, Math.min(1, (sweepT - 3.6) / 1.2)), x = -20 + 140 * k;
      word.style.backgroundImage = (k > 0 && k < 1 ? `linear-gradient(100deg, transparent ${x - 8}%, rgba(255,255,255,.55) ${x}%, transparent ${x + 8}%), ` : "") + baseGrad;
      if (sweepT > 4.9) { sweepT = -1; word.style.backgroundImage = baseGrad; }
    }
    dotT += dt; cards[0].dot.style.opacity = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(dotT * 4));
    accum += dt; if (accum >= 0.25) { accum = 0; refreshMp(); refreshGreeting(); arsenal.set_stars(hooks.stars()); if (api.party) api.party.refresh(); }
    if (api.party) api.party.update(dt);
    raf = requestAnimationFrame(frame);
  }
  const api = {
    root, visible: false, party: null, backdrop: map,
    show() { if (api.visible) return; api.visible = true; root.style.display = ""; root.style.opacity = 1; if (!shown) { shown = true; onShow(); } else layout(); last = 0; if (!raf) raf = requestAnimationFrame(frame); },
    hide() { if (!api.visible) return; api.visible = false; root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease-in" }).onfinish = () => { if (!api.visible) root.style.display = "none"; }; },
    remove() { api.visible = false; root.remove(); },
    set_building(on) { solo.disabled = on; setText(solo, on ? "DEPLOYING…" : "PLAY SOLO"); },
    refresh_mp: refreshMp, layout, reserved_dock: () => ctx.rect_of(dock),
  };
  onLayout(() => api.visible && layout());
  return api;
}
