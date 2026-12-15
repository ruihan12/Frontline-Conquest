// Port of client/ui/leaderboard.gd (Leaderboard.luau): top 10 by land with colour, flag, name, land % and troops; your own
// row pinned when outside the top; allies and traitors marked; a click focuses the camera on that nation. Every match
// starts closed; the pill opens it. Phones: a peek that folds itself away after 8 s.
import { T, css, h, label, caption, icon, setIcon, glass, swatch, show, fmtPct, fmtTroops, ownerUiColor, measure, fitLabel } from "./theme.js";

const ROWS = 10, PEEK_SECONDS = 8, TEAM_ROWS = 7;
const tw = (t, s, w) => Math.ceil(measure(t, s, w));
export const flagUrl = (fid) => (fid && fid.startsWith("flag_") ? `../assets/rw/flags/${encodeURIComponent(fid.slice(5))}.svg` : "");

function makeRow(ctx, onPress) {
  const s = ctx.state;
  const el = h("div.row", { style: "position:relative;height:28px;padding:0 10px;gap:8px;cursor:pointer;pointer-events:auto;border-radius:7px;margin:1px 2px" });
  const rank = label("1", 12, 600, T.TEXT_3); rank.style.cssText += ";width:26px;text-align:right"; rank.classList.add("tab");
  const sw = swatch(T.TEXT, 10, 3);
  const flag = h("img", { style: "width:18px;height:12px;object-fit:contain;display:none", alt: "" });
  const name = label("", 13, 600); name.classList.add("ell"); name.style.cssText += ";flex:1 1 auto;min-width:40px";
  const mark = icon("alliance", 13, T.GREEN);
  const land = label("", 13, 700); land.style.cssText += `;width:${tw("88.88%", 13, 700) + 2}px;text-align:right`; land.classList.add("tab");
  const troops = label("", 12, 500, T.TEXT_2); troops.style.cssText += `;width:${tw("888.8K", 12, 500) + 2}px;text-align:right`; troops.classList.add("tab");
  el.append(rank, sw, flag, name, mark, land, troops);
  const r = { el, owner_id: 0, is_me: false, _flag: null, _tt: "" };
  el.addEventListener("mouseenter", () => { if (ctx.touch) return; if (!r.is_me) el.style.background = "rgba(255,255,255,.07)"; ctx.hooks.hoverOwner && ctx.hooks.hoverOwner(r.owner_id); });
  el.addEventListener("mouseleave", () => { if (!r.is_me) el.style.background = ""; ctx.hooks.hoverOwner && ctx.hooks.hoverOwner(0); });
  el.addEventListener("click", (e) => { e.stopPropagation(); if (r.owner_id) { const m = ctx.my(); if (!ctx.me() || (m && !m.alive)) ctx.sfx("spectate_switch"); ctx.hooks.focusOwner && ctx.hooks.focusOwner(r.owner_id); } onPress(); });
  r.set = (o, n) => {
    r.owner_id = o.id; r.is_me = o.id === ctx.me();
    rank.textContent = n; sw.style.background = css(o.color);
    if (o.cflag !== r._flag) { r._flag = o.cflag; const u = flagUrl(o.cflag); if (u) { flag.src = u; flag.style.display = ""; } else flag.style.display = "none"; }
    name.textContent = o.name; land.textContent = fmtPct(s.land_share(o.id));
    const f = fmtTroops(o.troops); if (f !== r._tt) { r._tt = f; fitLabel(troops, f, tw("888.8K", 12, 500) + 2, 12, 8, 500); }
    const mine = ctx.my();
    const threat = mine && !r.is_me && mine.troops > 0 && o.troops > 3 * mine.troops && !s.are_allies(ctx.me(), o.id) && s.borders_owner(ctx.me(), o.id);
    troops.style.color = css(threat ? T.RED : T.TEXT_2);
    const ally = s.are_allies(ctx.me(), o.id), traitor = s.is_traitor(o.id);
    show(mark, ally || traitor); if (traitor) setIcon(mark, "betray", T.RED); else if (ally) setIcon(mark, "alliance", T.GREEN);
    name.style.color = css(r.is_me ? T.AMBER_HI : traitor ? [1, 0.7, 0.72, 1] : T.TEXT);
    rank.style.color = css(n === 1 ? T.GOLD : T.TEXT_3);
    el.style.background = r.is_me ? css(T.AMBER, 0.12) : ""; el.style.boxShadow = r.is_me ? `inset 0 0 0 1px ${css(T.AMBER, 0.35)}` : "";
  };
  return r;
}

export function createLeaderboard(ctx, parent) {
  const s = ctx.state;
  const panel = glass(8, 10); panel.style.display = "none";
  const v = h("div.col", { style: "gap:4px" });
  const count = label("", 11, 600, T.TEXT_3); count.style.cssText += ";width:64px;text-align:right";
  const close = h("button.b-ghost", { style: "min-height:26px;width:26px;padding:6px;border-radius:6px" }, icon("close", 11, "currentColor"));
  const header = h("div.row", { style: "gap:8px;padding:0 4px 0 10px" }, icon("leaderboard", 14, T.AMBER), label("LEADERBOARD", 12, 800, T.TEXT, 2), h("span", { style: "flex:1" }), count, close);
  const c1 = caption("#", 10); c1.style.cssText += ";width:26px;text-align:right";
  const c2 = caption("Nation", 10); c2.style.cssText += ";flex:1 1 auto;min-width:18px";
  const c3 = caption("Land", 10); c3.style.cssText += `;width:${tw("88.88%", 13, 700) + 2}px;text-align:right`;
  const c4 = caption("Troops", 10); c4.style.cssText += `;width:${tw("888.8K", 12, 500) + 2}px;text-align:right`;
  const cols = h("div.row", { style: "gap:8px;padding:0 10px" }, c1, c2, c3, c4);
  const list = h("div.col", { style: "gap:0" });
  const teamBox = h("div.col", { style: "gap:2px;display:none;padding:0 10px" });
  list.append(teamBox);
  const rows = []; let openedAt = 0;
  for (let i = 0; i < ROWS; i++) { const r = makeRow(ctx, () => (openedAt = performance.now())); rows.push(r); list.append(r.el); }
  const pinSep = label("···", 12, 700, T.TEXT_3); pinSep.style.textAlign = "center"; pinSep.style.display = "block"; list.append(pinSep);
  const pins = [];
  v.append(header, cols, h("div.div-h"), list); panel.append(v); parent.append(panel);
  const pill = h("button.b-glass", { style: `position:absolute;min-height:40px;width:170px;border-radius:999px;padding:6px 14px;font-size:13px;background:${css(T.GLASS)};gap:8px;overflow:hidden;justify-content:flex-start` }, icon("leaderboard", 16, "currentColor"));
  const pillT = h("span.ell"); pill.append(pillT); pill.style.display = "none"; parent.append(pill);
  pill.addEventListener("click", (e) => { e.stopPropagation(); api.set_open(true); });
  close.addEventListener("click", (e) => { e.stopPropagation(); api.set_open(false); });
  let expanded = false, shown = true, pillEnabled = true, dirty = true, accum = 0, layoutKey = "";

  function applyVis() { if (!shown) { panel.style.display = "none"; pill.style.display = "none"; return; } show(panel, expanded); pill.style.display = !expanded && pillEnabled ? "flex" : "none"; }
  function setPill(rank, leader) {
    let text = "Leaderboard";
    if (rank > 0) text = `#${rank}  ·  ${fmtPct(s.land_share(ctx.me()))}`;
    else if (leader) { let nm = leader.name; if (nm.length > 10) nm = nm.slice(0, 9) + "…"; text = `${nm}  ${fmtPct(s.land_share(leader.id))}`; }
    if (pillT.textContent !== text) pillT.textContent = text;
  }
  function refreshTeams() {
    if (!s.is_team_game()) { teamBox.style.display = "none"; return; }
    teamBox.style.display = "flex"; teamBox.innerHTML = "";
    const mine = ctx.me() ? s.team_of(ctx.me()) : 0, teams = s.team_ranking(), limit = ctx.compact ? 3 : TEAM_ROWS;
    teams.forEach((r, i) => {
      if (i + 1 > limit && r.team !== mine) return;
      const col = s.team_color(r.team);
      const nm = label(ctx.team_label(r.team), 12, r.team === mine ? 800 : 600, r.team === mine ? ownerUiColor(col) : T.TEXT); nm.classList.add("ell"); nm.style.flex = "1 1 auto";
      teamBox.append(h("div.row", { style: "gap:6px;height:22px" }, swatch(col, 10, 3), nm, label(String(r.members), 11, 600, T.TEXT_3), label(fmtPct(ctx.team_share(r.team, r.tiles)), 12, 700, T.TEXT)));
    });
    teamBox.append(h("div.div-h"));
  }
  function refresh() {
    dirty = false; const mine = ctx.me();
    if (!expanded) { setPill(mine ? ctx.rank_of(mine) : 0, ctx.leader()); return; }
    const ranking = s.ranking(); const shown = Math.min(ctx.compact ? 5 : ROWS, ranking.length);
    let myRank = -1; ranking.forEach((o, i) => { if (o.id === mine && myRank < 0) myRank = i + 1; });
    rows.forEach((r, i) => { r.el.style.display = i < shown ? "flex" : "none"; if (i < shown) r.set(ranking[i], i + 1); });
    const pinIdx = []; for (let i = shown; i < ranking.length; i++) if (ranking[i].id === mine && mine) pinIdx.push(i);
    pinIdx.forEach((idx, j) => { let r = pins[j]; if (!r) { r = makeRow(ctx, () => (openedAt = performance.now())); pins.push(r); list.append(r.el); } r.el.style.display = "flex"; r.el.style.height = (ctx.touch ? 44 : 28) + "px"; r.set(ranking[idx], idx + 1); });
    for (let j = pinIdx.length; j < pins.length; j++) { pins[j].el.style.display = "none"; pins[j].owner_id = 0; }
    pinSep.style.display = pinIdx.length ? "block" : "none";
    refreshTeams();
    count.textContent = `${ranking.length} alive`;
    setPill(myRank, ranking[0] || null);
  }
  const api = {
    panel, pill, get expanded() { return expanded; }, toggled: null,
    set_open(on) { const was = expanded; expanded = on; openedAt = performance.now(); applyVis(); if (on && !was) { panel.style.animation = "ui-pop .3s"; ctx.sfx("open", -8); } else if (!on && was) ctx.sfx("close", -8); refresh(); if (on !== was && api.toggled) api.toggled(on); },
    toggle() { api.set_open(!expanded); },
    close_for_match() { expanded = false; applyVis(); },
    apply_layout(top) {
      pillEnabled = !ctx.compact; const key = ctx.compact ? "compact" : ctx.touch ? "touch" : "desktop"; if (key !== layoutKey) { layoutKey = key; if (ctx.compact) expanded = false; }
      const right = 12 + ctx.insets.z, w = ctx.compact ? 250 : 300;
      for (const c of [panel, pill]) { c.style.right = right + "px"; c.style.left = ""; c.style.top = top + "px"; }
      panel.style.width = w + "px";
      for (const r of rows.concat(pins)) r.el.style.height = (ctx.touch ? 44 : 28) + "px";
      close.style.width = close.style.minHeight = (ctx.touch ? 44 : 26) + "px"; pill.style.minHeight = (ctx.touch ? 44 : 40) + "px";
      cols.style.display = ctx.compact ? "none" : "flex"; applyVis(); dirty = true;
    },
    place_pill_left_of(r) { pill.style.right = ctx.vp.x - r.x + 8 + "px"; pill.style.top = r.y + (r.h - pill.offsetHeight) / 2 + "px"; },
    bottom_edge() { if (panel.style.display !== "none") return panel.offsetTop + panel.offsetHeight; if (pill.style.display !== "none") return pill.offsetTop + pill.offsetHeight; return -1; },
    my_rank() { return ctx.me() ? ctx.rank_of(ctx.me()) : 0; },
    mark_dirty() { dirty = true; }, refresh,
    set visible(v) { shown = !!v; if (!v) { panel.style.display = "none"; pill.style.display = "none"; } else applyVis(); }, get visible() { return panel.style.display !== "none" || pill.style.display !== "none"; },
    update(dt) { if (ctx.compact && expanded && performance.now() - openedAt > PEEK_SECONDS * 1000) api.set_open(false); accum += dt; if (accum >= 1 && (dirty || true)) { accum = 0; refresh(); } },
  };
  return api;
}
