// The loading page (port of release/loading_shell.html): the World map drifting under the title's vignette, the wordmark, one bar over the
// stages, a tip. viewer.html paints it before any module loads; viewer.js calls fcSplash.stage(...) and fcSplash.done().
import { TIPS, DESK_TIPS } from "./splash_tips.js";
const $ = (id) => document.getElementById(id);
const root = $("fc-splash");
if (root) {
  const fill = $("fc-fill"), pct = $("fc-pct"), stageEl = $("fc-stage"), detail = $("fc-detail"), tipEl = $("fc-tip-text"), panel = $("fc-panel");
  let T0 = performance.now();
  let STAGES = { browser: [0, 8, "Starting up"], modules: [8, 55, "Loading the game"], interface: [55, 72, "Building the interface"], sound: [72, 96, "Loading the sound"], world: [96, 100, "Opening the world"] };
  const BOOT = STAGES, ROUND = { start: [0, 12, "Starting the match"], map: [12, 60, "Loading the map"], nations: [60, 92, "Placing the nations"], world: [92, 100, "Opening the world"] };
  const BOOT_LABELS = ["Browser", "Modules", "Interface", "World"], ROUND_LABELS = ["Match", "Map", "Nations", "World"];
  let ORDER = Object.keys(STAGES);
  let cur = "", shown = 0, target = 0, finished = false, raf = 0, tipTimer = 0, doneT = 0, hideT = 0, dog = 0;
  const img = new Image(); img.onload = () => $("fc-map").classList.add("on"); img.src = "img/world.jpg";
  const touch = (navigator.maxTouchPoints || 0) > 0 && matchMedia("(pointer: coarse)").matches;
  const tips = touch ? TIPS.map((t) => t.replace(/Right-click/g, "Long-press").replace(/Click/g, "Tap").replace(/click/g, "tap")) : TIPS.concat(DESK_TIPS);
  let ti = Math.floor(Math.random() * tips.length);
  const nextTip = () => { tipEl.textContent = Math.random() < 0.01 ? "This message is very rare." : tips[ti]; ti = (ti + 1) % tips.length; };
  nextTip();
  tipTimer = setInterval(() => { tipEl.classList.add("out"); setTimeout(() => { nextTip(); tipEl.classList.remove("out"); }, 360); }, 6500);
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
    clearTimeout(dog); doneT = setTimeout(() => { root.classList.add("gone"); clearInterval(tipTimer); cancelAnimationFrame(raf); hideT = setTimeout(() => { if (finished) root.style.display = "none"; }, 600); }, wait); // (kept for the next round)
  }
  function fail(msg) {
    if (finished) return; root.classList.add("failed"); steps(cur || "modules", true); stageEl.textContent = "Could not load";
    const n = $("fc-notice"); n.style.display = "block"; n.textContent = String(msg || "Unknown error").slice(0, 400) + " Try a hard refresh (Ctrl+Shift+R).";
  }
  addEventListener("error", (e) => fail(e.message)); addEventListener("unhandledrejection", (e) => fail(e.reason && e.reason.message)); // (fail() ignores a finished splash; begin() arms it again for each round)
  /** the loading page again, for one round (solo start, joining a match): Match / Map / Nations / World, then done() */
  function begin() {
    if (!finished && cur && STAGES === ROUND) return; // already up for a round
    clearTimeout(doneT); clearTimeout(hideT); clearTimeout(dog); dog = setTimeout(() => fail("The match took too long to start."), 30000); // (a stuck start shows its error instead of a bar that never ends)
    STAGES = ROUND; ORDER = Object.keys(ROUND); finished = false; cur = ""; shown = target = 0; T0 = performance.now();
    root.className = ""; root.style.display = ""; $("fc-notice").style.display = "none"; fill.style.transform = "scaleX(0)"; pct.textContent = "0%";
    document.querySelectorAll(".fc-step").forEach((el, i) => { el.dataset.step = ORDER[i]; el.className = "fc-step"; el.querySelector("span").textContent = ROUND_LABELS[i]; });
    nextTip(); clearInterval(tipTimer); tipTimer = setInterval(() => { tipEl.classList.add("out"); setTimeout(() => { nextTip(); tipEl.classList.remove("out"); }, 360); }, 6500);
    cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); stage("start");
  }
  /** inside a stage: the bar to `frac` (0..1) of that stage's span */
  function progress(frac) { if (finished || !cur) return; const [lo, hi] = STAGES[cur]; target = Math.max(target, lo + (hi - 1 - lo) * Math.max(0, Math.min(1, frac))); }
  /** a line in place of the stage name (e.g. the click that lets the sound start) */
  function prompt(text) { if (!finished) { stageEl.textContent = text; detail.textContent = ""; } }
  window.fcSplash = { stage, done, fail, begin, progress, prompt };
  detail.textContent = ""; stage("modules"); raf = requestAnimationFrame(paint);
}
