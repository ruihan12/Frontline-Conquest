// Port of client/ui/ui_theme.gd + glass_panel.gd (AIRFRONT design system): colour tokens, the 8 px spacing scale,
// Rubik weights, glass panels, the button variations, icons and the number formats. The HUD is laid out in logical
// px on the 1600x900 design and scaled to the window like Godot's canvas_items stretch (UITheme.ui_scale).
export const ASSET_ROOT = new URLSearchParams(location.search).get("uiassets") || "../assets";

const hex = (r, g, b, a = 1) => [r, g, b, a];
export const T = {
  GLASS: hex(0.051, 0.075, 0.149, 0.84), GLASS_SOLID: hex(0.043, 0.062, 0.125, 0.96), GLASS_RAISED: hex(0.1, 0.13, 0.24, 0.94),
  LINE: hex(1, 1, 1, 0.1), LINE_2: hex(1, 1, 1, 0.18), FILL: hex(1, 1, 1, 0.06), FILL_2: hex(1, 1, 1, 0.11),
  TEXT: hex(0.94, 0.955, 1), TEXT_2: hex(0.68, 0.73, 0.86), TEXT_3: hex(0.48, 0.53, 0.67),
  AMBER: hex(1, 0.71, 0.278), AMBER_HI: hex(1, 0.8, 0.47), AMBER_LO: hex(0.8, 0.49, 0.13),
  CYAN: hex(0.31, 0.82, 1), GREEN: hex(0.37, 0.89, 0.6), RED: hex(1, 0.33, 0.39),
  SURRENDER_RED: hex(222 / 255, 48 / 255, 60 / 255), SURRENDER_RED_HI: hex(240 / 255, 72 / 255, 82 / 255), SURRENDER_RED_LO: hex(140 / 255, 20 / 255, 32 / 255),
  ORANGE: hex(1, 0.58, 0.36), VIOLET: hex(0.72, 0.62, 1), GOLD: hex(1, 0.84, 0.4), INK: hex(0.1, 0.066, 0.02),
  WHITE: hex(1, 1, 1), BLACK: hex(0, 0, 0), CLEAR: hex(0, 0, 0, 0),
};
export const S1 = 4, S2 = 8, S3 = 12, S4 = 16, S5 = 24, S6 = 32, S7 = 48, R_SM = 6, R_MD = 10, R_LG = 14;
export const GLASS_BOOST = 0.08, GLASS_SHEEN = 0.045;
export const DESIGN_W = 1600, DESIGN_H = 900;

/** css colour of a token, optionally with another alpha (UITheme.c) */
export function css(c, a) { const al = a == null ? c[3] : a; return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${+al.toFixed(3)})`; }
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
export const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** "#rrggbb" or [r,g,b] (0-255) to a token */
export function color(x) {
  if (Array.isArray(x)) return x.length === 4 && x[0] <= 1 && x[1] <= 1 && x[2] <= 1 ? x : [x[0] / 255, x[1] / 255, x[2] / 255, 1];
  const s = String(x || "#888888").replace("#", ""); const n = parseInt(s.slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, s.length >= 8 ? parseInt(s.slice(6, 8), 16) / 255 : 1];
}
/** a readable UI variant of a nation colour (lifted when very dark) */
export function ownerUiColor(c) { const l = luminance(c); return l < 0.32 ? lerp(c, T.WHITE, 0.32 - l + 0.1) : c; }
export const MSG_INFO = 0, MSG_GOOD = 1, MSG_BAD = 2, MSG_ALERT = 3, MSG_ALLIANCE = 4;
export const msgColor = (k) => ({ 1: T.GREEN, 2: T.ORANGE, 3: T.RED, 4: T.VIOLET })[k] || T.CYAN;
export const msgIcon = (k) => ({ 1: "crown", 2: "attack", 3: "target", 4: "alliance" })[k] || "info";

// ---- icons: white 128 px glyph masks, tinted by CSS (UITheme.ICON_DIRS: later folders win; arsenal only fills gaps)
const UI_ICONS = "alliance app_icon atom attack betray boat bunker check chevron city clock close crown defense donate exit eye factory github globe gold help hud_exit hud_globe hud_help hud_leaderboard hud_music_off hud_music_on hud_settings hydrogen info layers leaderboard mirv music_off music_on play pops port retreat sam settings silo skull target troops users warship".split(" ");
const ARS = "airfield airstrike arsenal artillery emp lock mega railgun reinforce reload mrv slug star".split(" ");
const SPR = "airfield artillery atom boat city defense factory hydrogen mirv port railgun sam silo warship".split(" ");
const ICONS = {};
for (const n of UI_ICONS) ICONS[n] = `${ASSET_ROOT}/rw/ui_icons/${n}.png`;
for (const n of ARS) if (!ICONS[n]) ICONS[n] = `${ASSET_ROOT}/rw/arsenal/ui/${n}.png`;
for (const n of SPR) ICONS[n] = `${ASSET_ROOT}/rw/map_sprites/ui/${n}.png`;
ICONS.crate = `${ASSET_ROOT}/rw/crate/crate_icon.svg`;
export const iconUrl = (n) => ICONS[n] || "";
/** a tinted glyph (CrispIcon): a span masked by the icon, coloured by `col` */
export function icon(name, px = 20, col = T.TEXT) {
  const e = document.createElement("span"); e.className = "ic"; const u = iconUrl(name);
  e.style.cssText = `width:${px}px;height:${px}px;background:${typeof col === "string" ? col : css(col)};` + (u ? `-webkit-mask-image:url("${u}");mask-image:url("${u}")` : "");
  return e;
}
export function setIcon(e, name, col) { const u = iconUrl(name); if (u) { e.style.webkitMaskImage = e.style.maskImage = `url("${u}")`; } if (col) e.style.background = typeof col === "string" ? col : css(col); }

// ---- the stylesheet: glass, buttons, labels
const CSS = `
@font-face{font-family:Rubik;src:url("${ASSET_ROOT}/fonts/Rubik-VariableFont_wght.ttf") format("truetype");font-weight:100 900;font-display:block}
#ui{position:fixed;left:0;top:0;transform-origin:0 0;pointer-events:none;font-family:Rubik,system-ui,sans-serif;font-weight:500;font-size:15px;color:${css(T.TEXT)};-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
#ui *{box-sizing:border-box}
#ui .abs{position:absolute}
#ui .ic{display:inline-block;flex:0 0 auto;-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;vertical-align:middle}
#ui .glass{position:absolute;pointer-events:auto;border-radius:${R_LG}px;background:${css(T.GLASS, T.GLASS[3] + GLASS_BOOST)};border:1px solid ${css(T.LINE)};box-shadow:0 6px 18px rgba(0,0,0,.5);padding:12px 16px}
#ui .glass.sheen{background-image:linear-gradient(to bottom,rgba(255,255,255,${GLASS_SHEEN}),rgba(255,255,255,${GLASS_SHEEN * 0.5}) 30%,rgba(255,255,255,0) 60%)}
#ui .glass.sheen::before{content:"";position:absolute;left:${R_LG}px;right:${R_LG}px;top:0;height:1px;background:linear-gradient(to right,rgba(255,255,255,0),rgba(255,255,255,.2),rgba(255,255,255,0));pointer-events:none}
#ui .glass.static{position:relative}
#ui .accent::after{content:"";position:absolute;left:1px;top:var(--ai,8px);bottom:var(--ai,8px);width:var(--aw,3px);background:var(--ac);border-radius:2px}
#ui .row{display:flex;flex-direction:row;align-items:center}
#ui .col{display:flex;flex-direction:column}
#ui .cap{font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:${css(T.TEXT_3)};white-space:nowrap}
#ui .tab{font-variant-numeric:tabular-nums}
#ui .nw{white-space:nowrap}
#ui .ell{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ui button{font-family:inherit;cursor:pointer;pointer-events:auto;outline:none;display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:44px;white-space:nowrap;-webkit-tap-highlight-color:transparent}
#ui button:disabled{cursor:default}
#ui button .ic{width:20px;height:20px}
#ui .b-glass{font-weight:600;font-size:15px;letter-spacing:1px;color:${css(T.TEXT)};background:${css(T.FILL)};border:1px solid ${css(T.LINE)};border-radius:${R_MD}px;padding:8px 16px}
#ui .b-glass:hover{background:${css(T.FILL_2)};border-color:${css(T.LINE_2)}}
#ui .b-glass:active,#ui .b-glass.on{background:rgba(255,255,255,.03);border-color:${css(T.LINE_2)}}
#ui .b-glass:disabled{background:rgba(255,255,255,.03);border-color:rgba(255,255,255,.05);color:${css(T.TEXT, 0.35)}}
#ui .b-public{font-weight:600;font-size:15px;letter-spacing:1px;color:${css(T.TEXT)};background:${css(T.CYAN, 0.1)};border:1px solid ${css(T.CYAN, 0.55)};border-radius:${R_MD}px;padding:8px 16px}
#ui .b-public:hover{background:${css(T.CYAN, 0.18)};border-color:${css(T.CYAN, 0.9)}}
#ui .b-public:active{background:${css(T.CYAN, 0.06)}}
#ui .b-public:disabled{background:${css(T.CYAN, 0.05)};border-color:${css(T.CYAN, 0.27)};color:${css(T.TEXT, 0.35)}}
#ui .b-ghost{font-weight:600;font-size:15px;letter-spacing:1px;color:${css(T.TEXT_2)};background:transparent;border:1px solid transparent;border-radius:${R_MD}px;padding:8px 16px}
#ui .b-ghost:hover{background:${css(T.FILL)};color:${css(T.TEXT)}}
#ui .b-ghost:active{background:rgba(255,255,255,.03)}
#ui .b-ghost:disabled{color:${css(T.TEXT_2, 0.35)}}
#ui .b-danger{font-weight:700;font-size:15px;letter-spacing:1px;color:rgb(255,199,204);background:${css(T.RED, 0.14)};border:1px solid ${css(T.RED, 0.45)};border-radius:${R_MD}px;padding:8px 16px}
#ui .b-danger:hover{background:${css(T.RED, 0.26)};border-color:${css(T.RED, 0.8)};color:${css(T.TEXT)}}
#ui .b-danger:active{background:${css(T.RED, 0.08)}}
#ui .b-danger:disabled{background:${css(T.RED, 0.07)};border-color:${css(T.RED, 0.22)};color:rgba(255,199,204,.35)}
#ui .b-chip{font-weight:600;font-size:13px;letter-spacing:1px;color:${css(T.TEXT_2)};background:rgba(255,255,255,.04);border:1px solid ${css(T.LINE)};border-radius:999px;padding:6px 14px;min-height:0}
#ui .b-chip:hover{background:${css(T.FILL_2)};border-color:${css(T.LINE_2)};color:${css(T.TEXT)}}
#ui .b-chip.on{background:${css(T.AMBER, 0.2)};border-color:${css(T.AMBER, 0.9)};color:${css(T.AMBER_HI)}}
#ui .b-chip.on:hover{background:${css(T.AMBER, 0.26)};border-color:${css(T.AMBER)}}
#ui .b-primary,#ui .b-surrender{font-weight:800;font-size:17px;letter-spacing:2px;border:0;border-bottom:3px solid ${css(T.AMBER_LO)};border-radius:${R_MD}px;padding:10px 22px 7px;color:${css(T.INK)};background:${css(T.AMBER)}}
#ui .b-primary:hover{background:${css(T.AMBER_HI)}}
#ui .b-primary:active{background:${css(lerp(T.AMBER_LO, T.AMBER, 0.5))};border-bottom-width:0;padding:12px 22px 8px}
#ui .b-primary:disabled,#ui .b-surrender:disabled{background:rgba(255,255,255,.08);border:1px solid ${css(T.LINE)};color:${css(T.TEXT_3)};padding:10px 22px}
#ui .b-surrender{color:#fff;background:${css(T.SURRENDER_RED)};border-bottom-color:${css(T.SURRENDER_RED_LO)}}
#ui .b-surrender:hover{background:${css(T.SURRENDER_RED_HI)}}
#ui .b-surrender:active{background:${css(lerp(T.SURRENDER_RED_LO, T.SURRENDER_RED, 0.5))};border-bottom-width:0;padding:12px 22px 8px}
#ui .b-primary .ic{background:${css(T.INK)}}
#ui .div-v{width:1px;background:${css(T.LINE)};flex:0 0 1px;align-self:center}
#ui .div-h{height:1px;background:${css(T.LINE)};flex:0 0 1px}
#ui .sw{display:inline-block;flex:0 0 auto;border:1px solid rgba(255,255,255,.35);border-radius:3px}
#ui .scrim{position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:auto}
#ui ::-webkit-scrollbar{width:6px;height:6px}#ui ::-webkit-scrollbar-thumb{background:${css(T.LINE_2)};border-radius:3px}
@keyframes ui-fadein{from{opacity:0}to{opacity:1}}
@keyframes ui-pop{from{opacity:0;scale:.96}to{opacity:1;scale:1}}
`;
let styled = false;
export function installCss(extra = "") { if (!styled) { styled = true; const s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s); } if (extra) { const s = document.createElement("style"); s.textContent = extra; document.head.appendChild(s); } }

// ---- DOM helpers
/** h("div.glass.sheen", {style: {...}, onclick}, child, "text", ...) */
export function h(sel, attrs, ...kids) {
  const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(sel) || [null, "div", ""]; const e = document.createElement(m[1] || "div");
  for (const p of (m[2] || "").match(/[.#][\w-]+/g) || []) { if (p[0] === ".") e.classList.add(p.slice(1)); else e.id = p.slice(1); }
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (k === "style") e.style.cssText = v;
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "text") e.textContent = v;
    else if (k === "html") e.innerHTML = v;
    else if (k in e && k !== "list") { try { e[k] = v; } catch { e.setAttribute(k, v); } }
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
/** a label: text, size, weight, colour, letter spacing (UITheme.label) */
export function label(text, size = 15, weight = 500, col = T.TEXT, spacing = 0) {
  const e = document.createElement("span"); e.textContent = text;
  e.style.cssText = `font-size:${Math.max(size, minFont)}px;font-weight:${weight};color:${typeof col === "string" ? col : css(col)};letter-spacing:${spacing}px;white-space:nowrap;line-height:${Math.ceil(size * 1.185)}px`;
  return e;
}
export const caption = (text, size = 11, col = T.TEXT_3) => label(String(text).toUpperCase(), size, 700, col, 1);
export let minFont = 0;
export function setMinFont(px) { minFont = px; }
const VARIANT = { PrimaryButton: "b-primary", GlassButton: "b-glass", GhostButton: "b-ghost", DangerButton: "b-danger", ChipButton: "b-chip", PublicButton: "b-public", SurrenderButton: "b-surrender" };
/** UITheme.button(text, variation, icon, min_h) */
export function button(text, variation = "GlassButton", iconName = "", minH = 44, onclick = null) {
  const b = document.createElement("button"); b.className = VARIANT[variation] || variation; b.style.minHeight = minH + "px";
  if (iconName) b.append(icon(iconName, 20, "currentColor"));
  const t = document.createElement("span"); t.className = "bt"; t.textContent = text; b.append(t); b._t = t;
  if (onclick) b.addEventListener("click", (e) => { e.stopPropagation(); onclick(e); });
  return b;
}
export function setText(b, text) { if (b._t) { if (b._t.textContent !== text) b._t.textContent = text; } else if (b.textContent !== text) b.textContent = text; }
/** a glass panel (GlassPanel.new(pad_h, pad_v, r)); accent: a left stripe colour */
export function glass(padH = 16, padV = 12, r = R_LG, opts = {}) {
  const e = document.createElement("div"); e.className = "glass" + (opts.sheen === false ? "" : " sheen");
  e.style.padding = `${padV}px ${padH}px`; e.style.borderRadius = r + "px";
  if (opts.tint) e.style.backgroundColor = css(opts.tint, Math.min(0.97, opts.tint[3] < 0.97 ? opts.tint[3] + GLASS_BOOST : opts.tint[3]));
  if (opts.border) e.style.borderColor = css(opts.border);
  if (opts.accent) setAccent(e, opts.accent, opts.accentWidth);
  if (opts.shadow === false) e.style.boxShadow = "none";
  return e;
}
export function setAccent(e, col, w = 3) { if (!col) { e.classList.remove("accent"); return; } e.classList.add("accent"); e.style.setProperty("--ac", css(col)); e.style.setProperty("--aw", w + "px"); }
export function setTint(e, col) { e.style.backgroundColor = css(col, Math.min(0.97, col[3] < 0.97 ? col[3] + GLASS_BOOST : col[3])); }
export function swatch(col, px = 12, r = 3) { const e = document.createElement("span"); e.className = "sw"; e.style.cssText = `width:${px}px;height:${px}px;border-radius:${r}px;background:${css(col)}`; return e; }
export const show = (e, on) => { if (e) e.style.display = on ? "" : "none"; };
export const shown = (e) => e && e.style.display !== "none";
/** element size in logical px (the root is scaled with a CSS transform) */
export function rectOf(e) { const r = e.getBoundingClientRect(); const s = uiScale(); return { x: r.left / s, y: r.top / s, w: r.width / s, h: r.height / s, get end() { return { x: this.x + this.w, y: this.y + this.h }; } }; }

// ---- the scaled root (UITheme.ui_scale)
let root = null, scale = 1; const vp = { x: DESIGN_W, y: DESIGN_H }; const layoutFns = [];
export const touchDevice = new URLSearchParams(location.search).get("touch") === "1" || ((navigator.maxTouchPoints || 0) > 0 && matchMedia("(pointer:coarse)").matches);
// CUSTOM (owner 2026-12-28, "some UI don't fit on a phone screen"): game/map.gd _fit_scale (PHONE_PORTRAIT_MIN 540, PHONE_SHORT_SIDE_MIN 400): a phone's short side is laid out at no fewer logical px than that, so the layouts (the bottom bar needs ~570 px) fit; the scale goes below 1 only for a screen smaller than that
export const PHONE_PORTRAIT_MIN = 540, PHONE_SHORT_SIDE_MIN = 400;
export function uiScaleFor(w, h, touch = touchDevice) { const s = Math.min(w / DESIGN_W, h / DESIGN_H); if (touch) { const lo = h > w ? PHONE_PORTRAIT_MIN : PHONE_SHORT_SIDE_MIN, sh = Math.min(w, h); if (sh < lo) return sh / lo; } return touch ? Math.min(2, Math.max(1, s)) : Math.min(2.5, Math.max(0.75, s)); }
export const uiScale = () => scale;
export const viewport = () => vp;
export function uiRoot() {
  if (root) return root;
  installCss(); root = document.createElement("div"); root.id = "ui"; document.body.appendChild(root);
  const fit = () => { scale = uiScaleFor(innerWidth, innerHeight); vp.x = innerWidth / scale; vp.y = innerHeight / scale; root.style.width = vp.x + "px"; root.style.height = vp.y + "px"; root.style.transform = `scale(${scale})`; for (const f of layoutFns) f(vp); };
  addEventListener("resize", fit); fit();
  return root;
}
/** client_hud.gd _add_version_tag: the version bottom right on every screen, over everything (11 px, 600, white 0.6, shadow) */
export function versionTag(text) {
  const r = uiRoot(); let el = r.querySelector("#fc-version"); if (!el) { el = document.createElement("div"); el.id = "fc-version"; r.append(el); }
  Object.assign(el.style, { position: "absolute", right: "5px", bottom: "1px", width: "85px", height: "15px", textAlign: "right", font: "600 11px Rubik, system-ui, sans-serif", color: "rgba(255,255,255,0.6)", textShadow: "1px 1px 0 rgba(0,0,0,0.9)", pointerEvents: "none", zIndex: 1000, whiteSpace: "nowrap" });
  el.textContent = text; return el;
}
export function onLayout(fn) { layoutFns.push(fn); if (root) fn(vp); }
export function relayout() { for (const f of layoutFns) f(vp); }

// ---- number formats (UITheme)
const rnd = (x) => (x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5));
export function commas(n) { const s = String(Math.floor(Math.abs(n) + 0.5)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); return n < 0 ? "-" + s : s; }
export function renderNumber(num) {
  if (!isFinite(num)) return num > 0 ? "∞" : "0"; num = Math.max(0, num || 0);
  if (num >= 1e15) return num < 1e18 ? (num / 1e15).toFixed(1) + "Q" : "999Q+";
  if (num >= 1e12) return (Math.floor(num / 1e11) / 10).toFixed(1) + "T";
  if (num >= 1e10) return (Math.floor(num / 1e8) / 10).toFixed(1) + "B";
  if (num >= 1e9) return (Math.floor(num / 1e7) / 100).toFixed(2) + "B";
  if (num >= 1e7) return (Math.floor(num / 1e5) / 10).toFixed(1) + "M";
  if (num >= 1e6) return (Math.floor(num / 1e4) / 100).toFixed(2) + "M";
  if (num >= 1e5) return Math.floor(num / 1000) + "K";
  if (num >= 1e4) return (Math.floor(num / 100) / 10).toFixed(1) + "K";
  if (num >= 1e3) return (Math.floor(num / 10) / 100).toFixed(2) + "K";
  return String(Math.floor(num));
}
export function fmtNum(value) {
  const v = Math.abs(value); if (isNaN(v)) return "0"; const sg = value < 0 ? "-" : "";
  if (v >= 1e9) return sg + renderNumber(v);
  if (v >= 1e6) return sg + (v < 1e7 ? (v / 1e6).toFixed(2) : (v / 1e6).toFixed(1)) + "M";
  if (v >= 1e3) return sg + (v < 1e5 ? (v / 1e3).toFixed(1) + "K" : Math.floor(v / 1e3) + "K");
  return sg + Math.floor(v);
}
export const fmtTroops = (v) => renderNumber(v / 10);
export function fmtCost(v) {
  if (v >= 1e6) { const m = v / 1e6; return Math.abs(m - rnd(m)) < 0.05 ? rnd(m) + "M" : m.toFixed(1) + "M"; }
  if (v >= 1e3) { const k = v / 1e3; return k >= 10 || Math.abs(k - rnd(k)) < 0.05 ? rnd(k) + "K" : k.toFixed(1) + "K"; }
  return String(Math.floor(v));
}
export function fmtPct(share) { const p = share * 100; if (p >= 10) return p.toFixed(1) + "%"; return p > 0 && p < 1 ? p.toFixed(2) + "%" : p.toFixed(1) + "%"; }
export function fmtTime(seconds) { const s = Math.max(0, Math.floor(seconds)); const p = (n) => String(n).padStart(2, "0"); return s >= 3600 ? `${(s / 3600) | 0}:${p(((s / 60) | 0) % 60)}:${p(s % 60)}` : `${(s / 60) | 0}:${p(s % 60)}`; }
export function fmtRate(v) { return Math.abs(v) < 0.5 ? "±0/s" : (v > 0 ? "+" : "−") + fmtNum(Math.abs(v)) + "/s"; }
export function big(v) {
  if (isNaN(v)) return "0"; if (!isFinite(v)) return v > 0 ? "∞" : "-∞"; const a = Math.abs(v), neg = v < 0 ? "-" : ""; if (a < 1000) return neg + Math.floor(a);
  const SUF = ["", "K", "M", "B", "T", "Qd"]; let e = 0, x = a; while (x >= 1000 && e < SUF.length - 1) { x /= 1000; e++; }
  if (x >= 1000) return neg + a.toExponential(6);
  let t = x < 10 ? (Math.floor(x * 100) / 100).toFixed(2) : (Math.floor(x * 10) / 10).toFixed(1); if (x >= 100 && e <= 1) t = String(Math.floor(x)); return neg + t + SUF[e];
}

// ---- text measuring (for fit_label and fixed widths)
const mctx = document.createElement("canvas").getContext("2d");
export function measure(text, size, weight = 500, spacing = 0) { mctx.font = `${weight} ${size}px Rubik, system-ui, sans-serif`; return mctx.measureText(text).width + spacing * text.length; }
/** shrink the font until the text fits max_w (UITheme.fit_label) */
export function fitLabel(e, text, maxW, maxSize, minSize = 9, weight = 700) {
  if (e.textContent !== text) e.textContent = text; let fs = maxSize; while (fs > minSize && measure(text, fs, weight) + 4 > maxW) fs--; e.style.fontSize = fs + "px"; return fs;
}
