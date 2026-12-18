// Port of client/ui/event_feed.gd (EventFeed.luau): the lower-left feed: toasts coloured by category that fade on their own,
// plus alliance cards (request: Accept / Decline; renewal: Renew / Ignore) with an expiry bar. Phones: one single-line toast
// at a time under the top bar (tap dismisses) and one-row cards. top_mode: the top-centre notice stack.
import { T, css, h, label, icon, glass, setAccent, swatch, button, msgColor, msgIcon, measure } from "./theme.js";
import { fillBar } from "./widgets.js";

export const MSG = { INFO: 0, GOOD: 1, BAD: 2, ALERT: 3, ALLIANCE: 4 };
const TOAST_SECONDS = 6.5, INFO_SECONDS = 4, ALERT_SECONDS = 9, PHONE_INFO_SECONDS = 2.5, PHONE_SECONDS = 3.5, PHONE_ALERT_SECONDS = 5;
const PHONE_MAX_W = 260, PHONE_FONT = 11, PHONE_BUTTON = 32;
const ALLY_REQUEST_TICKS = 200, ALLIANCE_EXTEND_WINDOW_TICKS = 300;

function iconDisc(name, col, px) {
  const d = h("span", { style: `display:inline-flex;flex:0 0 auto;align-items:center;justify-content:center;width:${px}px;height:${px}px;border-radius:50%;background:${css(col, 0.16)};border:1px solid ${css(col, 0.4)}` });
  d.append(icon(name, Math.round(px * 0.52), col)); return d;
}

export function createEventFeed(ctx, parent, topMode = false) {
  const stack = h("div.col", { style: "position:absolute;gap:8px;pointer-events:none;z-index:30" }); parent.append(stack); // (above the bar: a toast must never sit under it)
  const cards = new Map(), recent = new Map(); let bottom = 120, topLimit = 340;
  const now = () => performance.now();
  const live = () => [...stack.children].filter((c) => !c._leaving);
  function remove(node, fast = false) {
    if (!node || node._leaving) return; node._leaving = true;
    node.style.transition = `opacity ${fast ? 0.12 : 0.35}s`; node.style.opacity = 0; setTimeout(() => node.remove(), fast ? 130 : 360);
  }
  function trim() {
    for (let guard = 0; guard < 12; guard++) {
      let hh = 0; const toasts = [];
      for (const c of live()) { hh += c.offsetHeight + 8; if (c._kind === "toast") toasts.push(c); }
      const maxT = topMode ? 3 : ctx.compact ? 1 : 5;
      if ((hh <= bottom - topLimit && toasts.length <= maxT) || !toasts.length) return;
      toasts[0].remove();
    }
  }
  function addToast(card) {
    if (topMode) { stack.append(card); return; }
    const kids = [...stack.children], first = kids.findIndex((k) => k._kind === "card");
    // the desktop stack grows up from the bottom (column-reverse is not used: the order is visual order)
    if (first >= 0 && !ctx.compact) stack.insertBefore(card, kids[first]); else stack.append(card);
  }
  function addCard(card) {
    if (ctx.compact && !topMode) { const kids = [...stack.children]; let last = -1; kids.forEach((k, i) => { if (k._kind === "card") last = i; }); stack.insertBefore(card, kids[last + 1] || null); }
    else stack.append(card);
  }
  const touchSwallow = (card) => { card.style.position = "relative"; card.style.pointerEvents = ctx.touch ? "auto" : "none"; if (ctx.touch) card.addEventListener("pointerdown", (e) => e.stopPropagation()); };
  function toastLine(cat, text, iconName, seconds) {
    const t = now();
    for (const c of live()) if (c._kind === "toast") { if (cat === MSG.INFO && c._cat === MSG.ALERT && t - c._born < 2000) return; c.remove(); }
    const col = msgColor(cat), card = glass(8, 2); setAccent(card, col); touchSwallow(card); card.style.alignSelf = "flex-start";
    card.addEventListener("click", (e) => { e.stopPropagation(); remove(card, true); });
    const l = label(text, PHONE_FONT, 600); l.classList.add("ell"); l.style.maxWidth = Math.min(measure(text, PHONE_FONT, 600) + 2, PHONE_MAX_W) + "px";
    const badge = label("", PHONE_FONT, 700, col); badge.style.display = "none";
    card.append(h("div.row", { style: "gap:5px;min-height:18px" }, icon(iconName || msgIcon(cat), 11, col), l, badge));
    const life = Math.min(seconds > 0 ? seconds : cat === MSG.ALERT ? PHONE_ALERT_SECONDS : cat === MSG.INFO ? PHONE_INFO_SECONDS : PHONE_SECONDS, PHONE_ALERT_SECONDS);
    Object.assign(card, { _expire: t + life * 1000, _kind: "toast", _cat: cat, _born: t });
    addToast(card); recent.set(text, { node: card, count: 1, t, badge }); card.style.animation = "ui-pop .2s"; trim();
  }
  function toast(cat, text, iconName = "", seconds = -1) {
    if (!text || !String(text).trim()) return;
    const t = now(), prev = recent.get(text);
    if (prev && prev.node.isConnected && !prev.node._leaving && t - prev.t < 4000) {
      prev.count++; prev.t = t; prev.badge.textContent = "×" + prev.count; prev.badge.style.display = ""; prev.node._expire = t + (ctx.compact ? PHONE_SECONDS : TOAST_SECONDS) * 1000; return;
    }
    if (ctx.compact && !topMode) return toastLine(cat, text, iconName, seconds);
    const col = msgColor(cat), card = ctx.compact ? glass(10, 6) : glass(12, 9); setAccent(card, col); touchSwallow(card);
    const l = label(text, ctx.compact ? 12 : 13, 500, T.TEXT); l.style.cssText += ";flex:1 1 auto;min-width:200px;white-space:normal;overflow-wrap:anywhere";
    const badge = label("", 11, 700, col); badge.style.display = "none";
    card.append(h("div.row", { style: "gap:10px" }, iconDisc(iconName || msgIcon(cat), col, ctx.compact ? 22 : 26), l, badge));
    const life = seconds > 0 ? seconds : cat === MSG.ALERT ? ALERT_SECONDS : cat === MSG.INFO ? (ctx.compact ? 3 : INFO_SECONDS) : TOAST_SECONDS;
    Object.assign(card, { _expire: t + life * 1000, _kind: "toast" });
    addToast(card); recent.set(text, { node: card, count: 1, t, badge }); card.style.animation = "ui-pop .32s"; trim();
  }
  function allyCard(key, ownerId, spec) {
    if (cards.has(key)) return; const o = ctx.state.get_owner(ownerId); if (!o) return;
    let card, bar;
    const yes = () => { spec.on_yes(); closeRequest(key); }, no = () => { spec.on_no(); closeRequest(key); };
    if (ctx.compact) {
      card = glass(8, 2); card.style.alignSelf = "flex-start";
      const nl = label(o.name, PHONE_FONT + 1, 700); nl.classList.add("ell"); nl.style.maxWidth = Math.min(measure(o.name, PHONE_FONT + 1, 700) + 2, 100) + "px";
      const acc = button("", "b-primary", "check", PHONE_BUTTON, (e) => { e.stopPropagation(); yes(); }), dec = button("", "b-glass", "close", PHONE_BUTTON, (e) => { e.stopPropagation(); no(); });
      for (const b of [acc, dec]) Object.assign(b.style, { width: PHONE_BUTTON + "px", height: PHONE_BUTTON + "px", padding: "4px" });
      bar = fillBar(2, T.VIOLET);
      card.append(h("div.col", {}, h("div.row", { style: "gap:5px" }, icon("alliance", 12, T.VIOLET), swatch(o.color, 8, 2), nl, label(spec.row_text, PHONE_FONT, 500, T.TEXT_2), acc, dec), bar.el));
    } else {
      card = glass(14, 12);
      const nl = label(o.name, 14, 700); nl.classList.add("ell"); nl.style.cssText += ";flex:1 1 auto;min-width:60px";
      bar = fillBar(3, T.VIOLET);
      const bh = ctx.touch ? 44 : 34, acc = button(spec.yes, "b-primary", "", bh, (e) => { e.stopPropagation(); yes(); }), dec = button(spec.no, "b-glass", "", bh, (e) => { e.stopPropagation(); no(); });
      for (const b of [acc, dec]) Object.assign(b.style, { flex: "1 1 0", fontSize: "13px" });
      card.append(h("div.col", { style: "gap:8px" }, h("div.row", { style: "gap:10px" }, iconDisc("alliance", T.VIOLET, 30), h("div.col", { style: "flex:1 1 auto;min-width:0" }, h("div.row", { style: "gap:6px" }, swatch(o.color, 10, 3), nl), label(spec.text, 12, 500, T.TEXT_2))), bar.el, h("div.row", { style: "gap:8px" }, acc, dec)));
    }
    card.style.position = "relative"; setAccent(card, T.VIOLET); card.style.borderColor = css(T.VIOLET, 0.35); card.style.pointerEvents = "auto"; card.addEventListener("pointerdown", (e) => e.stopPropagation());
    bar.glow = false; bar.set_target(1, true); bar.draw && bar.draw();
    Object.assign(card, { _kind: "card", _tickStart: spec.tick_start, _span: spec.span, _bar: bar });
    cards.set(key, card); addCard(card); card.style.animation = "ui-pop .34s"; trim();
  }
  function closeRequest(key) { const c = cards.get(key); cards.delete(key); if (c) remove(c); }
  const api = {
    stack, top_mode: topMode, toast,
    apply_layout_top(y) {
      let w = ctx.compact ? 380 : 520; w = Math.min(w, ctx.vp.x - ctx.insets.x - ctx.insets.z - 24);
      const pt = ctx.place_top(w, y); Object.assign(stack.style, { left: `calc(50% + ${pt[0] - w / 2}px)`, top: pt[1] + "px", width: w + "px", bottom: "", alignItems: "stretch" });
      bottom = ctx.vp.y; topLimit = 0;
    },
    apply_layout(bottomY) {
      bottom = bottomY;
      if (ctx.compact) {
        const ty = ctx.airship_bar.end.y + 2; Object.assign(stack.style, { left: 8 + ctx.insets.x + "px", top: ty + "px", bottom: "", width: "", flexDirection: "column", alignItems: "flex-start" }); topLimit = ty; trim(); return;
      }
      Object.assign(stack.style, { left: 16 + ctx.insets.x + "px", top: "", bottom: ctx.vp.y - bottomY + "px", width: "340px", flexDirection: "column", alignItems: "stretch" });
      topLimit = ctx.reserved_top_left.end.y + 12 + ctx.insets.y; trim();
    },
    stack_rect() { const r = stack.getBoundingClientRect(); return r; },
    clear() { stack.replaceChildren(); cards.clear(); recent.clear(); },
    alliance_request(from) {
      allyCard(from, from, { text: "proposes an alliance", row_text: "wants an alliance", yes: "Accept", no: "Decline", on_yes: () => ctx.send({ type: "ally_reply", target: from, accept: true }), on_no: () => ctx.send({ type: "ally_reply", target: from, accept: false }), tick_start: ctx.render_tick(), span: ALLY_REQUEST_TICKS });
    },
    alliance_renewal(other, expiresAt, otherAsked) {
      allyCard(-other, other, { text: otherAsked ? "wants to renew your alliance" : "alliance is about to expire", row_text: otherAsked ? "wants to renew" : "alliance expiring", yes: "Renew", no: "Ignore", on_yes: () => ctx.send({ type: "ally_extend", target: other }), on_no: () => {}, tick_start: expiresAt - ALLIANCE_EXTEND_WINDOW_TICKS, span: ALLIANCE_EXTEND_WINDOW_TICKS });
    },
    close_request: closeRequest, close_renewal: (o) => closeRequest(-o), has_renewal_card: (o) => cards.has(-o), has_request_card: (f) => cards.has(f),
    close_all_requests() { for (const k of [...cards.keys()]) closeRequest(k); },
    set visible(v) { stack.style.display = v ? "flex" : "none"; }, get visible() { return stack.style.display !== "none"; },
    update() {
      const t = now(); for (const c of [...stack.children]) if (c._expire && t > c._expire) remove(c);
      if (!cards.size) return; const tick = ctx.render_tick();
      for (const [k, c] of [...cards]) { if (!c.isConnected) { cards.delete(k); continue; } const left = 1 - (tick - c._tickStart) / Math.max(c._span, 1); c._bar.set_target(Math.max(0, left), true); c._bar.draw && c._bar.draw(); if (left <= 0) closeRequest(k); }
    },
  };
  return api;
}
