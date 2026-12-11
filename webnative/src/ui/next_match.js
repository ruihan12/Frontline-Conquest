// Port of client/ui/next_match.gd (upstream NextMatch.luau, c422466): NEXT MATCH, two big ways into the next match:
// SOLO (another war against the computer) and ONLINE (Quick Play into the soonest public match). Upstream opens it over
// a new player's first results; the port turned that off (owner 2026-11-24, client_hud.gd _maybe_next_match), so it
// opens only from the title's game menu ("Next-match screen", staging and admins) to try it.
// API: createNextMatch(ctx, parent, {solo, public, closed}) -> {open(mapName, overResults), close(), is_open, layout()}
import { T, css, h, label, button, glass, icon, R_MD } from "./theme.js";

export function createNextMatch(ctx, parent, on = {}) {
  const root = h("div", { style: "position:absolute;inset:0;display:none;pointer-events:auto;z-index:65" }); parent.append(root);
  for (const ev of ["pointerdown", "wheel", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());
  const dim = h("div", { style: `position:absolute;inset:0;background:${css([0.01, 0.015, 0.05, 0.62])}` }); root.append(dim);
  const panel = glass(24, 22, 18, { tint: [0.045, 0.065, 0.13, 0.95] }); Object.assign(panel.style, { position: "absolute", display: "flex", flexDirection: "column", gap: "16px", alignItems: "stretch" }); root.append(panel);
  const head = h("div", { style: "display:flex;flex-direction:column;gap:4px;align-items:center" });
  const title = label("NEXT MATCH", 26, 800, T.TEXT, 4), sub = label("Pick your next war", 14, 500, T.TEXT_2); head.append(title, sub); panel.append(head);
  const row = h("div.row", { style: "gap:14px;justify-content:center;align-items:stretch" }); panel.append(row);
  const cards = [];
  function card(iconName, heading, text, btn, fire) {
    const p = glass(18, 16, R_MD, { border: [T.CYAN[0], T.CYAN[1], T.CYAN[2], 0.35] }); Object.assign(p.style, { display: "flex", flexDirection: "column", gap: "10px" });
    const top = h("div.row", { style: "gap:10px;align-items:center" });
    const disc = h("div", { style: `width:38px;height:38px;border-radius:19px;flex:none;display:flex;align-items:center;justify-content:center;background:${css(T.CYAN, 0.16)};border:1px solid ${css(T.CYAN, 0.5)}` });
    disc.append(icon(iconName, 20, T.CYAN)); top.append(disc, label(heading, 20, 800, T.TEXT, 2)); p.append(top);
    const l = label(text, 13, 500, T.TEXT_2); Object.assign(l.style, { whiteSpace: "normal", flex: "1" }); p.append(l);
    const b = button(btn, "PrimaryButton", "play", 56, () => { if (api.is_open) fire(); }); p.append(b);
    row.append(p); cards.push({ p, l, b }); return l;
  }
  const soloText = card("troops", "SOLO", "", "PLAY SOLO", () => { api.close(); on.solo && on.solo(); });
  card("users", "ONLINE", "Real players from around the world.", "PLAY ONLINE", () => { api.close(); on.public && on.public(); });
  const back = button("See results", "GhostButton", "", 40, () => api.close()); Object.assign(back.style, { alignSelf: "center", fontSize: "13px" }); panel.append(back);
  const api = {
    is_open: false,
    open(mapName = "", overResults = true) {
      back._t.textContent = overResults ? "See results" : "Close";
      soloText.textContent = `Another war against the computer, on ${mapName || "the same map"}.`;
      api.is_open = true; root.style.display = ""; api.layout();
      dim.animate([{ opacity: 0 }, { opacity: 1 }], 250); panel.animate([{ opacity: 0, transform: "scale(.92)" }, { opacity: 1, transform: "scale(1)" }], { duration: 350, easing: "cubic-bezier(.34,1.56,.64,1)" });
      ctx.sfx && ctx.sfx("open");
    },
    close() {
      if (!api.is_open) return; api.is_open = false; ctx.sfx && ctx.sfx("close");
      panel.animate([{ opacity: 1 }, { opacity: 0 }], 150); dim.animate([{ opacity: 1 }, { opacity: 0 }], 150);
      setTimeout(() => { if (!api.is_open) root.style.display = "none"; }, 150);
      on.closed && on.closed();
    },
    layout() {
      const c = ctx.compact, w = c ? 220 : 270;
      for (const cd of cards) { cd.p.style.width = w + "px"; cd.l.style.minHeight = (c ? 34 : 40) + "px"; cd.l.style.fontSize = (c ? 12 : 13) + "px"; cd.b.style.minHeight = (c ? 48 : 56) + "px"; }
      title.style.fontSize = (c ? 22 : 26) + "px";
      const area = ctx.clear_rect(), pw = panel.offsetWidth, ph = panel.offsetHeight;
      panel.style.left = Math.floor(area.x + (area.w - pw) / 2 + 0.5) + "px"; panel.style.top = Math.floor(Math.max(area.y + (area.h - ph) / 2, area.y + 4) + 0.5) + "px";
    },
  };
  return api;
}
