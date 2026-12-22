// Port of client/ui/alert_banner.gd (AlertBanner.luau): the red pulsing "INCOMING NUKE" banner while nukes aimed at your land
// are in flight; it turns green ("INTERCEPTED!") for a moment when a SAM shoots the last one down. The web viewer has no
// nuke dict: sync(missiles) takes S_LISTS "missiles" ({o, tgt_o, nk, lt, ft, to}; keyed by those, no uid) each tick.
import { T, css, h, label, icon, setIcon, glass, show } from "./theme.js";
import { TICK_RATE } from "./ctx.js";

const NUKE_TITLES = ["Atom Bomb", "Hydrogen Bomb", "MIRV", "Warhead", "Mega Nuke", "Scattershot (MRV)", "Artillery Shell", "Air Strike", "Railgun Slug", "EMP"];
const keyOf = (m) => m.uid ?? `${m.o}|${m.lt}|${m.nk}|${m.to}`;
const RED_TITLE = [1, 0.55, 0.58, 1], RED_TINT = "rgba(66,8,18,.9)";

export { keyOf as missileKey };
export function createAlertBanner(ctx, parent) {
  const panel = glass(18, 10, 999); panel.style.display = "none"; parent.append(panel);
  const disc = h("span", { style: "display:inline-flex;flex:0 0 auto;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%" });
  const dIcon = icon("atom", 18, [1, 0.85, 0.85, 1]); disc.append(dIcon);
  const title = label("INCOMING NUKE", 15, 800, RED_TITLE, 3), detail = label("", 12, 500, [1, 0.88, 0.88, 1]);
  title.classList.add("ell"); detail.classList.add("ell");
  panel.append(h("div.row", { style: "gap:12px" }, disc, h("div.col", {}, title, detail)));
  const incoming = new Map(); // uid -> missile
  let t = 0, green = 0, stale = false, fading = null;
  const setRed = () => { title.style.color = css(RED_TITLE); panel.style.background = RED_TINT; panel.style.borderColor = css(T.RED, 0.8); disc.style.background = css(T.RED, 0.25); disc.style.border = `1px solid ${css(T.RED)}`; setIcon(dIcon, "atom", [1, 0.85, 0.85, 1]); };
  const fadeOut = (s) => { clearTimeout(fading); panel.style.transition = `opacity ${s}s`; panel.style.opacity = 0; fading = setTimeout(() => { if (!incoming.size && green <= 0) show(panel, false); panel.style.transition = ""; panel.style.opacity = 1; }, s * 1000); };
  const visible = () => panel.style.display !== "none";
  function refresh() {
    stale = false; if (!incoming.size) return;
    let soonest = 1e9, kind = -1, from = 0;
    for (const m of incoming.values()) { const left = (m.lt ?? 0) + (m.ft ?? 0) - ctx.render_tick(); if (left < soonest) { soonest = left; kind = m.nk ?? 0; from = m.o; } }
    const secs = Math.max(0, Math.ceil(soonest / TICK_RATE)), what = NUKE_TITLES[kind] || "Nuke", n = incoming.size, nm = ctx.state.owner_name(from);
    if (n > 1) { title.textContent = `INCOMING NUKES ×${n}`; detail.textContent = `First impact in ${secs}s · from ${nm}`; }
    else { title.textContent = "INCOMING NUKE"; detail.textContent = `${what} from ${nm} · impact in ${secs}s`; }
  }
  function showGreen(last) {
    green = 1.6; clearTimeout(fading); show(panel, true); panel.style.opacity = 1;
    title.textContent = "INTERCEPTED!"; title.style.color = "rgb(153,255,184)"; detail.textContent = "Shot down by a SAM" + (last ? "" : " · more incoming");
    panel.style.background = "rgba(8,51,23,.9)"; panel.style.borderColor = css(T.GREEN, 0.9); disc.style.background = css(T.GREEN, 0.25); disc.style.border = `1px solid ${css(T.GREEN)}`; setIcon(dIcon, "sam", [0.85, 1, 0.9, 1]);
  }
  setRed();
  const api = {
    panel,
    apply_layout(y, rightX = -1) {
      panel.style.pointerEvents = ctx.touch ? "auto" : "none";
      const w = ctx.compact ? 330 : 380; title.style.width = detail.style.width = w + "px";
      if (rightX >= 0) Object.assign(panel.style, { right: rightX + "px", left: "", transform: "", top: y + "px" });
      else { const pt = ctx.place_top(w + 82, y); Object.assign(panel.style, { left: `calc(50% + ${pt[0]}px)`, right: "", transform: "translateX(-50%)", top: pt[1] + "px" }); }
    },
    clear() { incoming.clear(); green = 0; show(panel, false); setRed(); },
    is_green: () => green > 0,
    /** a new missile: [aimed at me, first one] */
    track(m) {
      const me = ctx.me(); if (!me || m.o === me || m.tgt_o !== me || incoming.has(keyOf(m))) return [false, false];
      const first = !incoming.size; incoming.set(keyOf(m), m);
      if (first && green <= 0) { clearTimeout(fading); show(panel, true); panel.style.opacity = 1; setRed(); panel.style.animation = "none"; void panel.offsetWidth; panel.style.animation = "ui-pop .35s"; refresh(); } else stale = true;
      return [true, first];
    },
    resolve(uid, intercepted = false) {
      if (!incoming.has(uid)) return; incoming.delete(uid);
      if (intercepted) return showGreen(!incoming.size);
      if (!incoming.size) fadeOut(0.4); else stale = true;
    },
    /** S_LISTS missiles each tick: tracks new ones; those gone are resolved (intercepted when the hooks saw a SAM hit) */
    sync(list, interceptedUids) {
      const seen = new Set();
      for (const m of list || []) { const k = keyOf(m); seen.add(k); if (incoming.has(k)) incoming.set(k, m); else api.track(m); }
      for (const uid of [...incoming.keys()]) if (!seen.has(uid)) api.resolve(uid, !!(interceptedUids && interceptedUids.has(uid)));
    },
    update(dt) {
      if (!visible()) return;
      if (green > 0) { green -= dt; if (green <= 0) { setRed(); if (!incoming.size) fadeOut(0.35); else refresh(); } return; }
      const prev = t; t += dt; const p = 0.5 + 0.5 * Math.sin(t * 7);
      panel.style.borderColor = css(T.RED, 0.45 + 0.5 * p); disc.style.opacity = 0.75 + 0.25 * p;
      if (stale || Math.floor(t * 4) !== Math.floor(prev * 4)) refresh();
    },
  };
  return api;
}
