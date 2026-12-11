// Port of client/ui/account.gd (the title's ACCOUNT window): guest / profile (Elo, matches, Minecraft link, history, log
// out), register / log in / password recovery forms, the Minecraft link and recovery codes with their countdown and polling.
// Web-native has no local progress to carry into a new account (Stars and unlocks are server-held), so registering asks
// nothing more; the Godot window's "with / without progress" choice is left out.
import { T, css, h, label, glass, button } from "./theme.js";
import * as acct from "../account.js";

const POLL_MS = 3000, USER_RE = /^[A-Za-z0-9_]{3,16}$/;

/** onName(displayName) when the shown name changes */
export function createAccountWindow(ctx, parent, onName) {
  const root = h("div", { style: "position:absolute;inset:0;display:none;pointer-events:auto;z-index:60" }); parent.append(root);
  for (const ev of ["pointerdown", "wheel", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());
  const dim = h("div", { style: "position:absolute;inset:0;background:rgba(3,4,13,.78)" }); root.append(dim);
  const panel = glass(20, 16, 18, { tint: [0.045, 0.065, 0.13, 0.96] }); Object.assign(panel.style, { position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", display: "flex", flexDirection: "column", gap: "10px" }); root.append(panel);
  const header = h("div.row", { style: "gap:10px" }); const title = label("ACCOUNT", 20, 800, T.TEXT); title.style.flex = "1";
  const closeB = button("Close", "GhostButton", "", 34, () => api.close()); header.append(title, closeB); panel.append(header);
  const scroll = h("div", { style: "overflow-y:auto;overflow-x:hidden;flex:1;min-height:0" }); panel.append(scroll);
  const body = h("div", { style: "display:flex;flex-direction:column;gap:8px" }); const notice = label("", 14, 600, T.TEXT_2); notice.style.whiteSpace = "normal"; notice.style.marginTop = "12px";
  scroll.append(body, notice);
  let mode = "", profile = {}, code = "", deadline = 0, nextPoll = 0, polling = false, busy = false, gen = 0, countdown = null, fields = {}, formBtn = null, timer = 0;
  const lbl = (v) => { const l = label(v, 15, 600, T.TEXT); l.style.whiteSpace = "normal"; body.append(l); return l; };
  const btn = (v, fn, primary = false) => { const b = button(v, primary ? "PrimaryButton" : "GlassButton", "", 38, fn); body.append(b); return b; };
  const field = (name, limit, secret = false) => { lbl(name); const e = h("input", { placeholder: name, maxlength: limit, type: secret ? "password" : "text", autocomplete: secret ? "current-password" : "username", spellcheck: false, style: `height:34px;padding:0 10px;border-radius:10px;border:1px solid ${css(T.LINE)};background:rgba(255,255,255,.05);color:${css(T.TEXT)};font:600 15px Rubik,system-ui;outline:none;user-select:text;-webkit-user-select:text` }); e.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && formBtn && !formBtn.disabled) submit(); }); body.append(e); return e; };
  function render(m) {
    gen++; mode = m; if (!["link_code", "recover_code", "reset"].includes(m)) code = ""; notice.textContent = ""; countdown = null; fields = {}; formBtn = null; body.replaceChildren();
    const s = acct.session;
    if (m === "guest") { lbl(s.username || "Guest"); btn("Create account", () => render("register"), true); btn("Log in", () => render("login")); btn("Forgot password", () => render("recover")); }
    else if (m === "profile") {
      if (profile.username) lbl(profile.username);
      if (profile.elo == null) btn("Refresh account", home, true);
      else { lbl(`Elo ${profile.elo | 0}   ·   ${profile.matches | 0} matches`); if (profile.mc_linked) { lbl("Minecraft linked"); btn("Unlink Minecraft", unlink); } else btn("Link Minecraft", beginLink, true); }
      btn("Match history", history); btn("Log out", logout);
    } else if (["register", "login", "recover", "reset"].includes(m)) {
      if (m !== "reset") fields.user = field("Username", 16);
      if (m !== "recover") fields.pass = field(m === "reset" ? "New password" : "Password", 128, true);
      if (m === "register" || m === "reset") fields.repeat = field("Repeat password", 128, true);
      formBtn = btn({ register: "Continue", login: "Log in", recover: "Get recovery code", reset: "Set new password" }[m], submit, true); btn("Back", () => render("guest"));
      setTimeout(() => (fields.user || fields.pass).focus(), 0);
    } else if (m === "link_code" || m === "recover_code") {
      lbl(m === "link_code" ? "Enter this link code in Minecraft." : `Run recover ${code} in Minecraft.`); const c = lbl(code); c.style.cssText += `;font-size:22px;font-weight:800;letter-spacing:4px;color:${css(T.CYAN)}`;
      btn("Copy code", () => { try { navigator.clipboard.writeText(code); } catch {} }); countdown = lbl(""); btn("Back", home); updateCountdown();
    }
  }
  function startReq() { busy = true; closeB.disabled = true; notice.textContent = "Contacting account server…"; for (const c of body.children) { if (c.tagName === "BUTTON") c.disabled = true; else if (c.tagName === "INPUT") c.readOnly = true; } }
  function endReq() { busy = false; closeB.disabled = false; notice.textContent = ""; for (const c of body.children) { if (c.tagName === "BUTTON") c.disabled = false; else if (c.tagName === "INPUT") c.readOnly = false; } }
  const signed = () => !!acct.session.token && !acct.session.guest;
  async function home() {
    render(signed() ? "profile" : "guest"); startReq(); let err = "";
    try {
      if (signed()) { try { const r = await acct.me(); profile = r.data || r; } catch (e) { if (e.status === 401) { await acct.logout(); profile = {}; endReq(); await home(); notice.textContent = "Your session expired. Please log in again."; return; } err = e.message; } }
      else if (!acct.session.token) { try { await acct.guest(); } catch (e) { err = e.message; } }
    } finally { endReq(); }
    render(signed() ? "profile" : "guest"); const nm = signed() ? profile.username || acct.session.username : acct.session.username; if (nm) onName && onName(nm); if (err) notice.textContent = err;
  }
  function validation() {
    if (fields.user) { const u = fields.user.value; if (!USER_RE.test(u)) return "Use 3–16 letters, digits or underscores for the username."; }
    if (fields.pass && fields.pass.value.length < 8) return "Use 8–128 characters for the password.";
    if (fields.repeat && fields.repeat.value !== fields.pass.value) return "The passwords must match.";
    return "";
  }
  async function submit() {
    if (busy) return; notice.textContent = validation(); if (notice.textContent) return;
    const take = () => { const p = fields.pass.value; fields.pass.value = ""; if (fields.repeat) fields.repeat.value = ""; return p; };
    if (mode === "register" || mode === "login") { const u = fields.user.value, p = take(); startReq(); try { await (mode === "register" ? acct.register : acct.login)(u, p); endReq(); profile = { username: acct.session.username }; await home(); } catch (e) { endReq(); notice.textContent = e.message; } }
    else if (mode === "recover") { startReq(); try { const r = await acct.recoverStart(fields.user.value.trim()); endReq(); showCode(r.data || r, "recover_code"); } catch (e) { endReq(); notice.textContent = e.message; } }
    else if (mode === "reset") { const p = take(); startReq(); try { await acct.recoverComplete(code, p); endReq(); code = ""; render("login"); notice.textContent = "Password updated. Log in with your new password."; } catch (e) { endReq(); if (e.status === 410) render("recover"); notice.textContent = e.message; } }
  }
  async function history() {
    render("history"); btn("Back", () => render("profile")); startReq();
    try { const r = await acct.history(); endReq(); const ms = (r.data || r).matches || []; if (!ms.length) { notice.textContent = "No matches yet."; return; }
      for (const row of ms) { const l = lbl(`${row.map || "World"} · #${row.placement | 0}${row.team != null ? ` · Team ${row.team | 0}` : ""}`); if (row.ranked) lbl(`Elo ${row.elo_before | 0} -> ${row.elo_after | 0}`);
        if (row.replay) { const a = h("a", { href: `?replay=${encodeURIComponent(row.replay)}`, target: "_blank", style: `color:${css(T.AMBER)};font-size:13px;font-weight:600;pointer-events:auto` }); a.textContent = "Watch the replay"; body.append(a); } void l; }
    } catch (e) { endReq(); notice.textContent = e.message; }
  }
  async function logout() { startReq(); try { await acct.logout(); } catch {} endReq(); profile = {}; await home(); }
  async function unlink() { startReq(); try { await acct.unlink(); endReq(); profile.mc_linked = false; render("profile"); } catch (e) { endReq(); if (e.status === 404) { profile.mc_linked = false; render("profile"); } notice.textContent = e.message; } }
  async function beginLink() { startReq(); try { const r = await acct.linkCode(); endReq(); showCode(r.data || r, "link_code"); } catch (e) { endReq(); if (e.status === 409) { profile.mc_linked = true; render("profile"); } notice.textContent = e.message; } }
  function showCode(d, m) { code = String(d.code || ""); const now = performance.now(); deadline = now + (d.expires_in || 600) * 1000; nextPoll = now + POLL_MS; render(m); }
  function updateCountdown() { if (!countdown) return; const rem = Math.ceil((deadline - performance.now()) / 1000); countdown.textContent = rem > 0 ? `Expires in ${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, "0")}` : "Code expired."; }
  async function poll() {
    polling = true; const g0 = gen, linking = mode === "link_code"; let r = null, err = null;
    try { r = linking ? await acct.mcStatus() : await acct.recoverStatus(code); r = r.data || r; } catch (e) { err = e; }
    polling = false; if (g0 !== gen) return; nextPoll = performance.now() + (err && err.status === 429 ? 10000 : POLL_MS);
    if (err) { notice.textContent = err.message; if (linking && err.status === 401) await home(); return; }
    notice.textContent = "";
    if (linking && r.linked) { profile.mc_linked = true; render("profile"); }
    else if (!linking) { if (r.state === "confirmed") render("reset"); else if (r.state === "expired") { render("recover"); notice.textContent = "The code expired. Request a new code to try again."; } }
  }
  function tick() {
    if (!api.is_open) return; if (countdown) { updateCountdown(); const now = performance.now(); if (now >= deadline) { render(mode === "link_code" ? "profile" : "recover"); notice.textContent = "The code expired. Request a new code to try again."; } else if (!polling && now >= nextPoll) poll(); }
  }
  function layout() { const vp = ctx.vp; panel.style.width = Math.max(180, Math.min(420, vp.x - ctx.insets.x - ctx.insets.z - 24)) + "px"; panel.style.maxHeight = Math.max(110, Math.min(560, vp.y - ctx.insets.y - ctx.insets.w - 24)) + "px"; }
  const api = {
    is_open: false,
    open() { if (api.is_open) return; api.is_open = true; root.style.display = ""; layout(); ctx.sfx("open"); timer = setInterval(tick, 250); home(); },
    close() { if (busy || !api.is_open) return false; gen++; api.is_open = false; root.style.display = "none"; clearInterval(timer); body.replaceChildren(); ctx.sfx("close"); return true; },
    apply_layout: layout,
  };
  dim.addEventListener("pointerdown", () => api.close());
  return api;
}
