// Port of client/ui/spawn_overlay.gd (SpawnOverlay.luau): the spawn-phase banner at the top: what to do (choose a start,
// capital placed, spectating, drop into the war), the shared countdown ring and "N / M placed" (online).
import { T, css, h, label, glass, show } from "./theme.js";
import { PHASE_SPAWN, PHASE_PLAYING, KIND_HUMAN } from "./ctx.js";

const TITLE_PX = 14, RING_PX = 40;

export function createSpawnOverlay(ctx, parent) {
  const s = ctx.state;
  const panel = glass(22, 14); panel.style.display = "none"; parent.append(panel);
  const title = label("CHOOSE YOUR STARTING LOCATION", TITLE_PX, 800, T.TEXT, 1), sub = label("Click unclaimed land for your free capital City.", 12, 500, T.TEXT_2), placedL = label("", 12, 600, T.TEXT_3);
  placedL.style.display = "none";
  const count = label("", 12, 700, T.TEXT_2), side = h("div.row", { style: "gap:8px;display:none" }, h("div.div-v", { style: "height:26px" }), count);
  const ring = document.createElement("canvas"); const rg = ring.getContext("2d");
  const row = h("div.row", { style: "gap:14px" }, h("div.col", { style: "gap:1px" }, title, sub, placedL), side, ring);
  panel.append(row);
  let accum = 0, lastSec = -1, ringPx = RING_PX, total = 20;
  function drawRing(frac, secs, urgent) {
    const dpr = (window.devicePixelRatio || 1) * ctx.ui_scale, px = Math.round(ringPx * dpr);
    if (ring.width !== px) { ring.width = ring.height = px; ring.style.width = ring.style.height = ringPx + "px"; }
    rg.setTransform(dpr, 0, 0, dpr, 0, 0); rg.clearRect(0, 0, ringPx, ringPx);
    const c = ringPx / 2, r = c - 3; rg.lineWidth = 4; rg.lineCap = "butt";
    rg.strokeStyle = "rgba(255,255,255,.1)"; rg.beginPath(); rg.arc(c, c, r, 0, 6.2832); rg.stroke();
    if (frac > 0) { rg.strokeStyle = css(urgent ? T.RED : T.AMBER); rg.beginPath(); rg.arc(c, c, r, -Math.PI / 2, -Math.PI / 2 + 6.2832 * frac); rg.stroke(); }
    rg.fillStyle = css(T.TEXT); rg.font = "800 20px Rubik, system-ui"; rg.textAlign = "center"; rg.textBaseline = "middle"; rg.fillText(String(secs), c, c + 1);
  }
  function place() {
    const top = (ctx.compact ? 8 : 12) + ctx.insets.y, pt = ctx.place_top(panel.offsetWidth || 420, top);
    Object.assign(panel.style, { left: `calc(50% + ${pt[0]}px)`, transform: "translateX(-50%)", top: pt[1] + "px" });
  }
  const api = {
    panel,
    set visible(v) { const was = panel.style.display !== "none"; show(panel, v); if (v && !was) api.on_show(); }, get visible() { return panel.style.display !== "none"; },
    apply_layout() {
      panel.style.pointerEvents = ctx.touch ? "auto" : "none";
      if (ctx.compact) { title.style.fontSize = "13px"; panel.style.padding = "4px 8px 4px 12px"; ringPx = 36; row.style.gap = "10px"; }
      else { title.style.fontSize = TITLE_PX + "px"; panel.style.padding = "8px 12px 8px 16px"; ringPx = RING_PX; row.style.gap = "14px"; }
      place();
    },
    bottom_edge: () => panel.offsetTop + panel.offsetHeight,
    on_show() { lastSec = -1; accum = 0; api.refresh(); panel.style.animation = "ui-pop .45s .05s both"; },
    refresh() {
      const o = ctx.my(), placed = !!(o && o.spawned), gs = s.spawn_seconds_left(); let left = -1;
      const mp = s.sharedSpawn(), solo = !mp; // (the room's S_LOBBY "on" is only the waiting room: after it closes this is still an online match)
      if (gs >= 0) { left = gs; total = mp ? (s.raw.lobby && s.raw.lobby.spawn) || 20 : 50 / 10; } // (solo: SOLO_COUNTDOWN_TICKS / TICK_RATE = 5 s; online: the one shared spawn timer)
      const ringOn = left >= 0 && s.phase === PHASE_SPAWN && (mp || placed); // (solo: the countdown starts once the capital is placed)
      ring.style.display = ringOn ? "" : "none";
      if (left >= 0 && (mp || placed)) {
        drawRing(Math.min(1, Math.max(0, left / Math.max(total, 0.1))), Math.ceil(left), left <= 5);
        const sec = Math.ceil(left); if (sec !== lastSec && sec <= 5 && sec > 0 && lastSec >= 0) ctx.sfx("tick", sec > 1 ? -4 : 0); lastSec = sec;
      }
      const late = s.phase === PHASE_PLAYING, verb = ctx.touch ? "Tap" : "Click", caps = ctx.capitals_on(); // (no capitals in this match: nothing is placed but a start)
      if (!ctx.me()) { title.textContent = "COMMANDERS ARE DEPLOYING"; sub.textContent = "You are spectating this match."; }
      else if (late && !placed) { title.textContent = "DROP INTO THE WAR"; sub.textContent = caps ? verb + " unclaimed land for your free capital City." : verb + " unclaimed land to join the fight."; }
      else if (placed && solo && left >= 0) { title.textContent = "DEPLOYING IN " + Math.ceil(left); sub.textContent = verb + (caps ? " elsewhere to relocate your capital." : " elsewhere to move your start."); }
      else if (placed) { title.textContent = caps ? "CAPITAL PLACED" : "START PLACED"; sub.textContent = verb + (caps ? " elsewhere to relocate until the countdown ends." : " elsewhere to move your start until the countdown ends."); }
      else { title.textContent = "CHOOSE YOUR STARTING LOCATION"; sub.textContent = caps ? verb + " unclaimed land for your free capital City." : verb + " unclaimed land to start there."; }
      // players placed (online is always multiplayer)
      side.style.display = mp && !ctx.compact ? "flex" : "none"; show(placedL, mp && ctx.compact);
      let humans = 0, pl = 0; for (const n of s.owners()) if (n.kind === KIND_HUMAN && n.alive) { humans++; if (n.spawned) pl++; }
      if (ctx.compact) placedL.textContent = `${pl} / ${humans} commanders placed`; else count.textContent = `${pl} / ${humans} placed`;
      place();
    },
    update(dt) { accum += dt; if (accum >= 0.1 && panel.style.display !== "none") { accum = 0; api.refresh(); } },
  };
  return api;
}
