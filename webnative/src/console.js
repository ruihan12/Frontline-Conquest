// Owner console (F2 or Esc then Tab, as the Godot client): only when the account server signs a token for this account (GET /admin/token).
// Terminal tab + Players tab (port of client/ui/console_players.gd). Each action sends {type: console, payload, sig, cmd, tile}.
import { adminToken, session } from "./account.js";
const GROUPS = [["*", "Everyone"], ["@others", "Everyone but me"], ["@humans", "Humans"], ["@bots", "Bots"], ["@ai", "AI nations"], ["@tribes", "Tribes"], ["@team", "My team"]];
export function createConsole(send, tileAt, nationsOf = () => [], isLocal = () => false) {
  let tok = null, el = null, log = null, inp = null, escAt = 0, tab = "term", target = "@others", listEl = null, tgtEl = null, statEl = null;
  const load = async () => { if (isLocal()) return (tok = { payload: "", sig: "" }); /* an offline match is yours alone: no token */ if (tok !== null) return tok; if (!session.token || session.guest) return null; try { tok = await adminToken(); } catch { tok = false; } return tok; };
  const run = (cmd) => {
    cmd = String(cmd || "").trim().slice(0, 120); if (!cmd || !tok) return;
    line("> " + cmd); send({ type: "console", payload: tok.payload, sig: tok.sig, cmd, tile: tileAt() });
  };
  const select = (sel) => {
    target = sel;
    if (el) for (const b of el.querySelectorAll("[data-grp]")) b.style.background = b.dataset.grp === sel ? "#34508c" : "#182342";
    if (!tgtEl) return;
    const g = GROUPS.find((x) => x[0] === sel);
    if (g) tgtEl.textContent = "Target: " + g[1];
    else { const id = +sel.slice(1), n = nationsOf().find((x) => x && x.id === id); tgtEl.textContent = "Target: " + (n ? n.name : sel); }
  };
  const refresh = () => {
    if (!listEl) return;
    const rows = nationsOf().filter((n) => n && n.alive !== false && (n.land || 0) > 0).sort((a, b) => (b.land || 0) - (a.land || 0)).slice(0, 400);
    listEl.innerHTML = "";
    for (const n of rows) {
      const opt = document.createElement("div"); opt.textContent = `#${n.id}  ${n.name}  ${Math.floor(n.gold || 0)} gold`;
      opt.style.cssText = "padding:3px 6px;cursor:pointer;border-radius:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      opt.onclick = () => select("#" + n.id);
      listEl.appendChild(opt);
    }
  };
  const build = () => {
    el = document.createElement("div");
    el.style.cssText = "position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(780px,94vw);max-height:88vh;overflow:auto;z-index:60;background:rgba(3,4,6,.97);border:1px solid rgba(46,217,140,.5);border-radius:14px;padding:10px 12px 12px;font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:#cfe3ff;display:none;box-shadow:0 18px 60px rgba(0,0,0,.65)";
    const hdr = document.createElement("div"); hdr.style.cssText = "display:flex;align-items:center;justify-content:space-between;margin:0 0 8px;font:800 13px Rubik,system-ui,sans-serif;letter-spacing:.16em;color:#2ed98c";
    const hx = document.createElement("button"); hx.textContent = "\u2715"; hx.title = "Close (Esc / F2)"; hx.style.cssText = "width:30px;height:30px;border:1px solid #2a3659;border-radius:8px;background:#121a30;color:#e5eeff;font-size:14px;cursor:pointer"; hx.onclick = () => toggle(false);
    hdr.append(Object.assign(document.createElement("span"), { textContent: "OWNER CONSOLE" }), hx); el.append(hdr);
    const mkBtn = (label, fn, danger) => { const b = document.createElement("button"); b.textContent = label; b.style.cssText = `padding:4px 8px;border:1px solid #3a4a75;border-radius:6px;background:#182342;color:${danger ? "#ff8c80" : "#e5eeff"};font:12px ui-monospace,monospace;cursor:pointer`; b.onclick = fn; return b; };
    const top = document.createElement("div"); top.style.cssText = "display:flex;gap:6px;margin-bottom:6px;align-items:center";
    const bTerm = mkBtn("Terminal", () => setTab("term")), bPlay = mkBtn("Players", () => setTab("players"));
    top.append(bTerm, bPlay);
    const termPane = document.createElement("div");
    termPane.innerHTML = `<div id=clog style="max-height:40vh;overflow:auto;white-space:pre-wrap"></div><input id=cin style="width:100%;box-sizing:border-box;margin-top:6px;padding:7px;border-radius:7px;border:1px solid #3a4a75;background:#0f1730;color:#fff;font:13px ui-monospace,monospace" placeholder="help · gold +N · troops +N · god · spawn city 3 · nuke atom (at the last tapped tile)">`;
    const playPane = document.createElement("div"); playPane.style.cssText = "display:none;gap:10px;max-height:55vh;overflow:auto";
    const left = document.createElement("div"); left.style.cssText = "width:260px;flex:0 0 auto;display:flex;flex-direction:column;gap:6px";
    const grp = document.createElement("div"); grp.style.cssText = "display:flex;flex-wrap:wrap;gap:4px";
    for (const [s, l] of GROUPS) { const b = mkBtn(l, () => select(s)); b.dataset.grp = s; grp.appendChild(b); }
    listEl = document.createElement("div"); listEl.style.cssText = "height:190px;overflow:auto;border:1px solid #2a3659;border-radius:6px;background:#0c1328;font-size:12px";
    left.append(grp, listEl, mkBtn("Refresh list", refresh));
    const right = document.createElement("div"); right.style.cssText = "flex:1;display:flex;flex-direction:column;gap:6px;min-width:240px";
    tgtEl = document.createElement("div"); tgtEl.style.cssText = "color:#f3b34f;font-weight:700";
    const amtRow = (title, def, cmd) => {
      const r = document.createElement("div"); r.style.cssText = "display:flex;gap:4px;align-items:center";
      const lbl = document.createElement("span"); lbl.textContent = title; lbl.style.width = "54px";
      const f = document.createElement("input"); f.value = def; f.style.cssText = "width:105px;padding:4px 6px;border:1px solid #3a4a75;border-radius:5px;background:#0f1730;color:#fff;font:12px ui-monospace,monospace";
      f.onkeydown = (e) => e.stopPropagation();
      r.append(lbl, f, mkBtn("Add", () => run(`${cmd} +${f.value.trim()} ${target}`)), mkBtn("Set", () => run(`${cmd} ${f.value.trim()} ${target}`)));
      return r;
    };
    const acts = document.createElement("div"); acts.style.cssText = "display:flex;flex-wrap:wrap;gap:4px";
    for (const [l, tpl] of [["God mode", "god {t}"], ["Free money", "inf_gold {t}"], ["No cooldowns", "no_cd {t}"], ["Claim land", "claim 20 {t}"], ["City", "spawn city {t}"], ["SAM", "spawn sam {t}"], ["Atom bomb", "nuke atom {t}"], ["Hydrogen bomb", "nuke hydrogen {t}"], ["Eliminate", "kill {t}"]])
      acts.appendChild(mkBtn(l, () => run(tpl.replace("{t}", target)), l === "Eliminate"));
    const mRow = document.createElement("div"); mRow.style.cssText = "display:flex;flex-wrap:wrap;gap:4px";
    for (const [l, c] of [["Peace = 0", "peace 0"], ["Toggle MIRV", "mirv"], ["Leaderboard", "vars"]]) mRow.appendChild(mkBtn(l, () => run(c)));
    const sRow = document.createElement("div"); sRow.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;align-items:center";
    const sf = document.createElement("input"); sf.value = "1000"; sf.style.cssText = "width:80px;padding:4px 6px;border:1px solid #3a4a75;border-radius:5px;background:#0f1730;color:#fff;font:12px ui-monospace,monospace";
    sf.onkeydown = (e) => e.stopPropagation();
    sRow.append(sf, mkBtn("Give everyone", () => run(`stars +${sf.value.trim()} *`)), mkBtn("Give others", () => run(`stars +${sf.value.trim()} @others`)), mkBtn("Set everyone", () => run(`stars ${sf.value.trim()} *`), true));
    const aRow = document.createElement("div"); aRow.style.cssText = "display:flex;flex-wrap:wrap;gap:4px";
    aRow.append(mkBtn("Unlock all *", () => run("unlock all *")), mkBtn("Lock all @others", () => run("lock all @others"), true), mkBtn("Undo accounts", () => run("undo accounts")), mkBtn("Confirm", () => run("yes"), true));
    statEl = document.createElement("div"); statEl.style.cssText = "font-size:12px;color:#9eb3dc;min-height:16px";
    right.append(tgtEl, amtRow("Gold", "10000000", "gold"), amtRow("Troops", "100000", "troops"), acts, mRow, sRow, aRow, statEl);
    playPane.append(left, right);
    el.append(top, termPane, playPane);
    el.addEventListener("keydown", (e) => { if (e.key === "Escape" || e.key === "F2") { e.stopPropagation(); e.preventDefault(); toggle(false); } });
    document.body.appendChild(el); log = termPane.querySelector("#clog"); inp = termPane.querySelector("#cin");
    const setTab = (t) => { tab = t; termPane.style.display = t === "term" ? "block" : "none"; playPane.style.display = t === "players" ? "flex" : "none"; bTerm.style.background = t === "term" ? "#34508c" : "#182342"; bPlay.style.background = t === "players" ? "#34508c" : "#182342"; if (t === "players") refresh(); };
    setTab("term"); select(target);
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape") toggle(false); if (e.key !== "Enter" || !inp.value.trim()) return; const cmd = inp.value.trim(); inp.value = ""; run(cmd); };
  };
  const line = (t) => { if (log) { const d = document.createElement("div"); d.textContent = t; log.appendChild(d); log.scrollTop = 1e9; } if (statEl) statEl.textContent = t; };
  const toggle = async (show) => { if (!(await load())) return; if (!el) build(); const on = show ?? el.style.display === "none"; el.style.display = on ? "block" : "none"; if (on && tab === "term") inp.focus(); else if (on) refresh(); };
  addEventListener("keydown", (e) => { if (e.key === "F2" && !(el && el.contains(e.target))) { e.preventDefault(); toggle(); return; }
    if (el && el.style.display !== "none" && e.key === "Escape") { toggle(false); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.key === "F2") { e.preventDefault(); toggle(); } else if (e.key === "Escape") escAt = performance.now(); else if (e.key === "Tab" && performance.now() - escAt < 1500) { e.preventDefault(); toggle(); } }, true);
  return { answer(e) { if (!el) build(); line(e.text || ""); if (e.flags) line("  " + Object.entries(e.flags).map(([k, v]) => `${k} ${v ? "on" : "off"}`).join(" · ")); }, get owner() { return !!tok; }, /** whether the account server signs an owner token for this session (asked once) */ async check() { return !!(await load()); }, reset() { tok = null; } };
}
