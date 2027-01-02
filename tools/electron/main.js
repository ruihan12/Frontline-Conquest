// Frontline Conquest desktop app: the web-native client (webnative/) in Electron, with every file local (resources/app/wn = the
// site's /wn tree). Aim (owner 2027-01-01, the Godot exe crashed loading World 16K): a 64-bit Chromium with a large heap, the JS sim in a
// worker, no browser tab memory limit. Online play goes to the live site (wss /ws, /api/v1).
const { app, BrowserWindow, protocol, net, shell, Menu } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "wn");
const SITE = process.env.FRONTLINE_SITE || "https://frontline.henrymc.org";
const WS = SITE.replace(/^http/, "ws") + "/ws", API = SITE + "/api/v1";

app.commandLine.appendSwitch("js-flags", "--max-old-space-size=12288");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

function startUrl() {
  const q = new URLSearchParams({ ws: WS, api: API });
  const extra = process.argv.find((a) => a.startsWith("--query="));
  return "app://game/webnative/viewer.html?" + q + (extra ? "&" + extra.slice(8) : "");
}

app.whenReady().then(() => {
  protocol.handle("app", (req) => {
    const u = new URL(req.url); const f = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
    if (!f.startsWith(ROOT)) return new Response("forbidden", { status: 403 });
    return net.fetch(pathToFileURL(f).toString(), { headers: req.headers });
  });
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 800, minHeight: 500, backgroundColor: "#010308", title: "Frontline Conquest", autoHideMenuBar: true,
    // webSecurity off: the page (app://) calls the site's API across origins; the window only ever loads this app's own files
    webPreferences: { webSecurity: false, backgroundThrottling: false, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("app://")) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.webContents.on("before-input-event", (e, i) => { if (i.type === "keyDown" && i.key === "F11") { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); } });
  if (process.argv.includes("--log")) win.webContents.on("console-message", (_e, lvl, msg, line, src) => console.log(`[page ${lvl}] ${msg} (${String(src).split("/").pop()}:${line})`));
  win.loadURL(startUrl());
  if (process.argv.includes("--devtools")) win.webContents.openDevTools();
});
app.on("window-all-closed", () => app.quit());
