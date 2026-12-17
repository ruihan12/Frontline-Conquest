// Port of client/ui/party_panel.gd (PartyPanel): the PARTY panel left of the title (a PARTY pill that opens it on
// phones): members with the leader's crown and kick, invites to answer, the hint line, INVITE / RETRY CONNECTION / LEAVE,
// JOIN BY ADDRESS (a ws:// or wss:// server), and the INVITE TO PARTY list (your code, a friend's code, players online).
// HOST IN MY BROWSER (party_panel.gd): shown to a leader of 2+ on a computer with WebRTC; the match then runs in their page (host/room.js) and the friends connect over WebRTC (rtc.js).
import { T, css, h, label, caption, icon, glass, button, setText } from "./theme.js";

const WIDTH = 250, WIDTH_WIDE = 360, ONE_COLUMN_MAX = 4, SENT_S = 3, ROW_H = 34;
const small = (text, v, ic, hh, fs) => { const b = button(text, v, ic, hh); b.style.fontSize = fs + "px"; b.style.minHeight = hh + "px"; b.style.padding = "4px 10px"; return b; };
function xButton(px, arm, onClick) {
  const b = button("", "GhostButton", "", px, (e) => onClick(e)); Object.assign(b.style, { width: px + "px", height: px + "px", minHeight: px + "px", padding: "0", justifyContent: "center", flex: "0 0 auto" });
  const c = h("span", { style: `position:relative;width:${arm * 2}px;height:${arm * 2}px` });
  for (const r of [45, -45]) c.append(h("span", { style: `position:absolute;left:-1px;right:-1px;top:50%;height:2px;margin-top:-1px;background:${css(T.TEXT_2)};border-radius:1px;transform:rotate(${r}deg)` }));
  b.append(c); return b;
}
const input = (ph, max) => { const e = h("input", { placeholder: ph, maxlength: max, autocomplete: "off", spellcheck: false, style: `flex:1;min-width:0;height:36px;padding:0 10px;border-radius:10px;border:1px solid ${css(T.LINE_2 || T.LINE)};background:rgba(255,255,255,.05);color:${css(T.TEXT)};font:600 14px Rubik,system-ui;outline:none;pointer-events:auto;user-select:text;-webkit-user-select:text` }); e.addEventListener("pointerdown", (ev) => ev.stopPropagation()); e.addEventListener("keydown", (ev) => ev.stopPropagation()); return e; };

/** hub: party_hub model; hooks: notice(text), joinAddress(addr) */
export function createPartyPanel(ctx, parent, hub, hooks) {
  const root = h("div", { style: "position:absolute;inset:0;pointer-events:none" }); parent.append(root);
  const panel = glass(14, 12, 14); panel.style.width = WIDTH + "px"; root.append(panel); panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  const v = h("div", { style: "display:flex;flex-direction:column;gap:8px" }); panel.append(v);
  const head = h("div.row", { style: "gap:8px" }); const count = label("", 12, 600, T.TEXT_2); const ttl = label("PARTY", 14, 800, T.TEXT, 2); ttl.style.flex = "1";
  head.append(icon("users", 18, T.CYAN), ttl, count); v.append(head);
  const members = h("div.row", { style: "gap:12px;align-items:flex-start" }); const invites = h("div", { style: "display:flex;flex-direction:column;gap:6px" });
  const hint = label("", 11, 500, T.TEXT_2); hint.style.whiteSpace = "pre-line"; v.append(members, invites, hint);
  const btns = h("div.row", { style: "gap:8px" });
  const inviteBtn = small("INVITE", "GlassButton", "users", 36, 12); inviteBtn.style.flex = "1"; inviteBtn.addEventListener("click", (e) => { e.stopPropagation(); api.open_list(); });
  const retryBtn = small("RETRY CONNECTION", "GlassButton", "", 36, 12); retryBtn.style.flex = "1"; retryBtn.style.display = "none"; retryBtn.addEventListener("click", (e) => { e.stopPropagation(); ctx.sfx("click"); if (hub.retry_now()) api.refresh(); });
  const leaveBtn = small("LEAVE", "GhostButton", "exit", 36, 12); leaveBtn.addEventListener("click", (e) => { e.stopPropagation(); act("leave"); });
  btns.append(inviteBtn, retryBtn, leaveBtn); v.append(btns);
  const hostBtn = small("HOST IN MY BROWSER", "GlassButton", "globe", 36, 12); hostBtn.style.display = "none"; hostBtn.addEventListener("click", (e) => { e.stopPropagation(); ctx.sfx("click"); hooks.hostBrowser && hooks.hostBrowser(); }); v.append(hostBtn);
  // JOIN BY ADDRESS
  let addrOpen = false;
  const addrToggle = small("JOIN BY ADDRESS", "GhostButton", "globe", 30, 11); addrToggle.addEventListener("click", (e) => { e.stopPropagation(); addrOpen = !addrOpen; refreshAddr(); ctx.sfx(addrOpen ? "open" : "close"); });
  const addrBox = h("div", { style: "display:none;flex-direction:column;gap:6px" }); const arow = h("div.row", { style: "gap:6px" }); const addrEdit = input("wss://server/ws", 80);
  const addrJoin = small("JOIN", "PrimaryButton", "", 34, 12); addrJoin.style.minWidth = "76px"; const submitAddr = () => { const a = addrEdit.value.trim(); if (!a) return; ctx.sfx("click"); setText(addrJoin, "…"); hooks.joinAddress(a); };
  addrJoin.addEventListener("click", (e) => { e.stopPropagation(); submitAddr(); }); addrEdit.addEventListener("keydown", (e) => { if (e.key === "Enter") submitAddr(); });
  const addrStatus = label("A server's ws:// or wss:// address.", 11, 500, T.TEXT_2); arow.append(addrEdit, addrJoin); const hostHelp = small("HOW HOSTING WORKS", "GhostButton", "help", 30, 11); hostHelp.addEventListener("click", (e) => { e.stopPropagation(); ctx.sfx("click"); if (hooks.hostingHelp) hooks.hostingHelp(); }); /* (party_panel.gd hosting_help) */ addrBox.append(arow, addrStatus, hostHelp); v.append(addrToggle, addrBox);
  function refreshAddr() { addrToggle.classList.toggle("on", addrOpen); addrBox.style.display = addrOpen ? "flex" : "none"; }
  // the phone pill
  let isOpen = false, wide = false;
  const pill = small("PARTY", "GlassButton", "users", 40, 12); Object.assign(pill.style, { position: "absolute", width: "120px", pointerEvents: "auto", display: "none" }); pill.addEventListener("click", (e) => { e.stopPropagation(); isOpen = !isOpen; api.apply_layout(); }); root.append(pill);
  // INVITE TO PARTY list
  const list = glass(16, 14, 16); Object.assign(list.style, { display: "none", left: "50%", transform: "translateX(-50%)", width: "380px", zIndex: 5 }); root.append(list); list.addEventListener("pointerdown", (e) => e.stopPropagation());
  const lv = h("div", { style: "display:flex;flex-direction:column;gap:10px" }); list.append(lv);
  const lh = h("div.row", { style: "gap:10px" }); const lt = label("INVITE TO PARTY", 16, 800, T.TEXT, 2); lt.style.flex = "1"; lh.append(icon("users", 20, T.CYAN), lt, xButton(40, 6, () => api.close_list())); lv.append(lh);
  const listNote = label("Players on this server. Whoever accepts joins your party.", 11, 500, T.TEXT_3); listNote.style.whiteSpace = "normal"; lv.append(listNote);
  const codeBox = h("div", { style: "display:flex;flex-direction:column;gap:8px" }); lv.append(codeBox);
  const mine = h("div.row", { style: "gap:8px" }); const mineL = h("div", { style: "display:flex;flex-direction:column;flex:1" }); const codeLabel = label("", 20, 800, T.CYAN, 4); mineL.append(caption("YOUR CODE", 11, T.TEXT_2), codeLabel);
  const copy = small("COPY", "GlassButton", "", 36, 12); copy.style.minWidth = "84px"; copy.addEventListener("click", (e) => { e.stopPropagation(); try { navigator.clipboard.writeText(codeLabel.textContent); } catch {} setText(copy, "COPIED"); ctx.sfx("click"); setTimeout(() => setText(copy, "COPY"), 1500); });
  mine.append(mineL, copy); codeBox.append(mine, caption("HAVE A FRIEND'S CODE?", 11, T.TEXT_2));
  const enter = h("div.row", { style: "gap:8px" }); const codeEdit = input("ABC123", 6); const goBtn = small("JOIN", "PrimaryButton", "", 36, 12); goBtn.style.minWidth = "84px";
  const submitCode = () => { const c = codeEdit.value.trim(); if (c.length < 6) return; hub.join_code(c); codeEdit.value = ""; api.close_list(); ctx.sfx("click"); };
  goBtn.addEventListener("click", (e) => { e.stopPropagation(); submitCode(); }); codeEdit.addEventListener("keydown", (e) => { if (e.key === "Enter") submitCode(); }); enter.append(codeEdit, goBtn); codeBox.append(enter);
  const listCaption = caption("On this server", 11, T.TEXT_2), listEmpty = label("Nobody else is on this server yet.", 12, 500, T.TEXT_2);
  const listScroll = h("div", { style: "overflow-y:auto;overflow-x:hidden;padding-right:10px;pointer-events:auto" }); const listRows = h("div", { style: "display:flex;flex-direction:column;gap:6px" }); listScroll.append(listRows);
  lv.append(listCaption, listEmpty, listScroll);
  const sent = new Map(); let listSig = "";
  function act(action, uid = 0) { const r = hub.act(action, uid); ctx.sfx("click"); if (r) hooks.notice(r); }
  function refreshList() {
    const c = hub.code; codeBox.style.display = c ? "flex" : "none"; codeLabel.textContent = c;
    const now = performance.now(), players = hub.online_players(); let sig = "";
    for (const p of players) sig += `${p.uid}|${p.name}|${sent.has(p.uid) && now - sent.get(p.uid) < SENT_S * 1000};`;
    if (sig !== listSig) { listSig = sig; listRows.replaceChildren(...players.map((p) => {
      const row = h("div.row", { style: `gap:8px;min-height:${ROW_H}px` }); const nm = label(p.name, 13, 600, T.TEXT); Object.assign(nm.style, { flex: "1", minWidth: "150px", overflow: "hidden", textOverflow: "ellipsis" });
      const isSent = sent.has(p.uid) && now - sent.get(p.uid) < SENT_S * 1000; const b = small(isSent ? "SENT" : "INVITE", isSent ? "GhostButton" : "GlassButton", "", 34, 12); b.style.minWidth = "84px"; b.disabled = isSent;
      b.addEventListener("click", (e) => { e.stopPropagation(); sent.set(p.uid, performance.now()); act("invite", p.uid); refreshList(); setTimeout(() => list.style.display !== "none" && refreshList(), SENT_S * 1000 + 100); });
      row.append(nm, b); return row; })); }
    listEmpty.style.display = players.length ? "none" : ""; listCaption.style.display = players.length ? "" : "none"; listScroll.style.display = players.length ? "" : "none";
    const top = parseFloat(list.style.top) || 60, room = ctx.vp.y - top - 8 - (ctx.compact ? 165 : 190) - (c ? 124 : 0); listScroll.style.maxHeight = Math.max(ROW_H, room) + "px";
  }
  let lastSig = "";
  const api = {
    is_open: false,
    refresh() {
      const st = hub.state || {}, me = hub.me, mem = st.members || [], leader = !!st.leader, invs = st.invites || [];
      const canP2p = !!hub.can_host_p2p && hub.can_host_p2p() && !!hooks.hostBrowser; hostBtn.style.display = canP2p ? "" : "none"; const sig = JSON.stringify([mem, invs, leader, hub.online, hub.retry_wait() > 0, canP2p]); if (sig !== lastSig) {
        lastSig = sig; const cols = mem.length > ONE_COLUMN_MAX ? 2 : 1; wide = cols > 1; const per = Math.ceil(mem.length / cols); const colEls = [];
        members.replaceChildren(); for (let c = 0; c < cols; c++) { const col = h("div", { style: "display:flex;flex-direction:column;gap:4px;flex:1;min-width:0" }); members.append(col); colEls.push(col); }
        mem.forEach((m, i) => { const row = h("div.row", { style: "gap:6px;min-height:26px" }); const nm = label(m.name + (m.uid === me ? "  (you)" : ""), 13, 600, T.TEXT); Object.assign(nm.style, { flex: "1", overflow: "hidden", textOverflow: "ellipsis" });
          row.append(icon(m.leader ? "crown" : "users", 14, m.leader ? T.AMBER : T.TEXT_3), nm); if (leader && m.uid !== me) row.append(xButton(26, 4, () => act("kick", m.uid))); colEls[Math.floor(i / per)].append(row); });
        invites.replaceChildren(...invs.map((inv) => { const box = h("div", { style: "display:flex;flex-direction:column;gap:4px" }); const who = label(inv.name + " invited you", 12, 600, T.CYAN); const r = h("div.row", { style: "gap:6px" });
          const yes = small("JOIN", "PrimaryButton", "check", 32, 12); yes.style.flex = "1"; yes.addEventListener("click", (e) => { e.stopPropagation(); act("accept", inv.uid); });
          const no = small("NO", "GhostButton", "close", 32, 12); no.addEventListener("click", (e) => { e.stopPropagation(); act("decline", inv.uid); }); r.append(yes, no); box.append(who, r); return box; }));
        const n = mem.length, cap = st.max || 8; count.textContent = n >= 2 ? `${n} / ${cap}` : ""; leaveBtn.style.display = n >= 2 ? "" : "none";
        const online = hub.online; inviteBtn.disabled = n >= cap || !online; inviteBtn.style.display = online ? "" : "none"; retryBtn.style.display = online ? "none" : ""; retryBtn.disabled = !online && hub.retry_wait() > 0;
        hint.textContent = !online ? "Can't reach the server. Retrying…" : n < 2 ? "Play public matches with friends: in a team game you're on the same team." : leader ? "You pick the match. Your party comes with you." : "Your party leader picks the match.";
        setText(pill, n >= 2 ? `PARTY  ${n}` : invs.length ? "PARTY  •" : "PARTY"); if (invs.length) isOpen = true;
        api.apply_layout();
      }
      if (list.style.display !== "none") refreshList();
    },
    open_list() { if (ctx.compact) isOpen = false; api.apply_layout(); list.style.display = ""; refreshList(); list.animate([{ opacity: 0, transform: "translateX(-50%) scale(.94)" }, { opacity: 1, transform: "translateX(-50%) scale(1)" }], { duration: 250, easing: "cubic-bezier(.2,1.4,.4,1)" }); ctx.sfx("open"); },
    close_list() { if (list.style.display !== "none") { list.style.display = "none"; ctx.sfx("close"); } },
    apply_layout() {
      const compact = ctx.compact, x = 12 + ctx.insets.x, w = wide ? WIDTH_WIDE : WIDTH; panel.style.width = w + "px"; pill.style.display = compact ? "" : "none";
      if (compact) { const y = Math.max(ctx.reserved_top_left ? ctx.reserved_top_left.end.y : 0, 44) + 6 + ctx.insets.y; pill.style.left = x + "px"; pill.style.top = y + "px"; panel.style.display = isOpen ? "" : "none"; Object.assign(panel.style, { left: x + "px", top: y + 46 + "px", transform: "" }); }
      else { panel.style.display = ""; Object.assign(panel.style, { left: x + 4 + "px", top: "50%", transform: "translateY(-50%)" }); }
      list.style.top = (compact ? 8 + ctx.insets.y : Math.max(8, ctx.vp.y * 0.1)) + "px"; listNote.style.display = compact ? "none" : ""; list.style.width = (compact ? Math.min(360, ctx.vp.x - 24) : 380) + "px";
    },
    update() {},
    remove() { root.remove(); },
  };
  hub.changed = () => api.refresh();
  api.refresh();
  return api;
}
