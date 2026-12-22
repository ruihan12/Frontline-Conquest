// Port of client/ui/game_over.gd (GameOver.luau): the results screen: kicker, the big gradient title (VICTORY / DEFEAT /
// ELIMINATED / MATCH OVER / TIME'S UP) with its shine sweep, the copy line, the winner (or live leader) pill, four stat
// cards (peak land, max troops, nations eliminated, match duration), the Stars button counting up, Keep watching / Return
// to title, Arsenal offers, and (web viewer) the ranked result and the replay link.
import { T, css, h, label, caption, icon, setIcon, glass, swatch, button, setText, show, fmtPct, fmtTroops, fmtTime, commas } from "./theme.js";
import { ARSENAL_ITEMS } from "./arsenal_data.js";
import { PHASE_PLAYING, WIN_SHARE } from "./ctx.js";

export const OVER_DOMINATION = 0, OVER_TIME = 1, OVER_DEFEATED = 2, OVER_ABANDONED = 3, OVER_CAPITAL = 4;
const STAR_LABELS = { played: "Match played", survived: "Time survived", territory: "Land held", conquests: "Nations conquered", placed: "Final place", victory: "Victory", double: "2x Stars" };
const GOLD_TOP = [1, 0.97, 0.86, 1], RED_TOP = [1, 0.85, 0.85, 1], CYAN_TOP = [0.92, 0.97, 1, 1];

export function createGameOver(ctx, parent, hooks) {
  const s = ctx.state;
  const root = h("div", { style: "position:absolute;inset:0;display:none;pointer-events:auto;z-index:30" });
  root.addEventListener("pointerdown", (e) => e.stopPropagation()); root.addEventListener("wheel", (e) => e.stopPropagation());
  const dim = h("div", { style: "position:absolute;inset:0;background:rgba(3,4,13,.72);transition:opacity .6s" });
  const center = h("div.col", { style: "position:absolute;align-items:center;gap:0" });
  root.append(dim, center); parent.append(root);
  const kicker = label("MATCH COMPLETE", 14, 700, T.TEXT_2, 6);
  const title = h("div", { style: "font-weight:900;letter-spacing:10px;line-height:1.05;white-space:nowrap;-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 6px 6px rgba(0,0,0,.5));position:relative", text: "GAME OVER" });
  const sub = label("", 18, 500, T.TEXT); sub.style.cssText += ";text-align:center;white-space:normal;max-width:720px";
  const crown = icon("crown", 16, T.GOLD), wsw = swatch(T.TEXT, 12, 3), wname = label("", 15, 700);
  const winner = h("div.row", { style: "gap:8px;padding:6px 16px;border-radius:999px" }, crown, wsw, wname);
  const gap = (px) => h("div", { style: `height:${px}px;flex:0 0 auto` });
  const gap2 = gap(26), gap3 = gap(28), gapOffers = gap(10), gapNext = gap(14);
  const stats = h("div.row", { style: "gap:12px;justify-content:center" });
  const gold = (b, a0) => { Object.assign(b.style, { color: css(T.GOLD), background: css(T.GOLD, a0), border: `1px solid ${css(T.GOLD, 0.5)}` }); };
  const starsBtn = button("+0", "b-glass", "star", 52, () => { ctx.hide_hint(starsBtn); hooks.openArsenal && hooks.openArsenal(null, "stars"); }); gold(starsBtn, 0.1); starsBtn.style.minWidth = "150px"; starsBtn.style.display = "none";
  starsBtn.addEventListener("pointerenter", () => { if (award) ctx.show_hint(starsBtn, starsSpec()); }); starsBtn.addEventListener("pointerleave", () => ctx.hide_hint(starsBtn));
  const spec = button("Keep watching", "b-glass", "eye", 52, () => { api.close(); hooks.spectate && hooks.spectate(); });
  const home = button("Return to title", "b-glass", "exit", 52, () => hooks.toTitle && hooks.toTitle());
  const buttons = h("div.row", { style: "gap:12px;justify-content:center" }, starsBtn, spec, home);
  const goalBtn = button("", "b-glass", "lock", 40, () => goalKey && hooks.openArsenal && hooks.openArsenal(goalKey, "offer")), x2Btn = button("", "b-glass", "star", 40, () => hooks.openArsenal && hooks.openArsenal("stars2x", "offer"));
  for (const b of [goalBtn, x2Btn]) { gold(b, 0.06); b.style.fontSize = "13px"; b.style.display = "none"; }
  const offers = h("div.row", { style: "gap:10px;justify-content:center" }, goalBtn, x2Btn);
  const next = label("", 13, 600, T.TEXT_2); next.style.textAlign = "center";
  const extra = h("div.col", { style: "gap:6px;align-items:center;margin-top:10px" });
  center.append(kicker, title, sub, gap(14), winner, gap2, stats, gap3, buttons, gapOffers, offers, gapNext, next, extra);
  let award = null, balance = 0, starsShown = 0, starsDone = true, kind = "", nextAcc = 0, pillLive = false, pillDom = false, dominated = false, pillId = 0, pillText = "", pillWanted = false, goalKey = null, goalWanted = false, x2Wanted = false, sweepT = -1, enterAt = 0, baseGrad = "";
  const leaderId = () => { const r = s.ranking(); return r.length ? r[0].id : 0; };
  const winPhrase = (id, all) => { const pct = fmtPct(ctx.win_share(id)); return s.fallout_count > 0 && fmtPct(s.land_share(id)) !== pct ? pct + " of the land outside fallout" : pct + all; };
  function starsSpec() { return { title: "Stars earned", body: "Stars unlock new weapons in the Arsenal.", rows: (award.lines || []).map((l) => [STAR_LABELS[l[0]] || l[0], "+" + commas(l[1]), T.GOLD]), hint: `You have ${commas(award.balance || 0)} Stars`, hint_color: T.GOLD, hint_icon: "star" }; }
  function refreshOffers() {
    goalKey = null; goalWanted = x2Wanted = false; if (!award || !(award.total > 0) || !hooks.hasUnlock) return;
    const goal = ARSENAL_ITEMS.find((it) => (it.stars || 0) > 0 && !hooks.hasUnlock(it.key) && it.key !== "stars2x");
    if (goal) { const ready = balance >= goal.stars; goalKey = goal.key; setText(goalBtn, ready ? "UNLOCK " + goal.title.toUpperCase() : `${goal.title.toUpperCase()}  ${commas(balance)} / ${commas(goal.stars)}`); setIcon(goalBtn.querySelector(".ic"), ready ? "star" : "lock"); goalWanted = true; }
    if (!hooks.hasUnlock("stars2x")) { setText(x2Btn, `WITH 2X STARS: +${commas(Math.floor(award.total) * 2)}`); x2Wanted = true; }
  }
  function statCard(ic, value, cap, col) {
    if (ctx.compact) { const p = glass(10, 7, 12); p.style.position = "relative"; p.append(h("div.row", { style: "gap:8px" }, icon(ic, 18, col), h("div.col", {}, label(value, 18, 800), caption(cap, 10, T.TEXT_3)))); return p; }
    const c = glass(16, 14, 14); Object.assign(c.style, { position: "relative", minWidth: "150px" });
    const v = label(value, 26, 800); v.style.textAlign = "center"; const cl = caption(cap, 10, T.TEXT_3); cl.style.textAlign = "center";
    c.append(h("div.col", { style: "gap:4px;align-items:center" }, icon(ic, 20, col), v, cl)); return c;
  }
  function setPill(id) {
    const wo = id ? s.get_owner(id) : null; pillWanted = !!wo && kind !== "victory"; show(winner, pillWanted); if (!wo) { pillId = id; return; }
    const share = pillDom ? ctx.win_share(id) : s.land_share(id), text = `${pillLive ? "Current leader  ·  " : ""}${wo.name}  ·  ${fmtPct(share)}`;
    if (id !== pillId) wsw.style.background = css(wo.color); pillId = id; if (text !== pillText) { pillText = text; wname.textContent = text; }
  }
  function copy(k, win, killer, reason, secs, capFell) {
    const wn = win ? s.owner_name(win) : "Nobody", wshare = win ? fmtPct(s.land_share(win)) : "0%";
    dominated = !!win && ctx.win_share(win) >= WIN_SHARE - 0.0005; const wdom = win ? winPhrase(win, "") : "0%";
    const lead = leaderId(), ln = lead ? s.owner_name(lead) : "Nobody", lshare = lead ? fmtPct(s.land_share(lead)) : "0%";
    const c = { kicker: "MATCH COMPLETE", title: "GAME OVER", sub: "", top: CYAN_TOP, bottom: T.CYAN }, wt = s.raw.winnerTeam || 0;
    const red = () => { c.top = RED_TOP; c.bottom = T.RED; }, goldC = () => { c.top = GOLD_TOP; c.bottom = T.GOLD; };
    if (capFell && k !== "victory" && (k === "eliminated" || reason !== OVER_CAPITAL)) { c.title = k === "eliminated" ? "ELIMINATED" : "DEFEAT"; red(); c.sub = k === "eliminated" ? `Your capital fell at ${fmtTime(secs)}.` : "Your capital fell."; return c; }
    if (reason === OVER_CAPITAL) {
      c.title = k === "victory" ? "VICTORY" : k === "defeat" ? "DEFEAT" : "MATCH OVER"; if (k === "victory") goldC(); else red();
      const side = k === "victory" ? (wt ? "Your team" : "You") : wt ? ctx.team_label(wt) : wn; c.sub = `${side} won by holding the last capital${wt ? "s" : ""}.`; if (capFell) c.sub = "Your capital fell. " + c.sub; return c;
    }
    if (k !== "eliminated" && wt) {
      const tshare = fmtPct(ctx.team_share(wt)), tname = ctx.team_label(wt), the = tname.startsWith("Team ") ? tname : "The " + tname;
      if (reason === OVER_TIME) c.kicker = "TIME LIMIT REACHED";
      if (k === "victory") { c.title = "VICTORY"; goldC(); c.sub = reason === OVER_TIME ? `Time! Your team holds the most land with ${tshare}.` : `Your team won with ${tshare} of the land.`; }
      else { c.title = k === "defeat" ? "DEFEAT" : "MATCH OVER"; if (k === "defeat") red(); c.sub = reason === OVER_TIME ? `Time! ${the} holds the most land with ${tshare}.` : `${the} won with ${tshare} of the land.`; }
      return c;
    }
    if (k === "eliminated") { c.kicker = "YOUR NATION HAS FALLEN"; c.title = "ELIMINATED"; red(); c.sub = killer ? `Conquered by ${s.owner_name(killer)} at ${fmtTime(secs)}.` : `Your last territory fell at ${fmtTime(secs)}.`; }
    else if (k === "victory") { c.title = "VICTORY"; goldC(); if (reason === OVER_TIME) { c.kicker = "TIME LIMIT REACHED"; c.sub = `Time! You hold the most land with ${wshare}.`; } else c.sub = `You conquered the world with ${win ? winPhrase(win, " of all land") : wshare}.`; }
    else if (k === "defeat") { red(); if (reason === OVER_TIME) { c.kicker = "TIME LIMIT REACHED"; c.title = "TIME'S UP"; c.sub = `Time! ${wn} holds the most land with ${wshare}.`; } else if (dominated) { c.title = "DEFEAT"; c.sub = `${wn} conquered the world (${wdom}).`; } else { c.title = "DEFEAT"; c.sub = `${wn} won the war with ${wshare} of the land.`; } }
    else if (reason === OVER_TIME) { c.kicker = "TIME LIMIT REACHED"; c.title = "TIME'S UP"; c.sub = `Time! ${wn} holds the most land with ${wshare}.`; }
    else if (reason === OVER_DOMINATION) c.sub = dominated ? `${wn} conquered the world (${wdom}).` : `${wn} won the war with ${wshare} of the land.`;
    else if (reason === OVER_DEFEATED) { c.title = "MATCH OVER"; c.sub = `Every commander has fallen. ${ln} leads with ${lshare}.`; }
    else if (reason === OVER_ABANDONED) { c.title = "MATCH OVER"; c.sub = `Every commander left the match. ${ln} leads with ${lshare}.`; }
    else { c.title = "MATCH OVER"; c.sub = `${ln} leads with ${lshare}.`; }
    return c;
  }
  const fadeIn = (el, delay, dur = 0.5) => { el.style.opacity = 0; el.style.transition = `opacity ${dur}s ${delay}s`; requestAnimationFrame(() => requestAnimationFrame(() => (el.style.opacity = 1))); };
  const api = {
    is_open: false,
    set_award(a) {
      if (!a || !(a.total > 0)) { award = null; show(starsBtn, false); refreshOffers(); return; }
      if (award === a) return; award = a; balance = a.balance | 0; starsShown = 0; starsDone = false; setText(starsBtn, "+0"); show(starsBtn, true); refreshOffers(); if (api.is_open) api.apply_layout();
    },
    /** extra lines under the buttons (the web viewer: ranked result, replay link) */
    set_extra(nodes) { extra.replaceChildren(...nodes); },
    open(k, win, killer, st, reason = -1) {
      api.is_open = true; const was = root.style.display !== "none"; root.style.display = ""; root.style.opacity = 1; kind = k;
      const c = copy(k, win, killer, reason, st.duration_s || 0, !!st.capital_fell);
      kicker.textContent = c.kicker; title.textContent = c.title; sub.textContent = c.sub;
      baseGrad = `linear-gradient(180deg, ${css(c.top)} 20%, ${css(c.bottom)} 82%)`; title.style.backgroundImage = baseGrad;
      const real = (k === "victory" || k === "defeat" || k === "result") && win !== 0 && [OVER_DOMINATION, OVER_TIME, OVER_CAPITAL].includes(reason);
      pillDom = real && reason === OVER_DOMINATION && dominated; pillLive = !real; pillId = -1; pillText = ""; show(crown, real);
      Object.assign(winner.style, real ? { background: css(T.GOLD, 0.1), border: `1px solid ${css(T.GOLD, 0.45)}` } : { background: "rgba(255,255,255,.06)", border: `1px solid ${css(T.LINE_2)}` });
      setPill(real ? win : leaderId());
      stats.replaceChildren();
      const secs = k !== "eliminated" && st.match_s != null ? st.match_s : st.duration_s || 0;
      const cards = [statCard("globe", fmtPct(st.peak_share || 0), "Peak land", T.AMBER), statCard("troops", fmtTroops(st.max_troops || 0), "Max troops", T.CYAN), statCard("skull", String(st.kills | 0), "Nations eliminated", T.RED), statCard("clock", fmtTime(secs), "Match duration", T.VIOLET)];
      stats.append(...cards);
      show(spec, k === "eliminated" && s.phase === PHASE_PLAYING); show(next, k !== "eliminated" && !(hooks.offline && hooks.offline())); // (game_over.gd: only a multiplayer match has a next one) api.refresh_next();
      api.apply_layout();
      if (!was) { dim.style.opacity = 0; requestAnimationFrame(() => (dim.style.opacity = 1)); }
      fadeIn(kicker, 0.15); fadeIn(sub, 0.6); fadeIn(winner, 0.75); fadeIn(buttons, 1.35); fadeIn(offers, 1.6); fadeIn(next, 1.6); fadeIn(extra, 1.6);
      title.style.transition = "none"; title.style.opacity = 0; title.style.transform = "scale(1.35)";
      requestAnimationFrame(() => requestAnimationFrame(() => { title.style.transition = "opacity .45s .2s, transform .9s .2s cubic-bezier(.16,1,.3,1)"; title.style.opacity = 1; title.style.transform = "scale(1)"; }));
      cards.forEach((cd, i) => (cd.style.animation = `ui-pop .45s ${0.9 + 0.09 * i}s both`));
      sweepT = 0; enterAt = performance.now(); hooks.opened && hooks.opened();
    },
    refresh_next() {
      if (next.style.display === "none") return; const lb = hooks.nextLobby ? hooks.nextLobby() : null;
      if (lb && lb.stage === "over") next.textContent = `Next match in ${fmtTime(Math.ceil(lb.countdown_s + 12))}  ·  results close in ${fmtTime(Math.ceil(lb.countdown_s))}`;
      else if (lb && lb.stage === "lobby") next.textContent = "Next match in " + fmtTime(Math.ceil(lb.countdown_s));
      else { const left = Math.ceil(25 - (performance.now() - enterAt) / 1000); // (net/mp_node.gd NEXT_MATCH_AFTER: the server holds the results 25 s, then drops everyone and starts a fresh match: staying here does not enter it)
        next.textContent = left > 0 ? `The next match starts in ${fmtTime(left)}  ·  return to the title to join it` : "A new match is starting. Return to the title to join it."; }
    },
    close() { if (!api.is_open) return; api.is_open = false; root.style.transition = "opacity .25s"; root.style.opacity = 0; setTimeout(() => { if (!api.is_open) root.style.display = "none"; root.style.transition = ""; root.style.opacity = 1; }, 260); },
    apply_layout() {
      const c = ctx.compact, px = Math.floor(c ? Math.min(Math.max(ctx.vp.y * 0.14, 44), 60) : Math.min(Math.max(Math.min(ctx.vp.x * 0.07, ctx.vp.y * 0.12), 72), 128));
      title.style.fontSize = px + "px"; title.style.letterSpacing = (c ? 6 : 10) + "px"; sub.style.fontSize = (c ? 14 : 18) + "px"; kicker.style.fontSize = (c ? 11 : 14) + "px";
      for (const b of [spec, home]) { b.style.minWidth = (c ? 150 : 200) + "px"; b.style.minHeight = (c ? 44 : 52) + "px"; }
      starsBtn.style.minWidth = (c ? 110 : 150) + "px";
      show(goalBtn, goalWanted); show(x2Btn, x2Wanted); const off = goalWanted || x2Wanted; offers.style.display = off ? "flex" : "none"; show(gapOffers, off); show(gapNext, next.style.display !== "none");
      show(kicker, true); gap2.style.height = (c ? 14 : 26) + "px"; gap3.style.height = (c ? 14 : 28) + "px"; show(winner, pillWanted);
      const area = ctx.clear_rect();
      if (center.offsetHeight > area.h - 8) { show(kicker, false); gap2.style.height = gap3.style.height = "8px"; if (off && center.offsetHeight > area.h - 8 && pillLive) show(winner, false); if (off && center.offsetHeight > area.h - 8) { offers.style.display = "none"; show(gapOffers, false); } }
      const w = center.offsetWidth, hh = center.offsetHeight;
      center.style.left = Math.round(area.x + (area.w - w) / 2) + "px"; center.style.top = Math.round(Math.max(area.y + (area.h - hh) / 2, area.y + 2)) + "px";
    },
    update(dt) {
      if (!api.is_open) return;
      if (award && !starsDone && performance.now() - enterAt > 1600) {
        const total = award.total; starsShown = Math.min(total, starsShown + Math.max(total / 1.1, 60) * dt); setText(starsBtn, "+" + commas(Math.floor(starsShown)));
        if (starsShown >= total) { starsDone = true; ctx.sfx("star_get"); starsBtn.style.animation = "ui-pop .3s"; } else ctx.sfx("star_tick", -6);
      }
      nextAcc += dt; if (nextAcc >= 0.25) { nextAcc = 0; api.refresh_next(); if (pillLive && s.phase === PHASE_PLAYING) setPill(leaderId()); }
      if (sweepT < 0) return; sweepT += dt;
      const k = Math.min(1, Math.max(0, (sweepT - 0.9) / 1.1)), x = -30 + 160 * k;
      title.style.backgroundImage = (k > 0 && k < 1 ? `linear-gradient(100deg, transparent ${x - 8}%, rgba(255,255,255,.35) ${x}%, transparent ${x + 8}%), ` : "") + baseGrad;
      if (sweepT > 2.2) sweepT = -1;
    },
  };
  return api;
}
