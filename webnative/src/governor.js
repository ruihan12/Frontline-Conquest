// Port of game/quality_governor.gd (owner ask 2026-12-01): auto quality for slow machines. Pure logic: the viewer feeds
// every frame's real delta and applies `level`:
//   0  as the player set it (a machine that keeps its frame rate is never touched)
//   1  name plates re-place every 0.25 s (0.1 s at level 0)
//   2  plates every 0.5 s
//   3  (floor) plates every 1 s, and the map renders at 1 device px per CSS px (Godot: its logical size), not on touch
// Down: the smoothed frame time stays over 24 ms for 3 s; up: under 17.5 ms for 15 s; 6 s between changes; a lone frame
// over 0.25 s is ignored, three in a row count; a smoothed frame time over 100 ms goes straight to the floor. Frozen
// during a match (owner 2026-12-02, "auto quality shouldn't change during matches"). Saves nothing.
export const MAX_LEVEL = 3;
const SLOW_S = 0.024, FAST_S = 0.0175, HOLD_DOWN_S = 3, HOLD_UP_S = 15, COOLDOWN_S = 6, SPIKE_S = 0.25, SPIKE_RUN = 3, CRAWL_S = 0.1, EMA_K = 0.08;
export const namesPlaceMs = (l) => [100, 250, 500, 1000][Math.max(0, Math.min(MAX_LEVEL, l))];

export function createGovernor() {
  let slowT = 0, fastT = 0, cool = COOLDOWN_S, primed = false, spikes = 0;
  const g = {
    enabled: true, level: 0, ema: 0.0166, changes: 0, frozen: false,
    /** one frame of dt seconds; true when the level changed */
    feed(dt) {
      if (!g.enabled || g.frozen || dt <= 0) return false;
      if (dt > SPIKE_S) { spikes++; if (spikes < SPIKE_RUN) return false; dt = Math.min(dt, 1); } else spikes = 0;
      if (!primed) { primed = true; g.ema = dt; } else g.ema += (dt - g.ema) * EMA_K;
      cool = Math.max(0, cool - dt);
      if (g.ema > SLOW_S) { slowT += dt; fastT = 0; } else if (g.ema < FAST_S) { fastT += dt; slowT = 0; } else { slowT = 0; fastT = 0; }
      if (g.ema > CRAWL_S && slowT >= 1 && g.level < MAX_LEVEL) return step(MAX_LEVEL);
      if (cool > 0) return false;
      if (slowT >= HOLD_DOWN_S && g.level < MAX_LEVEL) return step(g.level + 1);
      if (fastT >= HOLD_UP_S && g.level > 0) return step(g.level - 1);
      return false;
    },
    /** off: level back to 0; true when the level changed */
    set_enabled(on) { if (on === g.enabled) return false; g.enabled = on; const was = g.level; slowT = fastT = 0; if (!on) g.level = 0; return g.level !== was; },
    set_frozen(on) { if (on === g.frozen) return; g.frozen = on; slowT = fastT = 0; spikes = 0; primed = false; if (!on) cool = COOLDOWN_S; },
    label() { return g.enabled ? `auto q${g.level}` : "auto off"; },
  };
  function step(l) { g.level = Math.max(0, Math.min(MAX_LEVEL, l)); slowT = fastT = 0; cool = COOLDOWN_S; g.changes++; return true; }
  return g;
}
