// Small shared widgets: FillBar (client/ui/fill_bar.gd), CountLabel (count_label.gd), the hold ring and the busy chip.
import { T, css, h, glass } from "./theme.js";

/** a rounded progress track with an animated fill, a goal line and markers ({v, color}) */
export function fillBar(barH = 4, col = T.CYAN) {
  const e = h("div", { style: `position:relative;height:${Math.max(barH, 4)}px;min-width:40px` });
  const track = h("div", { style: `position:absolute;left:0;right:0;top:50%;height:${barH}px;margin-top:${-barH / 2}px;border-radius:${barH / 2}px;background:rgba(255,255,255,.08)` });
  const glow = h("div", { style: `position:absolute;left:-1.5px;top:50%;height:${barH + 3}px;margin-top:${-(barH + 3) / 2}px;border-radius:${barH / 2 + 1.5}px` });
  const fill = h("div", { style: `position:absolute;left:0;top:50%;height:${barH}px;margin-top:${-barH / 2}px;border-radius:${barH / 2}px` });
  const goal = h("div", { style: `position:absolute;top:50%;width:2px;height:${barH + 8}px;margin-top:${-(barH + 8) / 2}px;display:none` });
  const marks = h("div", { style: "position:absolute;inset:0" });
  e.append(track, glow, fill, goal, marks);
  const b = { el: e, value: 0, target: 0, fill_color: col, fill_color_2: null, goal: -1, goal_color: T.GOLD, markers: [], glow: true, barH, _mk: "" };
  b.set_target = (v, instant = false) => { b.target = Math.max(0, Math.min(1, v || 0)); if (instant) b.value = b.target; b.draw(); };
  b.update = (dt) => { if (Math.abs(b.value - b.target) > 1e-6) { b.value += (b.target - b.value) * (1 - Math.exp(-dt * 6)); if (Math.abs(b.value - b.target) < 0.0005) b.value = b.target; b.draw(); } };
  b.draw = () => {
    const pct = b.value * 100, show = b.value > 0.002;
    fill.style.display = glow.style.display = show ? "" : "none";
    fill.style.width = `max(${barH}px, ${pct}%)`; glow.style.width = `calc(max(${barH}px, ${pct}%) + 3px)`;
    fill.style.background = b.fill_color_2 ? `linear-gradient(to right, ${css(b.fill_color)}, ${css(b.fill_color_2)})` : css(b.fill_color);
    if (b.fill_color_2) fill.style.borderRadius = "0";
    glow.style.background = css(b.fill_color, 0.22); glow.style.display = show && b.glow ? "" : "none";
    if (b.goal >= 0) { goal.style.display = ""; goal.style.left = `calc(${b.goal * 100}% - 1px)`; goal.style.background = css(b.goal_color); } else goal.style.display = "none";
    const mk = JSON.stringify(b.markers.map((m) => [m.v.toFixed(4), css(m.color || T.TEXT)]));
    if (mk !== b._mk) { b._mk = mk; marks.innerHTML = ""; for (const m of b.markers) { const x = Math.max(0, Math.min(1, m.v)) * 100; marks.append(h("div", { style: `position:absolute;left:calc(${x}% - 2px);top:50%;width:4px;height:${barH + 6}px;margin-top:${-(barH + 6) / 2}px;background:rgba(0,0,0,.6)` }), h("div", { style: `position:absolute;left:calc(${x}% - 1px);top:50%;width:2px;height:${barH + 6}px;margin-top:${-(barH + 6) / 2}px;background:${css(m.color || T.TEXT)}` })); } }
  };
  b.draw();
  return b;
}

/** a number that counts toward its target (CountLabel) */
export function countLabel(el, fmt, speed = 8) {
  const c = { el, value: 0, target: 0, fmt, set(v, instant = false) { c.target = v; if (instant || !isFinite(c.value)) c.value = v; c.paint(); }, paint() { const t = c.fmt(c.value); if (el.textContent !== t) el.textContent = t; },
    update(dt) { if (c.value !== c.target) { const d = c.target - c.value; c.value = Math.abs(d) < 1 ? c.target : c.value + d * (1 - Math.exp(-dt * speed)); c.paint(); } } };
  return c;
}

// Port of client/ui/busy_chip.gd: a glass pill with a spinning amber arc and a line ("Deploying a new world…  40%"),
// centred a little above the middle of the screen; show_text(text) / hide_chip().
export function createBusyChip(parent) {
  const pill = glass(16, 9, 999); Object.assign(pill.style, { display: "none", position: "absolute", left: "50%", top: "32%", transform: "translate(-50%,-50%)", pointerEvents: "none", zIndex: 40 });
  const spin = h("span", { style: `width:18px;height:18px;box-sizing:border-box;border-radius:50%;border:2px solid rgba(255,255,255,.14);border-top-color:${css(T.AMBER)};animation:fcspin 1.14s linear infinite;flex:0 0 auto` });
  const text = h("span", { style: `font:700 14px Rubik,system-ui;letter-spacing:1px;color:${css(T.TEXT)};white-space:nowrap` });
  pill.append(h("div.row", { style: "gap:10px" }, spin, text)); parent.append(pill);
  if (!document.getElementById("fcspin")) { const st = document.createElement("style"); st.id = "fcspin"; st.textContent = "@keyframes fcspin{to{transform:rotate(360deg)}}"; document.head.append(st); }
  let hiding = null;
  return {
    show_text(t) { text.textContent = t; if (hiding) { hiding.cancel(); hiding = null; } if (pill.style.display === "none") { pill.style.display = ""; pill.animate([{ opacity: 0, transform: "translate(-50%,-50%) scale(.94)" }, { opacity: 1, transform: "translate(-50%,-50%) scale(1)" }], { duration: 250, easing: "cubic-bezier(.2,1.4,.4,1)" }); } },
    hide_chip() { if (pill.style.display === "none" || hiding) return; hiding = pill.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200 }); hiding.onfinish = () => { pill.style.display = "none"; hiding = null; }; },
  };
}
