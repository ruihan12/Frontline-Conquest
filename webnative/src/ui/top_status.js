// Port of client/ui/top_status.gd (TopStatus.luau): the top-centre status pill: match clock, phase, protection, and world
// control toward the 95 % goal for you and the leader. Phones get the one-line mini pill whose tap opens the leaderboard.
import { T, css, h, label, caption, icon, glass, swatch, show, fmtTime, fmtPct, ownerUiColor, measure } from "./theme.js";
import { fillBar } from "./widgets.js";
import { PHASE_SPAWN, PHASE_PLAYING, PHASE_OVER, TICK_RATE, WIN_SHARE } from "./ctx.js";

const sp = () => h("span", { style: "flex:1 1 auto" });
const tw = (t, size, w) => Math.ceil(measure(t, size, w));

export function createTopStatus(ctx, parent) {
  const s = ctx.state;
  const panel = glass(18, 10); panel.style.pointerEvents = "none"; panel.style.top = "12px";
  const full = h("div.row", { style: "gap:16px" });
  const tb = h("div.col", { style: "gap:0;min-width:88px" });
  const phase = caption("Match time");
  const graceRow = h("div.row", { style: "gap:4px" }, icon("defense", 11, T.GREEN)); const grace = label("", 11, 700, T.GREEN, 1); graceRow.append(grace); show(graceRow, false);
  const tv = h("div.row", { style: "gap:4px;align-items:flex-end" });
  const clock = label("0:00", 20, 700); clock.classList.add("tab"); const limit = label("", 12, 600, T.TEXT_3); tv.append(clock, limit);
  tb.append(graceRow, phase, tv);
  const sb = h("div.col", { style: "gap:5px" });
  const head = h("div.row", { style: "gap:6px" }, icon("globe", 12, T.TEXT_3), caption("World control"), sp(), caption(`Goal ${Math.round(WIN_SHARE * 100)}%`, 11, T.GOLD));
  const bar = fillBar(7, T.AMBER); bar.goal = WIN_SHARE; bar.el.style.width = "280px"; bar.el.style.height = "12px";
  const who = h("div.row", { style: "gap:6px" });
  const youSw = swatch(T.AMBER, 9, 2); const you = label("You 0.0%", 12, 600, T.TEXT); you.classList.add("ell");
  const leadBox = h("div.row", { style: "gap:6px" }, icon("crown", 12, T.GOLD)); const leadSw = swatch(T.TEXT, 9, 2); const lead = label("", 12, 600, T.TEXT_2); lead.classList.add("ell"); leadBox.append(leadSw, lead);
  who.append(youSw, you, sp(), leadBox); sb.append(head, bar.el, who);
  full.append(tb, h("div.div-v", { style: "height:38px" }), sb);
  // the phone pill
  const mini = h("div.row", { style: "gap:7px;display:none" });
  const mGrace = h("div.row", { style: `gap:3px;padding:1px 6px;border-radius:999px;background:${css(T.GREEN, 0.14)};border:1px solid ${css(T.GREEN, 0.45)}` }, icon("defense", 11, T.GREEN)); const mGraceL = label("", 12, 700, T.GREEN); mGrace.append(mGraceL); show(mGrace, false);
  const mClock = label("0:00", 14, 700); mClock.classList.add("tab"); const mSw = swatch(T.AMBER, 8, 2); const mYou = label("", 13, 600); const mChev = icon("leaderboard", 12, T.TEXT_3);
  mini.append(mGrace, mClock, mSw, mYou, mChev);
  panel.append(full, mini); parent.append(panel);
  panel.addEventListener("click", () => api.onTap && api.onTap());
  let overSecs = NaN, accum = 0, clockCol = T.TEXT;
  const setClockColor = (c) => { clockCol = c; clock.style.color = css(c); };

  function fixWidths() {
    const cs = ctx.compact ? 16 : 20;
    const wBlock = Math.max(tw("SPAWN PHASE", 11, 700) + 12 + 11, tw("PROTECTED 8:88", 11, 700) + 20 + 11);
    tb.style.minWidth = wBlock + "px"; phase.style.width = wBlock + "px";
    const wClock = tw("8:88:88", cs, 700) + 2; clock.style.width = wClock + "px"; clock.style.fontSize = cs + "px";
    limit.style.width = Math.max(wBlock - wClock - 4, tw("/ 88:88", 12, 600) + 2) + "px";
    const barW = parseFloat(bar.el.style.width); const wYou = tw("You lead · 88.88%", 12, 600) + 2; you.style.width = wYou + "px";
    lead.style.maxWidth = Math.max(40, barW - wYou - 12 - 9 - 12 - 18) + "px";
    const slot = Math.max(tw("88:88", 14, 700) + 2, 6 + 11 + 3 + tw("8:88", 12, 700) + 2 + 6 + 2); mClock.style.width = slot + "px"; mGrace.style.minWidth = slot + "px";
    mYou.style.width = tw("#888 · 88.88%", 13, 600) + 2 + "px";
  }
  function applyLayout() {
    show(head, !ctx.compact); show(full, !ctx.compact); mini.style.display = ctx.compact ? "flex" : "none"; show(mChev, ctx.vp.x >= 800);
    panel.style.pointerEvents = ctx.touch ? "auto" : "none";
    let top = 12 + ctx.insets.y;
    if (ctx.compact) { bar.el.style.width = "200px"; panel.style.padding = "5px 10px 5px 12px"; }
    else { bar.el.style.width = (ctx.vp.x >= 1200 ? 340 : 260) + "px"; panel.style.padding = "10px 18px"; }
    fixWidths();
    const w = panel.offsetWidth;
    if (ctx.compact) { if (ctx.vp.x - ctx.insets.z - 8 - w < ctx.reserved_top_left.end.x + 8) top = ctx.reserved_top_left.end.y + 4; else top = 8 + ctx.insets.y; panel.style.left = ""; panel.style.right = 8 + ctx.insets.z + "px"; }
    else { const pt = ctx.place_top(w, top); panel.style.right = ""; panel.style.left = `calc(50% - ${w / 2}px + ${pt[0]}px)`; top = pt[1]; }
    panel.style.top = top + "px";
  }
  function graceLeft() { if (s.phase !== PHASE_PLAYING || !ctx.alive_player() || ctx.play_start_tick < 0) return 0; return s.grace_seconds_left(); }
  function refresh() {
    if (!s.raw.hello) return;
    const now = ctx.render_tick();
    setClockColor(T.TEXT);
    if (s.phase === PHASE_SPAWN) { phase.textContent = "SPAWN PHASE"; const left = s.spawn_seconds_left(); clock.textContent = left >= 0 ? fmtTime(Math.ceil(left)) : "--:--"; limit.textContent = ""; overSecs = NaN; }
    else if (s.phase === PHASE_PLAYING) { phase.textContent = "MATCH TIME"; clock.textContent = fmtTime(ctx.match_seconds()); limit.textContent = ""; overSecs = NaN; }
    else { phase.textContent = "MATCH OVER"; limit.textContent = ""; if (isNaN(overSecs)) overSecs = ctx.match_seconds(); clock.textContent = fmtTime(overSecs); }
    const gl = graceLeft();
    if (gl > 0) { clock.textContent = fmtTime(Math.ceil(gl)); setClockColor(T.GREEN); limit.textContent = ""; }
    show(graceRow, gl > 0); show(phase, !(gl > 0)); if (gl > 0) grace.textContent = "PROTECTED";
    const leader = ctx.leader(), mine = ctx.me(), myShare = mine ? s.land_share(mine) : 0, mo = ctx.my();
    const mcol = mo ? ownerUiColor(mo.color) : T.AMBER;
    show(youSw, !!mine); youSw.style.background = css(mcol);
    you.textContent = mine ? "You " + fmtPct(myShare) : "Spectating";
    if (ctx.compact && mine && api.rankProvider) { const rk = api.rankProvider(); if (rk > 0) you.textContent = `#${rk} · ${fmtPct(myShare)}`; }
    bar.fill_color = mcol; bar.set_target(mine ? ctx.win_share(mine) : 0); bar.markers = [];
    if (leader) {
      const ls = s.land_share(leader.id); show(leadBox, leader.id !== mine); leadSw.style.background = css(leader.color);
      lead.textContent = ctx.compact ? fmtPct(ls) : `${leader.name} ${fmtPct(ls)}`;
      if (leader.id !== mine) bar.markers.push({ v: ctx.win_share(leader.id), color: ownerUiColor(leader.color) });
      else you.textContent = (ctx.compact ? "#1 · " : "You lead · ") + fmtPct(myShare);
    } else show(leadBox, false);
    if (s.is_team_game()) refreshTeams(mine);
    bar.draw();
    if (ctx.compact) {
      mClock.textContent = clock.textContent; mClock.style.color = css(clockCol); mSw.style.background = css(bar.fill_color); show(mSw, !!mine);
      mYou.textContent = you.textContent.replace("You lead · ", "#1 · ").replace("You ", "");
      show(mGrace, gl > 0); show(mClock, !(gl > 0)); if (gl > 0) mGraceL.textContent = fmtTime(Math.ceil(gl));
    }
  }
  function refreshTeams(mineId) {
    const mine = mineId ? s.team_of(mineId) : 0, teams = s.team_ranking(), share = mine ? ctx.team_share(mine) : 0;
    const mcol = mine ? ownerUiColor(s.team_color(mine)) : T.AMBER; youSw.style.background = css(mcol); bar.fill_color = mcol; bar.set_target(share); bar.markers = [];
    let rank = 0; teams.forEach((t, i) => { if (t.team === mine) rank = i + 1; });
    if (mine && s.phase === PHASE_SPAWN) { you.textContent = ctx.compact ? ctx.team_label(mine) : "Your team: " + ctx.team_label(mine); show(leadBox, false); return; }
    if (mine) you.textContent = ctx.compact ? `#${rank} · ${fmtPct(share)}` : rank === 1 ? "Your team leads · " + fmtPct(share) : `${ctx.team_label(mine)} ${fmtPct(share)}`;
    const top = teams[0];
    if (top && top.team !== mine) { const ts = ctx.team_share(top.team), tcol = s.team_color(top.team); show(leadBox, true); leadSw.style.background = css(tcol); lead.textContent = ctx.compact ? fmtPct(ts) : `${ctx.team_label(top.team)} ${fmtPct(ts)}`; bar.markers.push({ v: ts, color: ownerUiColor(tcol) }); }
    else show(leadBox, false);
  }
  const api = {
    panel, apply_layout: applyLayout, refresh, rankProvider: null, onTap: null, grace_left: graceLeft,
    bottom_edge() { return panel.offsetTop + panel.offsetHeight; },
    set visible(v) { show(panel, v); }, get visible() { return panel.style.display !== "none"; },
    update(dt) { bar.update(dt); accum += dt; if (accum >= 0.25) { accum = 0; if (panel.style.display !== "none") refresh(); } },
  };
  return api;
}
