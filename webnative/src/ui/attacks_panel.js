// Port of client/ui/attacks_panel.gd (AttacksPanel.luau): the attacks involving you, under the leaderboard: incoming fronts
// in red with a Focus button, outgoing fronts and expansions with their troops and a Retreat button. Phones: a small chip
// (icon + count, red when attacked) whose tap opens the list as a peek.
import { T, css, h, label, icon, setIcon, glass, swatch, show, fmtTroops, measure } from "./theme.js";

const MAX_ROWS_DESKTOP = 6, MAX_ROWS_PHONE = 2, ALWAYS_ROWS = 2, PEEK_SECONDS = 8;
const tw = (t, s, w) => Math.ceil(measure(t, s, w));

function makeRow(ctx, onRetreat, onTouch) {
  const s = ctx.state;
  const el = h("div.row", { style: `gap:8px;padding:3px 8px;border-radius:8px;cursor:pointer;pointer-events:auto;border:1px solid rgba(255,255,255,.06);background:rgba(255,255,255,.04)` });
  const arrow = icon("attack", 13, T.AMBER), sw = swatch(T.TEXT, 9, 2);
  const name = label("", 13, 600); name.classList.add("ell"); name.style.cssText += ";flex:1 1 auto;min-width:40px";
  const troops = label("", 13, 700); troops.style.cssText += `;width:${tw("888.8K", 13, 700) + 2}px;text-align:right`; troops.classList.add("tab");
  const action = h("button", { style: `min-height:26px;width:30px;padding:4px 6px;border-radius:7px;background:${css(T.FILL)};border:1px solid ${css(T.LINE)};color:${css(T.TEXT)}` }, icon("retreat", 14, "currentColor"));
  el.append(arrow, sw, name, troops, action);
  const r = { el, aid: 0, incoming: -1, focusTile: -1, focusId: 0 };
  const focus = () => { onTouch(); if (r.focusTile >= 0) ctx.hooks.focusTile && ctx.hooks.focusTile(r.focusTile); else if (r.focusId) ctx.hooks.focusOwner && ctx.hooks.focusOwner(r.focusId); };
  el.addEventListener("click", (e) => { e.stopPropagation(); focus(); });
  action.addEventListener("click", (e) => { e.stopPropagation(); onTouch(); if (r.incoming === 1) focus(); else onRetreat(r.aid); });
  action.addEventListener("mouseenter", () => (action.style.background = css(T.FILL_2)));
  action.addEventListener("mouseleave", () => (action.style.background = css(T.FILL)));
  r.set = (a, touch) => {
    r.aid = a.aid; const inc = a.t === ctx.me(), other = inc ? a.a : a.t; r.focusId = other; r.focusTile = a.tgt >= 0 ? a.tgt : -1;
    el.style.opacity = !inc && other === 0 ? 0.72 : 1;
    if (r.incoming !== +inc) { r.incoming = +inc; el.style.background = inc ? css(T.RED, 0.14) : "rgba(255,255,255,.04)"; el.style.borderColor = inc ? css(T.RED, 0.45) : "rgba(255,255,255,.06)"; }
    setIcon(arrow, inc ? "target" : other ? "attack" : "globe", inc ? T.RED : other ? T.AMBER : T.GREEN);
    show(sw, other !== 0); if (other) sw.style.background = css(s.owner_color(other));
    const retreating = (a.retreat_at || 0) > 0; const nm = other ? s.owner_name(other) : "Expansion";
    name.textContent = retreating ? nm + " (retreating…)" : nm; name.style.color = inc ? "rgb(255,209,214)" : css(T.TEXT);
    troops.textContent = fmtTroops(a.troops || 0); troops.style.color = css(inc ? T.RED : T.TEXT);
    action.style.width = (touch ? 48 : 30) + "px"; action.style.minHeight = action.style.height = (touch ? 44 : 26) + "px";
    setIcon(action.firstChild, inc ? "eye" : "retreat"); action.disabled = retreating && !inc; action.style.opacity = action.disabled ? 0.4 : 1;
  };
  return r;
}

export function createAttacksPanel(ctx, parent, onRetreat) {
  const s = ctx.state;
  const panel = glass(10, 9); panel.style.display = "none"; parent.append(panel);
  const ic = icon("attack", 13, T.AMBER), title = label("ATTACKS", 12, 800, T.TEXT, 2), count = label("", 11, 600, T.TEXT_3), chev = icon("chevron", 12, T.TEXT_3);
  count.style.cssText += ";width:90px;text-align:right"; chev.style.transition = "transform .15s";
  const head = h("div.row", { style: "gap:8px;padding:0 4px;min-height:24px;cursor:pointer;pointer-events:auto" }, ic, title, h("span", { style: "flex:1" }), count, chev);
  const list = h("div.col", { style: "gap:4px" }), more = label("", 11, 600, T.TEXT_3); more.style.cssText += ";display:block;text-align:center";
  panel.append(h("div.col", { style: "gap:5px" }, head, list, more));
  const rows = []; let dirty = true, accum = 0, collapsed = false, manual = 0, bottomLimit = -1, peekAt = 0, chipKey = "", top = 0;
  head.addEventListener("click", (e) => { e.stopPropagation(); manual = collapsed ? 1 : 2; peekAt = performance.now(); refresh(); api.toggled && api.toggled(collapsed); });
  function fitChip() {
    const chip = ctx.compact && collapsed, key = `${ctx.compact}|${chip}`; if (key === chipKey) return; chipKey = key;
    show(title, !chip); show(list, !chip); panel.style.width = chip ? "" : (ctx.compact ? 250 : 300) + "px";
    panel.style.padding = ctx.compact ? (chip ? "0 4px 0 6px" : "2px 10px 8px") : "9px 10px";
    count.style.fontSize = (chip ? 12 : 11) + "px"; count.style.width = chip ? "" : "90px";
    head.style.minWidth = chip ? "44px" : "";
  }
  function involved() {
    const mine = ctx.me(); if (!mine) return [];
    return s.attacks().filter((a) => a.a === mine || a.t === mine).sort((p, q) => { const pi = p.t === mine, qi = q.t === mine; if (pi !== qi) return pi ? -1 : 1; const pe = p.t === 0, qe = q.t === 0; if (pe !== qe) return pe ? 1 : -1; if (p.troops !== q.troops) return q.troops - p.troops; return p.aid - q.aid; });
  }
  function wantCollapsed(l) {
    if (!l.length) { manual = 0; return false; }
    if (api.tray_open && ctx.compact) return true;
    if (ctx.compact) { if (manual === 1 && performance.now() - peekAt < PEEK_SECONDS * 1000) return false; manual = 0; return true; }
    if (manual) return manual === 2; return false;
  }
  function refresh() {
    dirty = false; const l = involved(), was = panel.style.display !== "none";
    const vis = l.length > 0 && ctx.alive_player(); show(panel, vis); if (!vis) return;
    let maxRows = ctx.compact ? MAX_ROWS_PHONE : MAX_ROWS_DESKTOP;
    if (bottomLimit > 0) { const rowH = ctx.touch ? 48 : 30, headH = (ctx.touch ? 44 : 24) + 24; maxRows = Math.max(0, Math.min(maxRows, Math.floor((bottomLimit - top - headH) / rowH))); }
    maxRows = Math.max(maxRows, Math.min(ALWAYS_ROWS, l.length)); if (l.length === maxRows + 1) maxRows++;
    const wasC = collapsed; collapsed = wantCollapsed(l); if (collapsed !== wasC || !was) { chipKey = ""; fitChip(); }
    const shown = collapsed ? 0 : Math.min(maxRows, l.length);
    chev.style.transform = collapsed ? "rotate(-90deg)" : "";
    while (rows.length < shown) { const r = makeRow(ctx, onRetreat, () => (peekAt = performance.now())); rows.push(r); list.append(r.el); }
    rows.forEach((r, i) => { r.el.style.display = i < shown ? "flex" : "none"; if (i < shown) r.set(l[i], ctx.touch); });
    let inc = 0; for (const a of l) if (a.t === ctx.me()) inc++; const outc = l.length - inc;
    let ct = [outc > 0 ? `${outc} out` : "", inc > 0 ? `${inc} in` : ""].filter(Boolean).join("  ·  ");
    if (ctx.compact && collapsed) ct = inc === 0 ? String(l.length) : `${l.length} · ${inc} in`;
    count.textContent = ct; count.style.color = css(inc > 0 ? T.RED : collapsed && ctx.compact ? T.TEXT : T.TEXT_3);
    setIcon(ic, inc > 0 ? "target" : "attack", inc > 0 ? T.RED : T.AMBER);
    show(more, l.length > shown && !collapsed); more.textContent = `+${l.length - shown} more`;
    if (!was) panel.style.animation = "ui-pop .3s";
  }
  const api = {
    panel, tray_open: false, toggled: null, get collapsed() { return collapsed; },
    apply_layout(t, limit = -1) { top = t; bottomLimit = limit; panel.style.right = 12 + ctx.insets.z + "px"; panel.style.top = t + "px"; head.style.minHeight = (ctx.touch ? 44 : 24) + "px"; fitChip(); },
    peek() { manual = 1; peekAt = performance.now(); },
    bottom_edge() { return panel.style.display !== "none" ? panel.offsetTop + panel.offsetHeight : -1; },
    mark_dirty() { dirty = true; }, involved, refresh,
    set visible(v) { if (!v) show(panel, false); else dirty = true; }, get visible() { return panel.style.display !== "none"; },
    update(dt) { accum += dt; if (dirty || accum >= 0.5) { accum = 0; refresh(); } },
  };
  return api;
}
