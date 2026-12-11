// Port of client/ui/waiting_room.gd (upstream's queue card): the online waiting room over the match's map: PUBLIC MATCH /
// TEAM GAME / RANKED and the map, the countdown, the players, Vote to start (tally, the solo rule), Leave, and the
// BedWars countdown ticks. Data: the last S_LOBBY dict (state.raw.lobby).
import { T, css, h, label, icon, glass, button, setText, show, fmtTime } from "./theme.js";

const TICK_FROM_S = 10;
const teamsLabel = (c) => (c == null ? "" : typeof c === "number" || /^\d+$/.test(String(c)) ? `${+c} Teams` : String(c));

// Port of client/ui/top_commander_card.gd (inline form, as the waiting room shows it): TOP COMMANDER HERE, the name, wins and matches.
export function topCommanderCard() {
  const el = h("div", { style: `display:none;flex-direction:column;align-items:center;justify-content:center;gap:1px;align-self:center;min-width:230px;min-height:84px;box-sizing:border-box;padding:6px 12px;border-radius:24px;background:rgba(19,27,48,.93);border:1px solid ${css(T.GOLD, 0.65)};box-shadow:0 3px 7px rgba(3,8,23,.55)` });
  const heading = label("TOP COMMANDER HERE", 12, 900, T.GOLD, 2), user = label("", 23, 900, T.TEXT), stats = label("", 14, 700, T.TEXT_2);
  user.style.cssText += ";max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"; el.append(heading, user, stats);
  return {
    el,
    show_inline(row) {
      const n = String(row.username || ""), w = row.wins | 0, m = row.matches | 0; user.textContent = n;
      stats.textContent = `${w} ${w === 1 ? "win" : "wins"}  •  ${m} ${m === 1 ? "match" : "matches"}`; el.style.display = n ? "flex" : "none";
    },
  };
}

export function createWaitingRoom(ctx, parent, hooks) {
  const s = ctx.state;
  const panel = glass(26, 22, 18); Object.assign(panel.style, { display: "none", pointerEvents: "auto", left: "50%", transform: "translateX(-50%)" }); parent.append(panel);
  panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  const title = label("JOINING MULTIPLAYER", 18, 800, T.TEXT, 2), status = label("Contacting the server…", 14, 600, T.AMBER), players = label("", 12, 500, T.TEXT_2);
  players.style.cssText += ";white-space:normal;min-width:340px;max-width:520px;display:block"; status.style.display = "block";
  const vote = button("Vote to start", "b-primary", "play", 44, () => { const lb = lobby(); hooks.vote && hooks.vote(!lb.voted); }); vote.style.display = "none";
  const leave = button("Leave match", "b-glass", "exit", 44, () => hooks.leave && hooks.leave());
  const commander = topCommanderCard();
  panel.append(h("div.col", { style: "gap:10px" }, h("div.row", { style: "gap:12px" }, icon("users", 26, T.CYAN), title), status, players, commander.el, vote, leave));
  let lbRef = null, lbAt = 0, accum = 0, tickSec = -1, wasOpen = false;
  function lobby() { const lb = s.raw.lobby; if (lb !== lbRef) { lbRef = lb; lbAt = performance.now(); } return lb || {}; }
  const countdown = () => { const lb = lobby(), left = Math.max(0, +lb.left || 0); return lb.waiting ? left : Math.max(0, left - (performance.now() - lbAt) / 1000); };
  function place() { const bottom = (ctx.compact ? 20 : 40) + ctx.insets.w; panel.style.bottom = bottom + "px"; panel.style.width = ctx.compact ? Math.min(ctx.vp.x - 24, 560) + "px" : ""; }
  function countdownTicks() {
    const lb = lobby(); if (lb.waiting) { tickSec = -1; return; }
    const sec = Math.ceil(countdown()), prev = tickSec; if (sec === prev) return; tickSec = sec;
    if (prev < 0 || sec >= prev || sec > TICK_FROM_S) return;
    if (sec <= 0) ctx.sfx("countdown_gamestart", -2); else if (sec <= 5) ctx.sfx("countdown_tick_" + sec, -2); else ctx.sfx("tick", -6);
  }
  const api = {
    panel,
    /** the top verified commander on this hub (S_PARTY top_commander); empty hides the card */
    set_top_commander(row) { commander.show_inline(row || {}); },
    should_show: () => s.stateName === "pick" && !!lobby().on,
    set visible(v) { show(panel, v); if (v && !wasOpen) { ctx.sfx("queue_start"); api.refresh(); } wasOpen = v; if (!v) tickSec = -1; }, get visible() { return panel.style.display !== "none"; },
    apply_layout: place,
    refresh() {
      const lb = lobby(); let kind = "PUBLIC MATCH";
      if (lb.team) { const tm = teamsLabel(lb.teams); kind = "TEAM GAME" + (tm ? "  ·  " + tm.toUpperCase() : ""); }
      if (lb.ranked) kind = "RANKED " + (kind === "PUBLIC MATCH" ? "MATCH" : kind);
      title.textContent = kind + "  ·  " + String(hooks.mapName ? hooks.mapName() : "").toUpperCase();
      const n = +lb.players || 0, maxp = +lb.max || 0, votes = +lb.votes || 0, need = Math.max(+lb.need || 1, 1), started = !!lb.vote_started, cd = fmtTime(Math.ceil(countdown()));
      status.textContent = lb.waiting ? "Waiting for another player" : started ? "Voted to start  ·  starting in " + cd : "Match starts in " + cd;
      const names = Array.isArray(lb.names) ? lb.names : [], head = maxp > 0 ? `${n} / ${maxp} players` : `${n} players`;
      let listed = names.map(String).join(", "); if (names.length < n && names.length > 0) listed += ` +${n - names.length}`;
      players.textContent = n > 0 && listed ? head + ":  " + listed : head;
      show(vote, true);
      const tally = `${Math.min(votes, need)} / ${need}`, minP = lb.vote_min != null ? +lb.vote_min : 2, humans = lb.humans != null ? +lb.humans : n, soloIn = lb.solo_in != null ? +lb.solo_in : -1, lonely = humans < minP;
      setText(vote, started ? "Starting…" : lonely ? (soloIn > 0 ? `Vote to start needs ${minP} players  ·  or alone in ${Math.ceil(soloIn)}s` : `Vote to start needs ${minP} players`) : lb.voted ? `Voted  ·  ${tally}  (tap to undo)` : "Vote to start  ·  " + tally);
      vote.disabled = started || (lonely && !lb.voted);
      place();
    },
    update(dt) { if (panel.style.display === "none") return; countdownTicks(); accum += dt; if (accum >= 0.1) { accum = 0; api.refresh(); } },
  };
  return api;
}
