// A tiny Chrome DevTools client for playthrough tests: launches headless_shell (Playwright's copy), drives it over CDP.
// import { launch } from "./cdp.mjs"; const b = await launch({ w: 1280, h: 720 }); await b.goto(url); await b.shot("a.png"); b.close();
import { spawn } from "child_process"; import fs from "fs"; import http from "http"; import { createRequire } from "module";
const require = createRequire(process.env.WS_FROM || "/tmp/claude-1000/-home-opc/31b736bc-f96c-487d-8884-fb80b73b45b6/scratchpad/jsd/");
const WebSocket = require("ws");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (u) => new Promise((res, rej) => http.get(u, (r) => { let d = ""; r.on("data", (c) => (d += c)); r.on("end", () => res(d)); }).on("error", rej));
export async function launch(o = {}) { for (let i = 0; i < 4; i++) { const b = await launch1(o); if (await b.eval('!!document.createElement("canvas").getContext("webgl2")').catch(() => false)) return b; b.close(); await sleep(1500); } throw new Error("no WebGL2 after 4 launches"); }
async function launch1({ w = 1280, h = 720, port = 9333, bin, extra = [] } = {}) {
  bin = bin || fs.readdirSync(process.env.HOME + "/.cache/ms-playwright").filter((d) => /^chromium-\d+$/.test(d)).map((d) => `${process.env.HOME}/.cache/ms-playwright/${d}/chrome-linux/chrome`)[0]; // (the full build, headless=new: the headless shell has no WebGL; swiftshader-webgl + no GPU compositing is the combination that does not crash the GPU process on this ARM VM)
  const dir = fs.mkdtempSync("/tmp/cdp-prof-");
  const proc = spawn("nice", ["-n", process.env.CHROME_NICE || "19", bin, "--no-sandbox", ...(process.env.GLFLAGS ?? "--use-angle=swiftshader-webgl --enable-unsafe-swiftshader --disable-gpu-compositing --ignore-gpu-blocklist").split(" ").filter(Boolean), "--autoplay-policy=no-user-gesture-required",
    `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, `--window-size=${w},${h}`, ...extra, "about:blank"].concat(["--headless=new"]), { stdio: process.env.CHROME_LOG ? ["ignore", fs.openSync(process.env.CHROME_LOG, "w"), fs.openSync(process.env.CHROME_LOG, "a")] : "ignore", detached: true });
  let targets; for (let i = 0; i < 50; i++) { try { targets = JSON.parse(await get(`http://127.0.0.1:${port}/json`)); if (targets.length) break; } catch {} await sleep(200); }
  const page = targets.find((t) => t.type === "page"), ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => ws.on("open", r));
  let id = 0; const wait = new Map(), logs = [], errors = [];
  ws.on("message", (m) => { const j = JSON.parse(m); if (j.id && wait.has(j.id)) { wait.get(j.id)(j); wait.delete(j.id); } else if (j.method === "Runtime.consoleAPICalled") logs.push(j.params.type + ": " + j.params.args.map((a) => a.value ?? a.description ?? "").join(" ")); else if (j.method === "Runtime.exceptionThrown") errors.push((j.params.exceptionDetails.exception && j.params.exceptionDetails.exception.description) || j.params.exceptionDetails.text); });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; wait.set(i, (j) => (j.error ? rej(new Error(method + ": " + j.error.message)) : res(j.result))); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Page.enable"); await send("Runtime.enable"); if (+process.env.CPU_THROTTLE > 1) await send("Emulation.setCPUThrottlingRate", { rate: +process.env.CPU_THROTTLE }); // (CPU_THROTTLE=4: the page runs 4x slower, about a Celeron-class Chromebook core; the sim worker is not slowed) await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  if (process.env.PHONE_W) await send("Emulation.setDeviceMetricsOverride", { width: +process.env.PHONE_W, height: +process.env.PHONE_H || 700, deviceScaleFactor: 1, mobile: true }); // (PHONE_W=308 PHONE_H=667: a narrow phone viewport; a headless window cannot go under 500 px wide)
  const api = {
    logs, errors, send, w, h,
    async goto(url) { await send("Page.navigate", { url }); await sleep(500); },
    async eval(expr) { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text); return r.result.value; },
    async shot(file) { // (the map's WebGL canvas is not in a headless screenshot: put its pixels in as an image under it for the moment of the capture)
      if (!process.env.NOGLFIX) { try { const u = await api.eval(`window.__fcPlay ? Promise.race([window.__fcPlay.glFrame(), new Promise((r) => setTimeout(() => r(null), 1500))]) : null`); if (u) { await api.eval(`(()=>{const old=document.getElementById("__glfix");if(old)old.remove();const img=new Image();img.id="__glfix";img.src=${JSON.stringify(u)};const t=window.__fcPlay.glEl();const r=t.getBoundingClientRect();img.style.cssText="position:fixed;left:"+r.left+"px;top:"+r.top+"px;width:"+r.width+"px;height:"+r.height+"px;z-index:0;pointer-events:none";t.style.visibility="hidden";t.parentNode.insertBefore(img,t);return new Promise(res=>{img.onload=()=>res(1);setTimeout(res,500)})})()`); } } catch {} }
      try { return await api.shot0(file); } finally { if (!process.env.NOGLFIX) await api.eval(`(()=>{const i=document.getElementById("__glfix");if(i)i.remove();if(window.__fcPlay&&window.__fcPlay.glEl)window.__fcPlay.glEl().style.visibility=""})()`).catch(() => {}); } },
    async shot0(file) { for (let i = 0; i < 4; i++) { try { const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 70, fromSurface: i < 2 }); fs.writeFileSync(file, Buffer.from(r.data, "base64")); return file; } catch (e) { if (i === 3) { logs.push("shot failed: " + e.message); return null; } await sleep(1000); } } },
    async click(x, y, opts = {}) { const b = opts.right ? "right" : "left"; await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: b, clickCount: 1 }); await sleep(opts.hold || 40); await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: b, clickCount: 1 }); },
    async move(x, y) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); },
    async key(k, code) { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: code || k, text: k.length === 1 ? k : undefined }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: code || k }); },
    /** clicks the first visible element whose own text matches (a RegExp or string); returns false if none */
    async clickText(re, within = "") { const src = re instanceof RegExp ? re.source : re.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), fl = re instanceof RegExp ? re.flags : "i";
      const pos = await api.eval(`(()=>{const re=new RegExp(${JSON.stringify(src)},${JSON.stringify(fl)});const root=${within ? `document.querySelector(${JSON.stringify(within)})` : "document.body"};const els=[...root.querySelectorAll("*")].filter(e=>e.children.length===0&&re.test(e.textContent||"")&&e.getClientRects().length);for(const e of els){let n=e;while(n&&n!==document.body){const cs=getComputedStyle(n);if(n.tagName==="BUTTON"||cs.cursor==="pointer"||n.onclick){const r=n.getBoundingClientRect();if(r.width>0)return [r.left+r.width/2,r.top+r.height/2];}n=n.parentElement;}const r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];}return null;})()`);
      if (!pos) return false; await api.click(pos[0], pos[1]); return true; },
    async texts() { return api.eval(`[...document.querySelectorAll("button,[role=button]")].filter(e=>e.getClientRects().length).map(e=>(e.textContent||"").trim().slice(0,40)).filter(Boolean)`); },
    close() { try { ws.close(); } catch {} try { process.kill(-proc.pid, "SIGKILL"); } catch {} try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} },
  };
  return api;
}
export { sleep };
