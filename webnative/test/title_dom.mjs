// node test/title_dom.mjs (JSDOM_DIR=<folder with jsdom@20>): real-DOM check of the title (party, Account, Arsenal, Locker, a card join).
// jsdom check of the web-native title: loads viewer.js with a real DOM, a scripted hub socket and a fake account API,
// clicks through the title, party panel, Account, Arsenal, Locker, help and settings, and reports thrown errors.
import { createRequire } from "node:module";
const { JSDOM } = createRequire((process.env.JSDOM_DIR || process.cwd()) + "/")("jsdom"); // jsdom is not vendored: npm i jsdom@20 in a scratch folder, JSDOM_DIR=<that folder>
import fs from "node:fs"; import path from "node:path";
const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const errors = []; const log = (...a) => console.log(...a);
const dom = new JSDOM(`<!doctype html><body><canvas id=c></canvas><canvas id=o></canvas><div id=hud></div></body>`, { url: "http://h/webnative/viewer.html", pretendToBeVisual: true });
const w = dom.window;
for (const k of ["document", "navigator", "location", "localStorage", "HTMLElement", "Node", "Element", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "HTMLCanvasElement", "Image", "KeyboardEvent", "MouseEvent", "PointerEvent", "Event", "sessionStorage"])
  try { globalThis[k] = w[k]; } catch {}
globalThis.window = globalThis; globalThis.innerWidth = 1600; globalThis.innerHeight = 900; globalThis.devicePixelRatio = 1;
globalThis.addEventListener = (...a) => w.addEventListener(...a); globalThis.removeEventListener = (...a) => w.removeEventListener(...a);
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
if (!globalThis.PointerEvent) globalThis.PointerEvent = w.MouseEvent;
w.Element.prototype.animate = function () { const a = { onfinish: null, cancel() {}, finished: Promise.resolve() }; setTimeout(() => a.onfinish && a.onfinish(), 5); return a; };
w.Element.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40, x: 0, y: 0 }; };
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "measureText" ? () => ({ width: 10 }) : k === "getImageData" ? () => ({ data: new Uint8ClampedArray(4) }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => ((t[k] = v), true) });
w.HTMLCanvasElement.prototype.getContext = function (kind) { return kind === "2d" ? ctx2d : null; };
w.HTMLCanvasElement.prototype.toDataURL = () => "data:,";
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() {} addEventListener() {} };
globalThis.AudioContext = class { constructor() { this.state = "running"; this.destination = {}; this.currentTime = 0; } resume() { return Promise.resolve(); } createGain() { return { gain: { value: 1, setValueAtTime() {} }, connect() {} }; } createBufferSource() { return { connect() {}, start() {}, buffer: null }; } decodeAudioData() { return Promise.resolve({}); } };
globalThis.navigator.clipboard = { writeText: async () => {} };
// window.onerror
w.addEventListener("error", (e) => errors.push("window error: " + e.message));
process.on("unhandledRejection", (e) => errors.push("unhandled: " + ((e && e.stack) || e).toString().split("\n").slice(0, 4).join(" | ")));
const ce = console.error; console.error = (...a) => { errors.push("console.error: " + a.map((x) => (x && x.stack) || String(x)).join(" ").split("\n").slice(0, 4).join(" | ")); };
// fetch: files from the repo, /api/v1 from a fake account server
const wallet = { stars: 60000, unlocked: ["mega"] }; let prog = { cosmetics: { owned: { stripes: 1 }, skin: "", flag: "" } }; const calls = [];
globalThis.fetch = async (u, opt = {}) => {
  const url = new URL(u, "http://h/webnative/viewer.html"); const p = url.pathname; const body = opt.body ? JSON.parse(opt.body) : null; calls.push((opt.method || "GET") + " " + p + (body && body.op ? " " + body.op : ""));
  const J = (o, st = 200) => ({ ok: st < 300, status: st, json: async () => o });
  if (p.startsWith("/api/v1")) {
    const r = p.slice(7);
    if (r === "/guest") return J({ token: "g1", username: "Guest_ABCDE" });
    if (r === "/login" || r === "/register") return J({ token: "t1", username: body.username });
    if (r === "/me") return J({ data: { username: "henry", elo: 512, matches: 7, mc_linked: false } });
    if (r === "/wallet" && !body) return J(wallet);
    if (r === "/wallet" && body.op === "buy") { const price = { scatter: 40000, mega: 20000, reinf: 40000, emp: 30000 }[body.id] || 1e9; if (wallet.stars >= price) { wallet.stars -= price; wallet.unlocked.push(body.id); } return J({ wallet }); }
    if (r === "/wallet" && body.op === "crates") { const c = body.count === 10 ? 27500 : 3000 * body.count; if (wallet.stars < c) return J({ result: { ok: false } }); wallet.stars -= c; return J({ wallet }); }
    if (r === "/progress" && (opt.method || "GET") === "GET") return J({ data: prog });
    if (r === "/progress") { prog = body.data; return J({ ok: true }); }
    if (r.startsWith("/history")) return J({ data: { matches: [{ map: "World", placement: 2, ranked: true, elo_before: 500, elo_after: 512, replay: "abc" }] } });
    if (r === "/mc/link-code") return J({ data: { code: "XY12", expires_in: 600 } });
    if (r === "/mc/status") return J({ data: { linked: false } });
    if (r === "/logout") return J({});
    return J({ error: "nope" }, 404);
  }
  try { const b = fs.readFileSync(path.join(REPO, decodeURIComponent(p))); return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), json: async () => JSON.parse(b.toString()), text: async () => b.toString() }; } catch { return { ok: false, status: 404, json: async () => ({}) }; }
};
// the hub socket: answers hello with a party state and pushes a lobby list
const { encode } = await import(REPO + "/webnative/src/variant.js");
const socks = [];
globalThis.WebSocket = class { constructor(u) { this.url = u; this.readyState = 0; this.sent = []; socks.push(this); setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 10); }
  send(b) { const u8 = new Uint8Array(b); this.sent.push(u8[0]); }
  push(type, d) { const p = encode(d), out = new Uint8Array(p.length + 1); out[0] = type; out.set(p, 1); this.onmessage && this.onmessage({ data: out.buffer }); }
  close() { this.readyState = 3; } };
await import(REPO + "/webnative/src/viewer.js").catch((e) => errors.push("import: " + e.stack.split("\n").slice(0, 4).join(" | ")));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(300);
const hub = socks[0]; log("sockets", socks.length, hub && hub.url);
const party = (members, invites = [], leader = true) => hub.push(13, { me: 5, state: { members, invites, leader, max: 8 }, players: [{ uid: 5, name: "Guest_ABCDE" }, { uid: 9, name: "Alice" }, { uid: 11, name: "Bob" }], code: "QWE123", name: "Guest_ABCDE" });
party([{ uid: 5, name: "Guest_ABCDE", leader: true }]);
hub.push(17, { lobbies: [{ mode: "ffa", map: "world", map_name: "World", players: 3, max: 8, starts_in: 42.0, live: false, ranked: false }, { mode: "team", map: "europe", map_name: "Europe", players: 1, max: 8, starts_in: 50.0, teams: "Duos", ranked: false }], kinds: ["ffa", "team", "world"], ranked_kinds: ["ffa", "world", "team"] });
await wait(600);
const D = w.document; const txt = () => D.body.textContent.replace(/\s+/g, " ");
const find = (re, sel = "button") => [...D.querySelectorAll(sel)].reverse().find((b) => re.test(b.textContent.trim()) && b.offsetParent !== undefined);
const click = (re, sel) => { const b = find(re, sel); if (!b) { errors.push("no button " + re); return false; } b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); return true; };
const has = (re) => { const ok = re.test(txt()); if (!ok) errors.push("missing text " + re); return ok; };
has(/PLAY SOLO/); has(/PUBLIC MATCHES/); has(/World/); has(/PARTY/); has(/Welcome, Commander Guest_ABCDE/);
// party: invite list, invite, an invite to me
click(/^INVITE$/); await wait(50); has(/INVITE TO PARTY/); has(/QWE123/); has(/Alice/);
const inv = [...D.querySelectorAll("button")].filter((b) => b.textContent.trim() === "INVITE"); log("invite rows", inv.length);
inv[inv.length - 1] && inv[inv.length - 1].dispatchEvent(new w.MouseEvent("click", { bubbles: true })); await wait(50); has(/SENT/);
party([{ uid: 5, name: "Guest_ABCDE", leader: true }, { uid: 9, name: "Alice", leader: false }], [{ uid: 11, name: "Bob" }]); await wait(400); has(/2 \/ 8/); has(/Bob invited you/); has(/You pick the match/);
// account
click(/^Account$/); await wait(300); has(/ACCOUNT/); has(/Create account/); click(/^Log in$/); await wait(50);
const ins = [...D.querySelectorAll("input")].filter((i) => i.placeholder === "Username" || i.placeholder === "Password"); log("form fields", ins.length);
if (ins.length >= 2) { ins[0].value = "henry"; ins[1].value = "password1"; [...D.querySelectorAll("button")].filter((b) => b.textContent.trim() === "Log in").pop().dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }
await wait(400); has(/Elo 512/); click(/^Match history$/); await wait(300); has(/World · #2/); has(/Watch the replay/); click(/^Back$/); await wait(50); click(/^Link Minecraft$/); await wait(300); has(/XY12/); has(/Expires in/);
click(/^Close$/); await wait(50);
// arsenal
click(/^ARSENAL/, "div[style*=\"cursor: pointer\"]"); await wait(400); has(/NUKES/); has(/OWNED/); has(/UNLOCK/);
click(/^UNLOCK/); await wait(50); has(/PRESS AGAIN TO SPEND/); click(/PRESS AGAIN TO SPEND/); await wait(300); has(/UNLOCKED!/); log("wallet after buy", JSON.stringify(wallet));
const rows = [...D.querySelectorAll("button")].filter((b) => /Railgun/.test(b.textContent)); rows[0] && rows[0].dispatchEvent(new w.MouseEvent("click", { bubbles: true })); await wait(50); has(/Earn it by playing/);
D.querySelector("[style*='rgba(3,4,13,.8)']") && D.querySelector("[style*='rgba(3,4,13,.8)']").dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true })); await wait(300);
// locker
click(/^CRATES$/, "div"); await wait(400); has(/LOCKER/); has(/COSMETIC CRATE/); has(/Stripes/); has(/WEARING/);
click(/^3,000$/); await wait(500); has(/Tap to close|COMMON|RARE|EPIC|LEGENDARY/); log("crate opened; prog owned", Object.keys(prog.cosmetics.owned).length, "stars", wallet.stars);
click(/^Flags$/); await wait(50);
// help and settings
// HOW HOSTING WORKS: the help overlay at its hosting section
click(/^JOIN BY ADDRESS$/); await wait(50); click(/^HOW HOSTING WORKS$/); await wait(120); has(/Host your own match/); has(/HOST ON THIS PC/); has(/forward UDP port 8070/);
// card join: leader of a party sends go
click(/JOIN/, "button"); await wait(100); log("hub sent types", hub.sent.join(","));
party([{ uid: 5, name: "Guest_ABCDE", leader: true }]); await wait(400);
const cardBtn = [...D.querySelectorAll("button")].find((b) => /World/.test(b.textContent) && /JOIN/.test(b.textContent)); log("card", cardBtn && cardBtn.textContent.replace(/\s+/g, " "));
cardBtn && cardBtn.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); await wait(1900); log("sockets after card join", socks.length, socks.map((s) => s.url + ":" + s.sent.join("/")).join(" "));
await wait(200);
log("api calls", calls.filter((c) => c.includes("/api")).join(" ; "));
log("errors:", errors.length); for (const e of errors.slice(0, 30)) log("  ", e.slice(0, 300));
process.exit(0);
