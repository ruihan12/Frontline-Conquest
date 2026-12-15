// The loading page (port of release/loading_shell.html): the World map drifting under the title's vignette, the wordmark, one bar over the
// stages, a tip. viewer.html paints it before any module loads; viewer.js calls fcSplash.stage(...) and fcSplash.done().
import { TIPS, DESK_TIPS } from "./splash_tips.js";
const $ = (id) => document.getElementById(id);
const root = $("fc-splash");
if (root) {
  const fill = $("fc-fill"), pct = $("fc-pct"), stageEl = $("fc-stage"), detail = $("fc-detail"), tipEl = $("fc-tip-text"), panel = $("fc-panel");
  const T0 = performance.now();
  const STAGES = { browser: [0, 8, "Starting up"], modules: [8, 55, "Loading the game"], interface: [55, 90, "Building the interface"], world: [90, 100, "Opening the world"] };
  const ORDER = Object.keys(STAGES);
  let cur = "", shown = 0, target = 0, finished = false, raf = 0;
  const img = new Image(); img.onload = () => $("fc-map").classList.add("on"); img.src = "img/world.jpg";
  const touch = (navigator.maxTouchPoints || 0) > 0 && matchMedia("(pointer: coarse)").matches;
  const tips = touch ? TIPS.map((t) => t.replace(/Right-click/g, "Long-press").replace(/Click/g, "Tap").replace(/click/g, "tap")) : TIPS.concat(DESK_TIPS);
  let ti = Math.floor(Math.random() * tips.length);
  const nextTip = () => { tipEl.textContent = Math.random() < 0.01 ? "This message is very rare." : tips[ti]; ti = (ti + 1) % tips.length; };
  nextTip();
  const tipTimer = setInterval(() => { tipEl.classList.add("out"); setTimeout(() => { nextTip(); tipEl.classList.remove("out"); }, 360); }, 6500);
  function steps(name, bad) {
    const at = ORDER.indexOf(name);
    document.querySelectorAll(".fc-step").forEach((el) => { const i = ORDER.indexOf(el.dataset.step); el.className = "fc-step" + (bad && i === at ? " bad" : i < at || name === "done" ? " ok" : i === at ? " now" : ""); });
  }
  function paint() {
    // the bar eases toward the end of the current stage's span (the browser gives no progress for module loading)
    const cap = finished ? 100 : cur ? STAGES[cur][1] - 1 : 0;
    target += (cap - target) * 0.06; if (finished) target = Math.min(100, target + 2);
    shown = Math.max(shown, Math.min(100, target));
    fill.style.transform = `scaleX(${shown / 100})`; pct.textContent = Math.round(shown) + "%"; panel.setAttribute("aria-valuenow", Math.round(shown));
    if (!(finished && shown >= 99.5)) raf = requestAnimationFrame(paint);
  }
  function stage(name) { if (!STAGES[name] || finished) return; cur = name; target = Math.max(target, STAGES[name][0]); stageEl.textContent = STAGES[name][2]; steps(name); }
  function done() {
    if (finished) return; finished = true; stageEl.textContent = "Ready"; steps("done"); root.classList.add("done");
    const wait = Math.max(0, 900 - (performance.now() - T0)); // a flash is worse than a short hold
    setTimeout(() => { root.classList.add("gone"); clearInterval(tipTimer); cancelAnimationFrame(raf); setTimeout(() => root.remove(), 600); }, wait);
  }
  function fail(msg) {
    if (finished) return; root.classList.add("failed"); steps(cur || "modules", true); stageEl.textContent = "Could not load";
    const n = $("fc-notice"); n.style.display = "block"; n.textContent = String(msg || "Unknown error").slice(0, 400) + " Try a hard refresh (Ctrl+Shift+R).";
  }
  addEventListener("error", (e) => fail(e.message), { once: true }); addEventListener("unhandledrejection", (e) => fail(e.reason && e.reason.message), { once: true });
  window.fcSplash = { stage, done, fail };
  detail.textContent = ""; stage("modules"); raf = requestAnimationFrame(paint);
}
