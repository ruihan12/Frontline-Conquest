import { unlock } from "./audio.js";
import * as acct from "./account.js";
import { fmt } from "./rules.js";
import { connect } from "./net.js";
import { decode } from "./variant.js";
import { C } from "./rep.js";
import { ITEMS, RARITIES, roll, crateCost, PACK_SIZE } from "./cosmetics.js";
// Title screen: name or account, Play, Arsenal and Ranking panels. The connection starts only after Play (or at once with ?auto=1).
const CSS = `#title{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 30%,#1c2a52,#0b1224);z-index:10;font-family:system-ui,sans-serif;color:#eef2ff;overflow:auto}
#title .box{width:min(440px,94vw);padding:24px;text-align:center;background:rgba(19,27,48,.9);border:1px solid rgba(243,179,79,.5);border-radius:16px;margin:12px}
#title h1{margin:0 0 4px;font-size:30px;letter-spacing:1px;color:#f3b34f}#title p{margin:0 0 14px;color:#9db0d8}
#title input{width:100%;padding:11px;border-radius:9px;border:1px solid #3a4a75;background:#0f1730;color:#fff;font:600 16px system-ui;text-align:center;box-sizing:border-box;margin-top:8px}
#title button{margin-top:10px;width:100%;padding:11px;border:0;border-radius:10px;background:#27324d;color:#fff;font:700 15px system-ui;cursor:pointer}
#title button.pri{background:#f3b34f;color:#1b1b1b;font-size:17px;font-weight:800}#title .row{display:flex;gap:8px}#title small{display:block;margin-top:10px;color:#7f90b8}
#title .err{color:#ff8a7a;min-height:1.2em;margin-top:6px}#title .it{display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid #26335a;text-align:left}
#title .it button{width:auto;margin:0;padding:6px 12px}#title .own{color:#2cef12}`;
export function showTitle(onPlay, wsUrl) {
  // the party hub: the same server, a connection that only lists the public matches (S_LOBBIES, once a second)
  let lobbies = [], hub = null, paint = () => {}, party = null, goKey = null;
  const dev = localStorage.getItem("fcdev") || (localStorage.setItem("fcdev", Math.random().toString(36).slice(2, 12)), localStorage.getItem("fcdev"));
  hub = connect(wsUrl, async (type, pay) => { if (type === 13) { try { const d = decode(pay); if (d.state) { party = d; paint(); } } catch {} } else if (type === 14) { try { const d = decode(pay); if (d.key && !d.p2p) { goKey = d; goParty(d); } } catch {} } else if (type === 17) { try { lobbies = decode(pay).lobbies || []; paint(); } catch {} } }, (st) => { if (st === "open") { hub.send(C.PARTY, { op: "hello", name: acct.session.username || localStorage.getItem("fcname") || "", dev }); hub.timer = setInterval(() => hub.send(C.PARTY, { op: "ping" }), 5000); } });
  const closeHub = () => { clearInterval(hub.timer); hub.close(); };
  const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
  const t = document.createElement("div"); t.id = "title"; document.body.appendChild(t);
  let msg = "";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const box = (html) => { t.innerHTML = `<div class=box>${html}</div>`; return t.firstChild; };
  const play = (name, mode = "", key = "", ranked = false, solo = false) => { unlock(); closeHub(); t.remove(); onPlay(name, mode, key, ranked, solo); };
  let goParty = (d) => { const s = acct.session; play(s.token && !s.guest ? s.username : localStorage.getItem("fcname") || s.username || "", d.mode || "", d.key); };

  function home() {
    const s = acct.session, signed = s.token && !s.guest;
    const b = box(`<h1>FRONTLINE CONQUEST</h1><p>Web-native test client</p>
      ${signed ? `<div>Signed in as <b>${esc(s.username)}</b></div>` : `<input id=nm maxlength=20 placeholder="Your name (blank: guest)" autocomplete=off value="${esc(localStorage.getItem("fcname") || "")}">`}
      <button class=pri id=go>Play</button><button id=solo>Play solo (vs bots)</button>${signed ? `<label style="display:block;margin-top:8px;color:#9db0d8"><input type=checkbox id=rk style="width:auto;margin:0 6px 0 0" ${localStorage.getItem("fcranked") === "1" ? "checked" : ""}>Ranked (Elo)</label>` : ""}<div id=lob></div><div id=party></div>
      <div class=row>${signed ? `<button id=ars>Arsenal</button><button id=lk>Locker</button><button id=pf>Profile</button>` : `<button id=lg>Log in</button><button id=rg>Register</button>`}<button id=lb>Ranking</button><button id=tut>Tutorial</button></div>
      ${signed ? `<button id=out>Log out</button>` : ""}<div class=err>${esc(msg)}</div><small>Tap the map to pick a start, then attack neutral land.</small>`);
    msg = "";
    const nm = b.querySelector("#nm");
    const lob = b.querySelector("#lob"), KIND = { ffa: "Public match", world: "World", team: "Team game" };
    paint = () => { if (!lob.isConnected) return; lob.innerHTML = lobbies.filter((l) => l.joinable !== false).slice(0, 4).map((l, i) => `<div class=it><span>${esc(KIND[l.mode] || l.mode || "Match")}: ${esc(l.map_name || l.map)} &middot; ${l.players}/${l.max}${l.live ? " &middot; live" : l.waiting ? " &middot; waiting" : " &middot; " + Math.ceil(l.starts_in) + " s"}</span><button data-i=${i}>Join</button></div>`).join("");
      for (const x of lob.querySelectorAll("[data-i]")) x.onclick = () => joinMode(lobbies.filter((l) => l.joinable !== false)[+x.dataset.i].mode); };
    const rkOn = () => !!(b.querySelector("#rk") && b.querySelector("#rk").checked); const joinMode = async (mode) => { if (signed) return play(s.username, mode, "", rkOn()); const n = nm.value.trim(); localStorage.setItem("fcname", n); if (!s.token || !s.guest) { try { await acct.guest(); } catch {} } play(n || acct.session.username, mode); };
    const pt = b.querySelector("#party");
    const paintParty = () => {
      if (!pt.isConnected || pt.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return; const wasOpen = pt.querySelector("details")?.open; const st = party && party.state, mem = (st && st.members) || [], me = party ? party.me : 0;
      const others = ((party && party.players) || []).filter((p) => p.uid !== me).slice(0, 8);
      pt.innerHTML = `<div style="margin-top:12px;text-align:left"><b>Party</b>${party ? ` &middot; code <b>${esc(party.code || "")}</b>` : " (connecting…)"}
        ${st && st.invites && st.invites.length ? st.invites.map((i) => `<div class=it><span>${esc(i.name)} invited you</span><span><button data-a=accept data-u=${i.uid}>Join</button> <button data-a=decline data-u=${i.uid}>No</button></span></div>`).join("") : ""}
        ${mem.length ? mem.map((m) => `<div class=it><span>${esc(m.name)}${m.leader ? " (leader)" : ""}</span>${st.leader && m.uid !== me ? `<button data-a=kick data-u=${m.uid}>Kick</button>` : ""}</div>`).join("") + `<div class=row>${st.leader ? `<button class=pri data-a=go>Start party match</button>` : ""}<button data-a=leave>Leave party</button></div>` : ""}
        <details style="margin-top:6px" ${wasOpen ? "open" : ""}><summary>Invite or join by code</summary>${others.map((p) => `<div class=it><span>${esc(p.name)}</span><button data-a=invite data-u=${p.uid}>Invite</button></div>`).join("") || "<div style='color:#7f90b8'>Nobody else online.</div>"}
        <div class=row><input id=pc placeholder="Share code" maxlength=6><button data-a=code style="width:90px">Join</button></div></details></div>`;
      for (const x of pt.querySelectorAll("[data-a]")) x.onclick = () => { const a = x.dataset.a, u = +x.dataset.u || 0;
        if (a === "code") hub.send(C.PARTY, { op: "join_code", code: pt.querySelector("#pc").value.trim().toUpperCase() }); else if (a === "go") hub.send(C.PARTY, { op: "go", ranked: false });
        else if (a === "leave") hub.send(C.PARTY, { op: "leave" }); else hub.send(C.PARTY, { op: a, uid: u }); };
    };
    const paintLobbies = paint; paint = () => { paintLobbies(); paintParty(); };
    paint();
    const go = async () => { if (signed) return play(s.username, "", "", rkOn()); const n = nm.value.trim(); localStorage.setItem("fcname", n); if (!s.token || !s.guest) { try { await acct.guest(); } catch {} } play(n || (acct.session.username)); };
    const rk = b.querySelector("#rk"); if (rk) rk.onchange = () => localStorage.setItem("fcranked", rk.checked ? "1" : "0"); b.querySelector("#go").onclick = go; b.querySelector("#solo").onclick = async () => { const n = nm ? nm.value.trim() : s.username; if (nm) localStorage.setItem("fcname", n); if (!signed && (!s.token || !s.guest)) { try { await acct.guest(); } catch {} } play(signed ? s.username : n || acct.session.username || "", "", "", false, true); }; if (nm) nm.onkeydown = (e) => { if (e.key === "Enter") go(); };
    const q = (id, fn) => { const e = b.querySelector(id); if (e) e.onclick = fn; };
    q("#lg", () => form(false)); q("#rg", () => form(true)); q("#lb", ranking); q("#tut", () => { localStorage.removeItem("fctut"); localStorage.removeItem("fctips"); go(); }); q("#ars", arsenal); q("#lk", locker); q("#pf", profile); q("#out", async () => { await acct.logout(); home(); });
  }
  function form(reg) {
    const b = box(`<h1>${reg ? "Register" : "Log in"}</h1><input id=u placeholder=Username maxlength=16 autocomplete=username><input id=p type=password placeholder=Password autocomplete=${reg ? "new-password" : "current-password"}><button class=pri id=ok>${reg ? "Create account" : "Log in"}</button>${reg ? "" : `<button id=fp>Forgot password</button>`}<button id=bk>Back</button><div class=err id=er>${esc(msg)}</div>`); msg = "";
    const fp = b.querySelector("#fp"); if (fp) fp.onclick = recover;
    const run = async () => { const er = b.querySelector("#er"); er.textContent = ""; try { await (reg ? acct.register : acct.login)(b.querySelector("#u").value.trim(), b.querySelector("#p").value); home(); } catch (e) { er.textContent = e.message; } };
    b.querySelector("#ok").onclick = run; b.querySelector("#p").onkeydown = (e) => { if (e.key === "Enter") run(); }; b.querySelector("#bk").onclick = home;
  }
  async function profile() {
    const b = box(`<h1>Profile</h1><div id=rt>Loading…</div><div id=mc></div><div id=h></div><div class=err id=er></div><button id=bk>Back</button>`); b.querySelector("#bk").onclick = home;
    const er = (m) => { b.querySelector("#er").textContent = m || ""; };
    acct.rating().then((r) => { b.querySelector("#rt").innerHTML = r && r.elo != null ? `${r.elo} Elo &middot; ${r.matches} matches &middot; ${r.wins} wins` : "No ranked matches yet"; }).catch((e) => { b.querySelector("#rt").textContent = e.message; });
    const mc = async () => { const el = b.querySelector("#mc"); try { const s = await acct.mcStatus();
      el.innerHTML = s.linked ? `<div class=it><span>Minecraft linked</span><button id=ul>Unlink</button></div>` : `<div class=it><span>Minecraft not linked</span><button id=lk2>Link</button></div>`;
      const ul = el.querySelector("#ul"), lk = el.querySelector("#lk2");
      if (ul) ul.onclick = async () => { try { await acct.unlink(); mc(); } catch (e) { er(e.message); } };
      if (lk) lk.onclick = async () => { try { const c = await acct.linkCode(); el.innerHTML = `<div class=it><span>Enter this link code in Minecraft:</span><b>${esc(c.code)}</b></div><small>Valid ${Math.round((c.expires_in || 600) / 60)} min. This page checks every few seconds.</small>`;
        const until = Date.now() + (c.expires_in || 600) * 1000; const poll = async () => { if (!el.isConnected || Date.now() > until) return; try { if ((await acct.mcStatus()).linked) return mc(); } catch {} setTimeout(poll, 4000); }; setTimeout(poll, 4000); } catch (e) { er(e.message); } };
    } catch (e) { el.textContent = ""; } };
    mc();
    try { const h = await acct.history(); b.querySelector("#h").innerHTML = `<div style="margin-top:10px;text-align:left"><b>Recent matches</b></div>` + ((h.matches || []).map((m) => `<div class=it><span>#${m.placement} &middot; ${esc(m.map)}${m.ranked ? ` &middot; ${m.elo_before}→${m.elo_after}` : ""}<small style="display:block;margin:0">${esc((m.ended_at || "").slice(0, 16).replace("T", " "))}</small></span>${m.replay ? `<a style="color:#f3b34f" target=_blank href="?replay=${encodeURIComponent(m.replay)}">Replay</a>` : ""}</div>`).join("") || "<small>No matches yet.</small>"); }
    catch (e) { er(e.message); }
  }
  function recover() {
    const b = box(`<h1>Forgot password</h1><p>Needs a linked Minecraft account.</p><input id=u placeholder=Username maxlength=16><button class=pri id=ok>Get recovery code</button><div class=err id=er></div><button id=bk>Back</button>`);
    const er = (m) => { b.querySelector("#er").textContent = m || ""; }; b.querySelector("#bk").onclick = () => form(false);
    b.querySelector("#ok").onclick = async () => { er(); try { const c = await acct.recoverStart(b.querySelector("#u").value.trim());
      b.innerHTML = `<h1>Forgot password</h1><p>Run this in Minecraft:</p><input readonly value="recover ${esc(c.code)}"><div id=st><small>Waiting for Minecraft…</small></div><div class=err id=er></div><button id=bk>Back</button>`; b.querySelector("#bk").onclick = () => form(false);
      const poll = async () => { if (!b.isConnected) return; let s = "pending"; try { s = (await acct.recoverStatus(c.code)).state; } catch {}
        if (s === "expired") { b.querySelector("#st").innerHTML = "<small>The code expired. Go back and try again.</small>"; return; }
        if (s !== "confirmed") return setTimeout(poll, 3000);
        b.querySelector("#st").innerHTML = `<input id=p type=password placeholder="New password (8+ characters)" autocomplete=new-password><button class=pri id=set>Set new password</button>`;
        b.querySelector("#set").onclick = async () => { try { await acct.recoverComplete(c.code, b.querySelector("#p").value); msg = "Password updated. Log in with your new password."; form(false); } catch (e) { b.querySelector("#er").textContent = e.message; } }; };
      setTimeout(poll, 3000); } catch (e) { er(e.message); } };
  }
  async function ranking() {
    const b = box(`<h1>Ranking</h1><div id=l>Loading…</div><button id=bk>Back</button>`); b.querySelector("#bk").onclick = home;
    try { const j = await acct.leaderboard(); b.querySelector("#l").innerHTML = (j.players || []).map((p, i) => `<div class=it><span>${i + 1}. ${esc(p.username)}</span><span>${p.elo} Elo &middot; ${p.matches} matches</span></div>`).join("") || "Nobody ranked yet."; } catch (e) { b.querySelector("#l").textContent = e.message; }
  }
  async function arsenal() {
    const b = box(`<h1>Arsenal</h1><div id=w>Loading…</div><div id=l></div><div class=err id=er></div><button id=bk>Back</button>`); b.querySelector("#bk").onclick = home;
    const draw = (w) => {
      const own = new Set(w.unlocked || []), stars = w.stars ?? 0; localStorage.setItem("fcunlocks", JSON.stringify([...own])); b.querySelector("#w").innerHTML = `Stars: <b>${fmt(stars)}</b>`;
      b.querySelector("#l").innerHTML = acct.ARSENAL.map(([id, name, price]) => `<div class=it><span>${esc(name)}</span>${own.has(id) ? `<span class=own>Owned</span>` : `<button data-id=${id} ${stars < price ? "disabled" : ""}>${fmt(price)} Stars</button>`}</div>`).join("");
      for (const x of b.querySelectorAll("[data-id]")) x.onclick = async () => { b.querySelector("#er").textContent = ""; try { const r = await acct.buy(x.dataset.id); draw(r.wallet || r); } catch (e) { b.querySelector("#er").textContent = e.message; } };
    };
    try { draw(await acct.wallet()); } catch (e) { b.querySelector("#w").textContent = e.message; }
  }
  async function locker() {
    const b = box(`<h1>Locker</h1><div id=w>Loading…</div><div class=row><button id=o1>Open crate</button><button id=o10>Open x10</button></div><div id=res></div><div id=l></div><div class=err id=er></div><button id=bk>Back</button>`); b.querySelector("#bk").onclick = home;
    const er = (m) => { b.querySelector("#er").textContent = m || ""; }, RC = Object.fromEntries(RARITIES.map((r) => [r[0], r[3]])), NM = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
    let prog = {}, stars = 0; const cos = () => (prog.cosmetics = Object.assign({ owned: {}, skin: "", flag: "", opened: 0, last: "" }, prog.cosmetics));
    const keepWorn = () => { const c = cos(); localStorage.setItem("fcflag", c.flag || ""); localStorage.setItem("fcskin", c.skin || ""); };
    const draw = () => {
      const c = cos(), own = ITEMS.filter((i) => c.owned[i.id]);
      b.querySelector("#w").innerHTML = `Stars: <b>${fmt(stars)}</b> &middot; ${own.length}/${ITEMS.length} owned &middot; crate ${fmt(crateCost(1))}, x${PACK_SIZE} ${fmt(crateCost(PACK_SIZE))}`;
      b.querySelector("#o1").disabled = stars < crateCost(1); b.querySelector("#o10").disabled = stars < crateCost(PACK_SIZE);
      b.querySelector("#l").innerHTML = (own.length ? own : []).map((i) => `<div class=it><span style="color:${RC[i.rarity]}">${esc(i.name)} <small style="display:inline;color:#7f90b8">${i.kind}</small></span><button data-id=${i.id}>${c[i.kind] === i.id ? "Worn" : "Wear"}</button></div>`).join("") || "<small>Nothing yet. Open a crate.</small>";
      for (const x of b.querySelectorAll("[data-id]")) x.onclick = async () => { const i = NM[x.dataset.id]; c[i.kind] = c[i.kind] === i.id ? "" : i.id; keepWorn(); draw(); try { await acct.saveProgress(prog); } catch (e) { er(e.message); } };
    };
    const open = async (n) => {
      er(); try {
        const c = cos(), r = await acct.crates(n); if (r.result && r.result.ok === false) return er("Not enough Stars");
        const got = []; for (let k = 0; k < n; k++) { const id = roll(c.owned); if (!id) break; c.owned[id] = 1; c.opened = (c.opened || 0) + 1; c.last = id; got.push(NM[id]); }
        const w = r.wallet || r; if (w.stars != null) stars = w.stars; else stars -= crateCost(n);
        b.querySelector("#res").innerHTML = got.map((i) => `<div style="color:${RC[i.rarity]}">New: ${esc(i.name)} (${i.rarity} ${i.kind})</div>`).join(""); draw(); await acct.saveProgress(prog);
      } catch (e) { er(e.message); }
    };
    b.querySelector("#o1").onclick = () => open(1); b.querySelector("#o10").onclick = () => open(PACK_SIZE);
    try { [prog, stars] = await Promise.all([acct.progress(), acct.wallet().then((w) => w.stars ?? 0)]); keepWorn(); draw(); } catch (e) { b.querySelector("#w").textContent = e.message; }
  }
  home();
}
