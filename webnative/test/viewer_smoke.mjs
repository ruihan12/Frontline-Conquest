// node test/viewer_smoke.mjs <replay.fcr> [ms]: plays a replay file through the real viewer.js with stubbed DOM / WebGL / Canvas and real files (fetch -> disk).
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib";
const ROOT = path.resolve(new URL("../..", import.meta.url).pathname), REC = process.argv[2]; // the repo root has webnative/, maps/, assets/, sounds/
const errors = [], seen = new Set(); // every URL the client asks for (Image / element src, fetch), checked against the files at the end
const any = (name = "") => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : k === "length" ? 0 : k === Symbol.iterator ? function* () {} : k === "style" ? { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" } : k === "dataset" ? {} : any(name + "." + String(k)),
  apply: () => any(name + "()"), construct: () => any("new " + name), set: (t, k, v) => { if ((k === "src" || k === "href") && typeof v === "string") seen.add(v); return true; } });
const store = {};
const el = () => { const e = any("el"); return e; };
Object.assign(globalThis, {
  location: { search: process.env.TITLE ? "" : "?replay=/rec.fcr" + (process.env.RSPEED ? "&rspeed=" + process.env.RSPEED : ""), pathname: "/webnative/viewer.html", protocol: "http:", host: "h", href: "http://h/webnative/viewer.html", reload() { errors.push("reload called"); } },
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] },
  document: any("document"), addEventListener() {}, removeEventListener() {}, innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
  requestAnimationFrame(f) { setTimeout(() => { try { f(performance.now()); } catch (e) { errors.push("frame: " + e.stack.split("\n").slice(0, 4).join(" | ")); } }, 16); }, Node: class {}, HTMLElement: class {}, matchMedia: () => ({ matches: false, addEventListener() {} }), getComputedStyle: () => any("cs"), setInterval: globalThis.setInterval, WebSocket: any("WS"), Audio: any("Audio"), performance: globalThis.performance,
  Image: class { constructor() { this.complete = true; this.naturalWidth = 8; this.width = 8; this.height = 8; setTimeout(() => this.onload && this.onload(), 0); } set src(v) { this._s = v; seen.add(v); } },
  fetch: async (u) => { seen.add(String(u)); const url = new URL(u, "http://h/webnative/viewer.html"); const f = url.pathname === "/rec.fcr" ? REC : path.join(ROOT, decodeURIComponent(url.pathname));
    try { const b = fs.readFileSync(f); return { ok: true, status: 200, body: { pipeThrough: (ds) => ({ u8: b, f: ds.f }) }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), json: async () => JSON.parse(b.toString()) }; } catch { return { ok: false, status: 404, json: async () => ({}) }; } },
});
Object.defineProperty(globalThis, "navigator", { value: { maxTouchPoints: 0, userAgent: "node" }, configurable: true, writable: true });
globalThis.window = globalThis;
globalThis.WebSocket = class { constructor(u) { this.url = u; this.readyState = 0; } send() {} close() {} }; // TITLE=1: the title screen with a hub that never answers
globalThis.DecompressionStream = class { constructor(f) { this.f = f; } };
globalThis.Blob = class { constructor(p) { this.u8 = p[0]; } stream() { const u8 = this.u8; return { pipeThrough: (ds) => ({ u8, f: ds.f }) }; } };
globalThis.Response = class { constructor(x) { this.x = x; } async arrayBuffer() { const b = this.x.f === "deflate-raw" ? zlib.inflateRawSync(Buffer.from(this.x.u8)) : zlib.inflateSync(Buffer.from(this.x.u8)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } };
process.on("unhandledRejection", (e) => errors.push("unhandled: " + (e && e.stack || e).toString().split("\n").slice(0, 3).join(" | ")));
globalThis.__smokeErrors = errors; const ce = console.error; console.error = (...a) => { errors.push("console.error: " + a.map((x) => (x && x.stack) || String(x)).join(" ").split("\n").slice(0, 4).join(" | ")); };
await import(new URL("../src/viewer.js", import.meta.url).href).catch((e) => errors.push("import: " + e.stack.split("\n").slice(0, 3).join(" | ")));
// halfway: aim previews of every kind (main.gd _draw_overlay_inner) drawn by the next frames
setTimeout(() => { if (!globalThis.__fcTest || process.env.TITLE) return; let n = 0; const tile = 5000; for (const kind of ["atom", "hydrogen", "mirv", "emp", "airfield", "city", "factory", "warship", "sam", "port"]) { const r = globalThis.__fcTest.aim({ mode: "build", tile, ok: n % 2 === 0, kind }); if (r) n++; } globalThis.__aimN = n; }, (+process.argv[3] || 8000) / 2);
setTimeout(() => { const d = globalThis.__fcDebug ? globalThis.__fcDebug() : null; console.log("state:", JSON.stringify(d), "aim previews:", globalThis.__aimN || 0); if (!process.env.TITLE) { if (!d || !d.owned) errors.push("no territory drawn (snapshot or deltas not applied)"); if (!d || !d.ticks) errors.push("no ticks played"); } console.log("errors:", errors.length); process.exitCode = errors.length ? 1 : 0; for (const e of errors.slice(0, 12)) console.log(" ", e.slice(0, 400)); process.exit(errors.length ? 1 : 0); }, +process.argv[3] || 8000);
// URL audit: a relative URL the page would request (base /webnative/viewer.html) must be a file under the repo root (the VM serves the same tree)
if (process.env.URLS) setTimeout(() => {
  const miss = [];
  for (const u of seen) { if (/^(data:|blob:|https?:|\/rec\.fcr)/.test(u)) continue; const p = decodeURIComponent(new URL(u, "http://h/webnative/viewer.html").pathname); if (!fs.existsSync(path.join(ROOT, p))) miss.push(u); }
  console.log("urls requested: " + seen.size + ", missing: " + miss.length); for (const m of miss) console.log("  MISSING " + m);
}, (+process.argv[3] || 8000) - 100);
