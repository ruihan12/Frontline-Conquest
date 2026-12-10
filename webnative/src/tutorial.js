// Tutorial: a few steps shown one at a time during a real match; each moves on when the player has done it (or with Next).
// Starts in the first match unless finished or skipped (localStorage fctut=1); the title's Tutorial button starts it over.
const STEPS = [
  { text: "Tap the map to pick your starting land. The countdown at the top shows how long you have.", done: (c) => c.land > 0 },
  { text: "Tap neutral (uncoloured) land next to yours to expand. The percent buttons at the bottom set how many troops go.", done: (c, s) => c.land >= Math.max(s.land0 * 1.6, s.land0 + 150), start: (c, s) => { s.land0 = c.land; } },
  { text: "Open Build and place a City on your land: it raises your troop cap. Gold comes in over time.", done: (c, s) => (c.owned[0] || 0) > s.cities0, start: (c, s) => { s.cities0 = c.owned[0] || 0; } },
  { text: "Hold a finger on the map (or right-click) for the quick menu: attack, boat, build and bombs at that spot.", done: (c) => c.radial },
  { text: "Tap another nation's land for its card. Allies can't attack each other; you can send them troops or gold.", done: (c) => c.cardOpened },
  { text: "Take 95% of the land to win. Watch out for bombs: a SAM on your land shoots them down. Good luck!", next: true },
];
export function createTutorial(hud) {
  if (localStorage.getItem("fctut") === "1") return { check() {}, active: false };
  let i = -1, el = null; const s = {};
  const finish = () => { localStorage.setItem("fctut", "1"); localStorage.setItem("fctips", "1"); if (el) el.remove(); el = null; i = STEPS.length; };
  const show = (c) => {
    i++; if (i >= STEPS.length) return finish(); const st = STEPS[i]; if (st.start) st.start(c, s);
    if (!el) { el = document.createElement("div"); el.className = "glass"; el.style.cssText = "position:absolute;left:50%;top:110px;transform:translateX(-50%);padding:10px 14px;max-width:min(400px,92vw);text-align:center;z-index:6;pointer-events:auto"; (document.getElementById("hudroot") || document.body).appendChild(el); }
    el.innerHTML = `<div style="color:#9db0d8;font-size:12px">Tutorial ${i + 1}/${STEPS.length}</div><div style="margin:4px 0 8px">${st.text}</div><div style="display:flex;gap:8px;justify-content:center"><button class="btn pri" id=tun>${st.next ? "Done" : "Next"}</button><button class=btn id=tus>Skip tutorial</button></div>`;
    el.querySelector("#tun").onclick = () => show(c); el.querySelector("#tus").onclick = finish;
  };
  return {
    active: true,
    /** c: {land, owned, radial, cardOpened}, every HUD refresh */
    check(c) { if (i >= STEPS.length) return; if (i < 0) return show(c); const st = STEPS[i]; if (st.done && st.done(c, s)) show(c); },
  };
}
