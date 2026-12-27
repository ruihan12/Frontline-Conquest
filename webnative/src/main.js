// Spike: WebGL2 territory renderer fed by a stand-in sim in a worker (10 ticks/s, changed tiles transferred back).
import { loadMap } from "./maps.js";
import { createTerritory, attachControls } from "./territory.js";
const qs = new URLSearchParams(location.search);
const MAP = qs.get("map") || "of_world4000", NATIONS = +(qs.get("nations") || 300);
const canvas = document.getElementById("c"), hud = document.getElementById("hud");

(async () => {
  const m = await loadMap("../maps/upstream", MAP);
  const terr = createTerritory(canvas, m.w, m.h, m.codes); terr.fit(); attachControls(canvas, terr);
  addEventListener("resize", () => terr.resize()); // (not fit(): that snapped the camera back to the whole map)
      // CUSTOM (owner 2026-12-27, a screenshot on iPad Safari: the terrain stopped 3/4 across the screen): the window "resize" event is not fired for every viewport change there (toolbars, rotation, split view), so the canvas also follows its own CSS size and the visual viewport
      if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => terr.resize()).observe(canvas);
      if (window.visualViewport) visualViewport.addEventListener("resize", () => terr.resize());
  const pal = [[0, 0, 0]];
  for (let i = 1; i < 1024; i++) {
    const h = (i * 137.508) % 360, s = .65, l = .5, a = s * Math.min(l, 1 - l);
    const f = (n) => { const k = (n + h / 30) % 12; return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255); };
    pal.push([f(0), f(8), f(4)]);
  }
  terr.setPalette(pal);

  const worker = new Worker("src/sim_worker.js");
  let simMs = 0, tickCount = 0, uploaded = 0;
  worker.onmessage = (e) => {
    const d = e.data;
    if (d.type === "delta") { const t = new Uint32Array(d.tiles); terr.apply(t, new Uint16Array(d.owners)); uploaded += t.length; simMs = d.simMs; tickCount++; }
  };
  const land = new Uint8Array(m.codes.length); for (let i = 0; i < land.length; i++) land[i] = m.codes[i] ? 1 : 0;
  worker.postMessage({ type: "init", w: m.w, h: m.h, land: land.buffer, nations: NATIONS }, [land.buffer]);

  const dts = []; let last = performance.now(), lastHud = last, upMs = 0;
  const frame = (now) => {
    const dt = now - last; last = now; dts.push(dt); if (dts.length > 600) dts.shift();
    upMs = terr.draw();
    if (now - lastHud > 500) {
      lastHud = now;
      const s = [...dts].sort((a, b) => a - b), avg = dts.reduce((a, b) => a + b, 0) / dts.length;
      hud.textContent = `${MAP} ${m.w}x${m.h}  nations ${NATIONS}\nfps ${(1000 / avg).toFixed(0)}  p50 ${s[s.length >> 1].toFixed(1)}  p95 ${s[(s.length * .95) | 0].toFixed(1)}  max ${s[s.length - 1].toFixed(1)} ms\nsim(worker) ${simMs.toFixed(1)} ms/tick  ticks ${tickCount}  upload ${upMs.toFixed(2)} ms  tiles ${uploaded}`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();
