import { unlock } from "./audio.js";
// Title screen: name entry and Play. The connection starts only after Play (or at once with ?auto=1).
const CSS = `#title{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 30%,#1c2a52,#0b1224);z-index:10;font-family:system-ui,sans-serif;color:#eef2ff}
#title .box{width:min(420px,92vw);padding:26px;text-align:center;background:rgba(19,27,48,.9);border:1px solid rgba(243,179,79,.5);border-radius:16px}
#title h1{margin:0 0 4px;font-size:30px;letter-spacing:1px;color:#f3b34f}#title p{margin:0 0 16px;color:#9db0d8}
#title input{width:100%;padding:11px;border-radius:9px;border:1px solid #3a4a75;background:#0f1730;color:#fff;font:600 16px system-ui;text-align:center;box-sizing:border-box}
#title button{margin-top:14px;width:100%;padding:12px;border:0;border-radius:10px;background:#f3b34f;color:#1b1b1b;font:800 17px system-ui;cursor:pointer}
#title small{display:block;margin-top:12px;color:#7f90b8}`;
export function showTitle(onPlay) {
  const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
  const t = document.createElement("div"); t.id = "title";
  t.innerHTML = `<div class=box><h1>FRONTLINE CONQUEST</h1><p>Web-native test client</p><input id=nm maxlength=20 placeholder="Your name (blank: guest)" autocomplete=off><button id=go>Play</button><small>Tap the map to pick a start, then attack neutral land.</small></div>`;
  document.body.appendChild(t);
  const nm = t.querySelector("#nm"); nm.value = localStorage.getItem("fcname") || "";
  const go = () => { unlock(); const n = nm.value.trim(); localStorage.setItem("fcname", n); t.remove(); onPlay(n); };
  t.querySelector("#go").onclick = go; nm.onkeydown = (e) => { if (e.key === "Enter") go(); };
}
