// DOM HUD: top bar (land, troops, gold, attack share), build and bomb palettes with prices, leaderboard, event feed, nation card, results.
import { BUILDS, BOMBS, PHRASES, buildCost, bombCost, fmt } from "./rules.js";

const CSS = `
#hudroot{position:fixed;inset:0;pointer-events:none;font:600 13px system-ui,sans-serif;color:#eef2ff}
#hudroot *{box-sizing:border-box}
.glass{background:rgba(19,27,48,.86);border:1px solid rgba(243,179,79,.45);border-radius:12px;backdrop-filter:blur(2px);pointer-events:auto}
#topbar{position:absolute;top:8px;left:50%;transform:translateX(-50%);display:flex;gap:14px;padding:8px 14px;align-items:center;white-space:nowrap}
#topbar .k{color:#9db0d8;font-size:11px;display:block}#topbar .v{font-size:16px;font-weight:800}
#phase{position:absolute;top:62px;left:50%;transform:translateX(-50%);padding:6px 14px;text-align:center;max-width:90vw}
#board{position:absolute;right:8px;top:8px;padding:8px 10px;min-width:150px}#board div{display:flex;justify-content:space-between;gap:10px;padding:1px 0}#board .me{color:#f3b34f}
#feed{position:absolute;right:8px;top:190px;display:flex;flex-direction:column;gap:4px;max-width:300px;align-items:flex-end}
#feed div{padding:5px 9px;border-radius:8px;background:rgba(19,27,48,.82);border-left:3px solid #7ea6ff;animation:fadein .2s}#feed .good{border-color:#2cef12}#feed .bad{border-color:#e81919}#feed .warn{border-color:#f07a19}
@keyframes fadein{from{opacity:0;transform:translateY(-4px)}to{opacity:1}}
#dock{position:absolute;left:0;right:0;bottom:0;padding:8px;display:flex;flex-direction:column;gap:6px;align-items:center}
#tabs{display:flex;gap:6px}#tabs button,#ratio button,.btn{font:700 13px system-ui;border:0;border-radius:8px;padding:8px 12px;background:#27324d;color:#fff;pointer-events:auto;cursor:pointer}
#tabs button.on,#ratio button.on,.btn.pri{background:#f3b34f;color:#1b1b1b}
#cards{display:flex;gap:6px;overflow-x:auto;max-width:100vw;padding:2px 4px;pointer-events:auto}
.card{flex:0 0 auto;min-width:96px;padding:6px 8px;border-radius:10px;background:#1b2542;border:2px solid transparent;text-align:center;cursor:pointer}
.card.on{border-color:#f3b34f}.card.off{opacity:.45}.card .n{font-size:12px}.card .p{color:#f3b34f;font-size:12px}.card canvas{display:block;margin:0 auto 2px;width:28px;height:28px}
#ratio{display:flex;gap:6px}
#atks{display:flex;gap:6px;flex-wrap:wrap;justify-content:center;max-width:95vw}#atks .a{pointer-events:auto;background:rgba(19,27,48,.88);border:1px solid #7a2c2c;border-radius:8px;padding:4px 6px;display:flex;gap:6px;align-items:center}#atks button{font:700 12px system-ui;border:0;border-radius:6px;padding:4px 8px;background:#a33;color:#fff;cursor:pointer}
#ncard{position:absolute;left:50%;bottom:150px;transform:translateX(-50%);padding:10px 12px;min-width:230px;display:none}
#ncard h3{margin:0 0 4px;font-size:15px}#ncard .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
#end{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(5,9,20,.7);pointer-events:auto}
#end .glass{padding:18px 22px;min-width:260px;text-align:center}#end h2{margin:0 0 8px}#end .r{display:flex;justify-content:space-between;gap:12px;text-align:left}
`;

export function createHud(hooks, glyphs) {
  const style = document.createElement("style"); style.textContent = CSS; document.head.appendChild(style);
  const root = document.createElement("div"); root.id = "hudroot"; document.body.appendChild(root);
  root.innerHTML = `
    <div id=topbar class=glass><span><span class=k>LAND</span><span class=v id=h-land>0</span></span><span><span class=k>TROOPS</span><span class=v id=h-troops>0</span></span>
      <span><span class=k>GOLD</span><span class=v id=h-gold>0</span></span><span><span class=k>ATTACK</span><span class=v id=h-ratio>25%</span></span><button class=btn id=mute style="padding:4px 8px">Sound</button><button class=btn id=chatb style="padding:4px 8px">Chat</button><button class=btn id=names style="padding:4px 8px">Names</button><button class=btn id=gear style="padding:4px 8px">Settings</button></div>
    <div id=phase class=glass style="display:none"><span id=phasetext></span><div id=phaseact style="margin-top:6px"></div></div>
    <div id=board class=glass></div><div id=feed></div>
    <div id=ncard class=glass></div><div id=confirm class=glass style="position:absolute;left:50%;bottom:170px;transform:translateX(-50%);padding:10px 12px;display:none;text-align:center"></div>
    <div id=dock><div id=atks></div><div id=ratio></div><div id=tabs></div><div id=cards></div></div>
    <div id=chat class=glass style="position:absolute;left:50%;top:70px;transform:translateX(-50%);padding:8px;display:none;grid-template-columns:repeat(2,1fr);gap:6px;max-width:92vw"></div><div id=settings class=glass style="position:absolute;left:50%;top:70px;transform:translateX(-50%);padding:12px 14px;display:none;min-width:240px"></div><div id=end><div class=glass></div></div>`;
  const $ = (id) => root.querySelector("#" + id);
  const ui = { tab: "attack", tool: "attack", ratio: 0.25, data: null };

  for (const r of [0.1, 0.25, 0.5, 1]) { const b = document.createElement("button"); b.textContent = Math.round(r * 100) + "%"; b.onclick = () => { ui.ratio = r; hooks.onRatio(r); refresh(); }; b.dataset.r = r; $("ratio").appendChild(b); }
  for (const [id, label] of [["attack", "Attack"], ["build", "Build"], ["bombs", "Bombs"]]) { const b = document.createElement("button"); b.textContent = label; b.dataset.t = id; b.onclick = () => { ui.tab = id; if (id === "attack") setTool("attack"); render(); }; $("tabs").appendChild(b); }

  function setTool(t) { ui.tool = t; hooks.onTool(t); refresh(); }
  function glyphCanvas(col) { const c = document.createElement("canvas"); c.width = c.height = 64; if (col >= 0 && glyphs) { const g = c.getContext("2d"); g.fillStyle = "#cfd8ff"; g.drawImage(glyphs, col * 64, 0, 64, 64, 0, 0, 64, 64); } return c; }

  function render() { // palettes
    for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.t === ui.tab);
    const cards = $("cards"); cards.innerHTML = ""; cards.style.display = "flex";
    const d = ui.data || { gold: 0, owned: {}, mirvs: 0, capitals: true };
    const list = ui.tab === "attack" ? [{ id: "boat", label: "Boat invasion", col: -1, cost: null, tool: true }, { id: "reinforce", label: "Reinforce", col: -1, cost: null, act: true }] : ui.tab === "build" ? BUILDS.map(([id, label, k, col]) => ({ id, label, col, cost: buildCost(id, d.owned[k] || 0, d.capitals) })) : ui.tab === "bombs" ? BOMBS.map(([id, label]) => ({ id, label, col: -1, cost: bombCost(id, d.mirvs) })) : [];
    for (const it of list) {
      const c = document.createElement("div"); c.className = "card" + (ui.tool === it.id ? " on" : "") + (it.cost != null && d.gold < it.cost ? " off" : ""); c.dataset.id = it.id;
      c.appendChild(glyphCanvas(it.col)); const n = document.createElement("div"); n.className = "n"; n.textContent = it.label; const p = document.createElement("div"); p.className = "p"; p.textContent = it.cost == null ? "" : fmt(it.cost);
      c.append(n, p); c.onclick = () => { if (it.act) hooks.intent({ type: it.id }); else setTool(ui.tool === it.id ? "attack" : it.id); }; cards.appendChild(c);
    }
  }
  function refresh() { for (const b of $("ratio").children) b.classList.toggle("on", +b.dataset.r === ui.ratio); $("h-ratio").textContent = Math.round(ui.ratio * 100) + "%"; for (const c of $("cards").children) c.classList.toggle("on", c.dataset.id === ui.tool); }

  const api = {
    ui,
    /** d: {land, goalPct, troops, gold, owned:{kind:count}, mirvs, capitals, board:[{id,name,land,me}], phase:{text}|null} (called a few times a second) */
    update(d) {
      const rerender = !ui.data || Math.floor(d.gold / 50000) !== Math.floor(ui.data.gold / 50000) || ui.data.mirvs !== d.mirvs || JSON.stringify(ui.data.owned) !== JSON.stringify(d.owned);
      ui.data = d;
      $("h-land").textContent = d.land.toLocaleString() + (d.landPct != null ? ` (${d.landPct.toFixed(1)}%)` : ""); $("h-troops").textContent = fmt(d.troops / 10); $("h-gold").textContent = fmt(d.gold);
      const ph = $("phase"); if (d.phase) { ph.style.display = "block"; $("phasetext").textContent = d.phase; } else ph.style.display = "none";
      $("board").innerHTML = d.board.map((r, i) => `<div class="${r.me ? "me" : ""}"><span>${i + 1}. ${esc(r.name)}</span><span>${fmt(r.land)}</span></div>`).join("");
      if (rerender) render(); else refresh();
    },
    /** a button under the phase text (vote to start); null hides it */
    action(label, fn) { const a = $("phaseact"); if (!label) { a.innerHTML = ""; a.dataset.label = ""; return; } if (a.dataset.label === label) return; a.dataset.label = label; a.innerHTML = ""; const b = document.createElement("button"); b.className = "btn pri"; b.textContent = label; b.onclick = fn; a.appendChild(b); },
    /** pending placement: {label, cost, ok} shows Confirm / Cancel; null hides it */
    confirm(info, onYes, onNo, onAmount) {
      const c = $("confirm"); if (!info) { c.style.display = "none"; return; }
      c.style.display = "block"; c.innerHTML = `<div style="margin-bottom:8px">${esc(info.label)} &middot; ${esc(info.cost)}${info.warn ? `<div style="color:#f07a19">${esc(info.warn)}</div>` : ""}</div>`;
      if (info.amounts) { const ar = document.createElement("div"); ar.style.cssText = "display:flex;gap:6px;justify-content:center;margin-bottom:8px"; for (const n of info.amounts) { const b = document.createElement("button"); b.className = "btn" + (n === info.amount ? " pri" : ""); b.textContent = "x" + n; b.onclick = () => onAmount(n); ar.appendChild(b); } c.appendChild(ar); }
      const row = document.createElement("div"); row.style.cssText = "display:flex;gap:8px;justify-content:center"; const y = document.createElement("button"); y.className = "btn pri"; y.textContent = "Confirm"; y.onclick = onYes; const n = document.createElement("button"); n.className = "btn"; n.textContent = "Cancel"; n.onclick = onNo; row.append(y, n); c.appendChild(row);
    },
    /** my running attacks: [{aid, name, troops}] with a Retreat button each */
    attacks(list) {
      const a = $("atks"), sig = JSON.stringify(list.map((x) => [x.aid, Math.round(x.troops / 100)])); if (a.dataset.sig === sig) return; a.dataset.sig = sig; a.innerHTML = "";
      for (const x of list) { const e = document.createElement("div"); e.className = "a"; e.innerHTML = `<span>${esc(x.name)} ${fmt(x.troops / 10)}</span>`; const b = document.createElement("button"); b.textContent = "Retreat"; b.onclick = () => hooks.intent({ type: "retreat", attack_id: x.aid }); e.appendChild(b); a.appendChild(e); }
    },
    /** first-match tips, one at a time with Next; remembered in localStorage */
    tips(list) {
      if (localStorage.getItem("fctips") === "1") return; let i = 0; const el = document.createElement("div"); el.className = "glass"; el.style.cssText = "position:absolute;left:50%;top:110px;transform:translateX(-50%);padding:10px 14px;max-width:min(380px,92vw);text-align:center;pointer-events:auto"; root.appendChild(el);
      const show = () => { el.innerHTML = `<div>${esc(list[i])}</div><div style="margin-top:8px;display:flex;gap:8px;justify-content:center"><button class="btn pri" id=tn>${i + 1 < list.length ? "Next" : "Got it"}</button><button class=btn id=ts>Skip tips</button></div>`;
        el.querySelector("#tn").onclick = () => { i++; if (i >= list.length) done(); else show(); }; el.querySelector("#ts").onclick = done; };
      const done = () => { localStorage.setItem("fctips", "1"); el.remove(); }; show();
    },
    toast(text, kind = "info") { const f = $("feed"), e = document.createElement("div"); e.className = kind; e.textContent = text; f.appendChild(e); while (f.children.length > 6) f.firstChild.remove(); setTimeout(() => e.remove(), 7000); },
    /** nation card: info {id,name,troops,gold,land,allied,reqFromThem} */
    card(info) {
      const c = $("ncard"); if (!info) { c.style.display = "none"; return; }
      c.style.display = "block";
      c.innerHTML = `<h3>${esc(info.name)}</h3><div>Land ${info.land.toLocaleString()} &middot; Troops ${fmt(info.troops / 10)} &middot; Gold ${fmt(info.gold)}</div><div class=row></div>`;
      const row = c.querySelector(".row"); const add = (label, fn, pri) => { const b = document.createElement("button"); b.className = "btn" + (pri ? " pri" : ""); b.textContent = label; b.onclick = () => { fn(); }; row.appendChild(b); };
      if (!info.allied) add("Attack", () => { hooks.attack(info); api.card(null); }, true);
      if (info.reqFromThem) { add("Accept alliance", () => { hooks.intent({ type: "ally_reply", target: info.id, accept: true }); api.card(null); }, true); add("Decline", () => { hooks.intent({ type: "ally_reply", target: info.id, accept: false }); api.card(null); }); }
      else if (!info.allied) add("Ask for alliance", () => { hooks.intent({ type: "ally_request", target: info.id }); api.card(null); });
      if (info.allied) { add("Donate troops", () => { hooks.intent({ type: "donate", target: info.id, troops: Math.max(1, Math.floor(info.myTroops * 0.25)) }); }); add("Donate gold", () => { hooks.intent({ type: "donate_gold", target: info.id }); }); add("Break alliance", () => { hooks.intent({ type: "ally_break", target: info.id }); api.card(null); }); }
      add("Close", () => api.card(null));
    },
    end(d) { // d: {title, rows:[{name,land,me}], replay }
      const e = $("end"); if (!d) { e.style.display = "none"; return; }
      e.style.display = "flex"; e.firstChild.innerHTML = `<h2>${esc(d.title)}</h2>${d.rows.map((r, i) => `<div class="r ${r.me ? "me" : ""}"><span>${i + 1}. ${esc(r.name)}</span><span>${r.land.toLocaleString()} tiles</span></div>`).join("")}${d.replay ? `<div style="margin-top:8px;color:#9db0d8">Replay code: <b>${esc(d.replay)}</b> &middot; <a style="color:#f3b34f" target=_blank href="?replay=${encodeURIComponent(d.replay)}">Watch</a></div>` : ""}<div class=row style="margin-top:12px;display:flex;gap:8px;justify-content:center"><button class="btn pri" id=again>Play again</button></div>`;
      e.querySelector("#again").onclick = () => location.reload();
    },
  };
  const mb = $("mute"); const paintMute = () => { mb.textContent = hooks.isMuted() ? "Muted" : "Sound"; }; mb.onclick = () => { hooks.setMuted(!hooks.isMuted()); paintMute(); }; paintMute();
  const ch = $("chat"); for (let i = 0; i < PHRASES.length; i++) { const b = document.createElement("button"); b.className = "btn"; b.textContent = PHRASES[i][0] + (PHRASES[i][2] ? " (ping)" : ""); b.onclick = () => { hooks.qchat(i); ch.style.display = "none"; }; ch.appendChild(b); }
  $("names").onclick = () => { const on = hooks.toggleNames(); $("names").style.opacity = on ? 1 : .5; };
  $("gear").onclick = () => { const p = $("settings"); if (p.style.display === "block") { p.style.display = "none"; return; }
    const res = localStorage.getItem("fcres") || "1.5", qoff = localStorage.getItem("fcqoff") === "1";
    p.style.display = "block"; p.innerHTML = `<div style="margin-bottom:8px"><b>Settings</b></div>
      <label>Sharpness <select id=sres>${[["0.75", "Low (fast)"], ["1", "Normal"], ["1.5", "High"], ["2", "Max"]].map(([v, l]) => `<option value=${v} ${v === res ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <div style="margin-top:8px"><label><input type=checkbox id=sq ${qoff ? "checked" : ""}> Hide quick chat messages</label></div>
      <div style="margin-top:8px"><label><input type=checkbox id=sd ${localStorage.getItem("fcdebug") === "1" ? "checked" : ""}> Show frame stats</label></div>
      <div style="margin-top:10px;display:flex;gap:8px"><button class="btn pri" id=sok>Apply</button><button class=btn id=sx>Close</button></div>`;
    p.querySelector("#sx").onclick = () => { p.style.display = "none"; };
    p.querySelector("#sok").onclick = () => { localStorage.setItem("fcres", p.querySelector("#sres").value); localStorage.setItem("fcqoff", p.querySelector("#sq").checked ? "1" : "0"); localStorage.setItem("fcdebug", p.querySelector("#sd").checked ? "1" : "0"); hooks.settings(); p.style.display = "none"; };
  };
  $("chatb").onclick = () => { ch.style.display = ch.style.display === "grid" ? "none" : "grid"; };
  render(); refresh();
  return api;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
