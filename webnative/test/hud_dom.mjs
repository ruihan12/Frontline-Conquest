// node test/hud_dom.mjs <replay.fcr> [seconds] (JSDOM_DIR=<folder with jsdom@20>): plays a replay through viewer.js with a real DOM, opens the leaderboard, menu and settings.
// jsdom check of the web-native title: loads viewer.js with a real DOM, a scripted hub socket and a fake account API,
// clicks through the title, party panel, Account, Arsenal, Locker, help and settings, and reports thrown errors.
import { createRequire } from "node:module";
const { JSDOM } = createRequire((process.env.JSDOM_DIR || process.cwd()) + "/")("jsdom"); // jsdom is not vendored: npm i jsdom@20 in a scratch folder, JSDOM_DIR=<that folder>
import fs from "node:fs"; import path from "node:path";
const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const errors = []; const log = (...a) => console.log(...a);
const dom = new JSDOM(`<!doctype html><body><canvas id=c></canvas><canvas id=o></canvas><div id=hud></div></body>`, { url: "http://h/webnative/viewer.html?replay=/rec.fcr", pretendToBeVisual: true });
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
const any = (name = "") => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 1 : k === "then" ? undefined : k === "length" ? 0 : k === Symbol.iterator ? function* () {} : any(name + "." + String(k)), apply: (t, th, a) => (name.endsWith("getParameter") ? 4096 : name.endsWith("getShaderParameter") || name.endsWith("getProgramParameter") ? true : any(name + "()")), construct: () => any("new " + name), set: () => true });
w.HTMLCanvasElement.prototype.getContext = function (kind) { return kind === "2d" ? ctx2d : any("gl"); };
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
  try { const b = fs.readFileSync(p === "/rec.fcr" ? process.argv[2] : path.join(REPO, decodeURIComponent(p))); return { ok: true, status: 200, body: { pipeThrough: (ds) => ({ u8: b, f: ds.f }) }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), json: async () => JSON.parse(b.toString()), text: async () => b.toString() }; } catch { return { ok: false, status: 404, json: async () => ({}) }; }
};
import zlib from "node:zlib";
globalThis.DecompressionStream = class { constructor(f) { this.f = f; } };
globalThis.Blob = class { constructor(p) { this.u8 = p[0]; } stream() { const u8 = this.u8; return { pipeThrough: (ds) => ({ u8, f: ds.f }) }; } };
globalThis.Response = class { constructor(x) { this.x = x; } async arrayBuffer() { const b = this.x.f === "deflate-raw" ? zlib.inflateRawSync(Buffer.from(this.x.u8)) : zlib.inflateSync(Buffer.from(this.x.u8)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } };
globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
globalThis.Image = class { constructor() { this.complete = true; this.naturalWidth = 8; this.width = 8; this.height = 8; setTimeout(() => this.onload && this.onload(), 0); } set src(v) { this._s = v; } get src() { return this._s; } decode() { return Promise.resolve(); } };
globalThis.createImageBitmap = async () => ({ width: 8, height: 8, close() {} });
await import(REPO + "/webnative/src/viewer.js").catch((e) => errors.push("import: " + e.stack.split("\n").slice(0, 4).join(" | ")));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const D = w.document; const txt = () => D.body.textContent.replace(/\s+/g, " ");
await wait(4000);
const btn = [...D.querySelectorAll("button")].find((b) => b.dataset && b.dataset.s === "8"); if (btn) btn.click();
const key = (code, k) => w.dispatchEvent(new w.KeyboardEvent("keydown", { code, key: k || code, bubbles: true }));
const clickT = (re) => { const b = [...D.querySelectorAll("button")].reverse().find((x) => re.test(x.textContent.trim())); if (!b) { errors.push("no button " + re); return; } b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); };
for (let i = 0; i < (+process.argv[3] || 60); i++) {
  await wait(1000);
  if (i === 15) { key("Tab", "Tab"); await wait(1200); const rows = [...D.querySelectorAll(".row")].filter((r) => r.querySelector(".tab") && r.querySelector(".ell") && r.style.display !== "none").slice(0, 4).map((r) => r.textContent); log("LB rows:", JSON.stringify(rows)); }
  if (i === 18) { key("Escape", "Escape"); await wait(300); log("menu:", /GAME MENU/.test(txt()), /SURRENDER|LEAVE MATCH/.test(txt())); clickT(/^Settings$/); await wait(200); log("settings:", /SETTINGS/.test(txt()), /Tutorial/.test(txt())); clickT(/^DONE$/); await wait(100); key("Escape", "Escape"); }
  if (i === 20) { key("KeyH", "h"); await wait(200); }
}
const d = globalThis.__fcDebug ? globalThis.__fcDebug() : null; log("state", JSON.stringify(d));
log("text sample:", txt().slice(0, 600));
const lb = [...D.querySelectorAll("div")].filter((e) => /^LEADERBOARD/.test(e.textContent.trim())).pop();
if (lb) { const host = lb.parentElement.parentElement; log("LB html:", host.outerHTML.replace(/style="[^"]*"/g, "").replace(/\s+/g, " ").slice(0, 2500)); }
log("errors:", errors.length); for (const e of errors.slice(0, 30)) log("  ", e.slice(0, 400));
process.exit(0);
