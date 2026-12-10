// Owner console (F2 or Esc then Tab, as the Godot client): only when the account server signs a token for this account (GET /admin/token).
// Each line goes to the match server as an intent {type: console, payload, sig, cmd, tile}; the answer comes back as S_EVENT type console.
import { adminToken, session } from "./account.js";
export function createConsole(send, tileAt) {
  let tok = null, el = null, log = null, inp = null, escAt = 0;
  const load = async () => { if (tok !== null) return tok; if (!session.token || session.guest) return null; try { tok = await adminToken(); } catch { tok = false; } return tok; };
  const build = () => {
    el = document.createElement("div"); el.style.cssText = "position:fixed;left:10px;top:60px;width:min(520px,92vw);z-index:12;background:rgba(8,12,24,.94);border:1px solid #3a4a75;border-radius:10px;padding:8px;font:13px ui-monospace,monospace;color:#cfe3ff;display:none";
    el.innerHTML = `<div id=clog style="max-height:40vh;overflow:auto;white-space:pre-wrap"></div><input id=cin style="width:100%;box-sizing:border-box;margin-top:6px;padding:7px;border-radius:7px;border:1px solid #3a4a75;background:#0f1730;color:#fff;font:13px ui-monospace,monospace" placeholder="help · gold +N · troops +N · god · spawn city 3 · nuke atom (at the last tapped tile)">`;
    document.body.appendChild(el); log = el.querySelector("#clog"); inp = el.querySelector("#cin");
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape") toggle(false); if (e.key !== "Enter" || !inp.value.trim()) return; const cmd = inp.value.trim().slice(0, 120); inp.value = ""; line("> " + cmd);
      send({ type: "console", payload: tok.payload, sig: tok.sig, cmd, tile: tileAt() }); };
  };
  const line = (t) => { const d = document.createElement("div"); d.textContent = t; log.appendChild(d); log.scrollTop = 1e9; };
  const toggle = async (show) => { if (!(await load())) return; if (!el) build(); const on = show ?? el.style.display === "none"; el.style.display = on ? "block" : "none"; if (on) inp.focus(); };
  addEventListener("keydown", (e) => { if (e.target && e.target.tagName === "INPUT") return;
    if (e.key === "F2") { e.preventDefault(); toggle(); } else if (e.key === "Escape") escAt = performance.now(); else if (e.key === "Tab" && performance.now() - escAt < 1500) { e.preventDefault(); toggle(); } });
  return { answer(e) { if (!el) build(); line(e.text || ""); if (e.flags) line("  " + Object.entries(e.flags).map(([k, v]) => `${k} ${v ? "on" : "off"}`).join(" · ")); }, get owner() { return !!tok; } };
}
