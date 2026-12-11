// Memory readout for phones and tablets (?mem=1; port of client/ui/mem_overlay.gd).
const KEY = "rf_memlog";
export function createMemOverlay(enabled) {
  if (!enabled) return { frame() {} };
  let prev = "";
  try { prev = localStorage.getItem(KEY) || ""; } catch {}
  const el = document.createElement("div");
  el.style.cssText = "position:fixed;left:8px;bottom:6px;z-index:100;pointer-events:none;font:12px/1.3 ui-monospace,monospace;color:rgba(255,255,255,.85);text-shadow:1px 1px 0 rgba(0,0,0,.9);white-space:pre";
  document.body.appendChild(el);
  let lastAt = 0;
  return {
    frame(now, info) {
      if (now - lastAt < 1000) return;
      lastAt = now;
      const pm = typeof performance !== "undefined" && performance.memory ? performance.memory : null;
      const mem = pm ? `heap ${Math.round(pm.usedJSHeapSize / 1048576)}/${Math.round(pm.jsHeapSizeLimit / 1048576)} MB` : `heap n/a`;
      const t = info.tick || 0;
      const cur = `${mem} t${Math.floor(t / 600)}:${String(Math.floor(t / 10) % 60).padStart(2, "0")} fps ${Math.round(info.fps || 0)} px ${info.w || 0}x${info.h || 0}`;
      el.textContent = prev ? `last run: ${prev}\n${cur}` : cur;
      try { localStorage.setItem(KEY, cur); } catch {}
    },
  };
}
