// Port of client/topbar.gd (ClientTopbar, the live RoWorld top-left buttons) + client/ui/quick_chat_panel.gd.
// Top bar: round dark buttons (music, help, leaderboard, home, settings, game menu) with a white state overlay and a small
// tooltip under them. Quick chat: the 16 preset phrases in a 4-column grid (◎ marks the map pings).
import { T, css, h, label, iconUrl, glass, button } from "./theme.js";
import { PHRASES } from "../rules.js";

const BUTTON = 44, GAP = 8, ICON = 36;

export function createTopbar(ctx, parent, hooks) {
  const bar = h("div.row", { style: `position:absolute;left:12px;top:12px;gap:${GAP}px;pointer-events:none` }); parent.append(bar);
  const tip = h("div", { style: "position:absolute;display:none;padding:6px 10px;border-radius:8px;background:rgba(18,18,21,.9);color:#fff;font-size:14px;font-weight:500;pointer-events:none;white-space:nowrap;z-index:60" }); parent.append(tip);
  const buttons = {};
  function make(key, ic, text, fn) {
    const b = h("button", { style: `position:relative;width:${BUTTON}px;height:${BUTTON}px;min-height:${BUTTON}px;padding:0;border:0;border-radius:50%;background:rgba(18,18,21,.92);pointer-events:auto;justify-content:center;overflow:hidden` });
    const g = h("span", { style: `width:${ICON}px;height:${ICON}px;background:#fff;-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center` });
    const ov = h("span", { style: "position:absolute;inset:0;border-radius:50%;background:#fff;opacity:0;transition:opacity .1s;pointer-events:none" });
    b.append(g, ov); b._g = g; b._key = key;
    b.set_icon = (n) => { const u = iconUrl("hud_" + n); g.style.webkitMaskImage = g.style.maskImage = `url("${u}")`; };
    b.set_icon(ic);
    b.addEventListener("pointerenter", (e) => { ov.style.opacity = 0.08; if (e.pointerType !== "touch" && !ctx.touch) { tip.textContent = text; tip.style.display = ""; const r = ctx.rect_of(b); tip.style.left = Math.max(4, r.x + r.w / 2 - tip.offsetWidth / 2) + "px"; tip.style.top = r.y + r.h + 8 + "px"; } });
    b.addEventListener("pointerleave", () => { ov.style.opacity = 0; tip.style.display = "none"; });
    b.addEventListener("pointerdown", (e) => { e.stopPropagation(); ov.style.opacity = 0.16; });
    b.addEventListener("pointerup", () => (ov.style.opacity = 0.08));
    b.addEventListener("click", (e) => { e.stopPropagation(); tip.style.display = "none"; ctx.sfx("click", -6); fn(); });
    bar.append(b); buttons[key] = b; return b;
  }
  make("music", hooks.musicOn() ? "music_on" : "music_off", "Music (M)", () => { hooks.toggleMusic(); api.refresh(); });
  make("help", "help", "Help & Credits (H)", () => hooks.toggleHelp());
  make("leaderboard", "leaderboard", "Leaderboard", () => hooks.toggleLeaderboard());
  make("home", "globe", "Center on your nation (Home)", () => hooks.home());
  make("settings", "settings", "Settings", () => hooks.openSettings());
  make("menu", "exit", "Game menu", () => hooks.openMenu());
  const api = {
    bar, buttons,
    rect() { const vis = Object.values(buttons).filter((b) => b.style.display !== "none"); if (!vis.length) return { x: 12, y: 12, w: 0, h: 0 }; const n = vis.length; return { x: 12, y: 12, w: n * BUTTON + (n - 1) * GAP, h: BUTTON }; },
    refresh() {
      const inMatch = hooks.inMatch();
      buttons.music.style.display = ctx.compact ? "none" : ""; buttons.music.set_icon(hooks.musicOn() ? "music_on" : "music_off");
      for (const k of ["leaderboard", "home", "menu"]) buttons[k].style.display = inMatch ? "" : "none";
      bar.style.left = 12 + ctx.insets.x + "px"; bar.style.top = 12 + ctx.insets.y + "px";
    },
    set visible(v) { bar.style.display = v ? "flex" : "none"; },
  };
  api.refresh();
  return api;
}

export function createQuickChat(ctx, parent, onChosen) {
  const panel = glass(14, 12); Object.assign(panel.style, { display: "none", left: "50%", top: "50%", transform: "translate(-50%,-50%)", pointerEvents: "auto", zIndex: 35 }); parent.append(panel);
  panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  const title = label("QUICK CHAT", 13, 800, T.TEXT, 2); title.style.cssText += ";display:block;text-align:center;margin-bottom:8px";
  const grid = h("div", { style: "display:grid;grid-template-columns:repeat(4,118px);gap:6px" });
  PHRASES.forEach((p, i) => { const b = button(p[0] + (p[2] ? " ◎" : ""), "b-glass", "", 38, () => { api.close(); onChosen(i); }); b.style.fontSize = "13px"; grid.append(b); });
  panel.append(title, grid);
  const api = {
    is_open: () => panel.style.display !== "none",
    open() { panel.style.display = ""; if (ctx.compact) grid.style.gridTemplateColumns = "repeat(2,150px)"; else grid.style.gridTemplateColumns = "repeat(4,118px)"; },
    close() { panel.style.display = "none"; },
    toggle() { api.is_open() ? api.close() : api.open(); },
  };
  void css;
  return api;
}
