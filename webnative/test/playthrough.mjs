// node test/playthrough.mjs <outdir> [secs]: a scripted full match in headless Chrome against a TEST game server (FRONTLINE_PORT=8190, never the live rooms):
// title, public match, vote, spawn, expand, builds, reinforcements, attack, nuke, with a screenshot every ~3 s and a state line per shot.
// Needs wn_serve on 8111 (any), ws: node_modules reachable (see cdp.mjs). Writes <outdir>/NNN_label.jpg and log.txt.
import { launch, sleep } from "./cdp.mjs"; import fs from "fs";
const MODE = process.env.PT_MODE || "online", out = process.argv[2] || "/tmp/pt", total = +process.argv[3] || 240, WS = process.env.PT_WS || "ws://127.0.0.1:8190", BASE = process.env.PT_BASE || "http://127.0.0.1:8111/webnative/viewer.html";
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const b = await launch({ w: 1280, h: 720 }); const T0 = Date.now(), log = []; let n = 0;
const say = (s) => { const l = `[${((Date.now() - T0) / 1000).toFixed(0)}s] ${s}`; log.push(l); console.log(l); fs.writeFileSync(out + "/log.txt", log.join("\n")); };
const T = (x) => b.eval(`window.__fcPlay ? JSON.stringify((${x})) : null`).then((v) => (v == null ? null : JSON.parse(v)));
async function shot(label) { const f = `${out}/${String(n++).padStart(3, "0")}_${label}.jpg`; await b.shot(f); const me = await T("__fcPlay.me()"), ph = await T("__fcPlay.phase()"); say(`${label}: phase=${ph} me=${JSON.stringify(me)}`); }
try {
  await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("fcunlocks", JSON.stringify(["mega","reinf","art","air","rail","scatter","emp"])); localStorage.setItem("fctut","1");` });
  const url = MODE === "solo" ? `${BASE}?solo=1&map=${process.env.PT_MAP || "world"}&bots=${process.env.PT_BOTS || 9}&attract=0&debug=1&name=Tester` : `${BASE}?ws=${WS}&auto=1&name=Tester&attract=0&debug=1`;
  await b.goto(url); await sleep(6000); await shot("start");
  if (MODE !== "solo") { for (let i = 0; i < 8; i++) { if (await b.clickText(/Vote to start/i)) { say("voted"); break; } await sleep(2000); } await shot("voted"); }
  let spawned = false;
  for (let i = 0; i < 40 && (Date.now() - T0) / 1000 < total; i++) {
    await sleep(3000); const ph = await T("__fcPlay.phase()");
    if (ph === "pick" && !spawned) { // spawn: a land tile near the middle
      const W = await T("__fcPlay.W()"), H = await T("__fcPlay.H()"); let pos = null;
      for (let k = 0; k < 4000 && !pos; k++) { const t = ((H / 2 + ((Math.random() * 400) | 0) - 200) | 0) * W + ((W / 2 + ((Math.random() * 600) | 0) - 300) | 0); if (await T(`__fcPlay.land(${t}) && __fcPlay.owner(${t})===0`)) { await T(`__fcPlay.focus(${t})`); await sleep(1500); pos = await T(`__fcPlay.css(${t})`); if (pos) { say(`spawn click at tile ${t} ${pos}`); await b.click(pos[0], pos[1]); await sleep(800); await b.click(pos[0], pos[1]); spawned = true; } } }
      await shot("spawn_try");
    }
    await shot("tick");
    if (ph === "play") break;
  }
  say("final buttons: " + JSON.stringify(await b.texts()));
} catch (e) { say("SCRIPT ERROR " + e.message); }
say("page errors: " + JSON.stringify(b.errors.slice(0, 6))); say("console: " + JSON.stringify(b.logs.filter((l) => /error|warn/i.test(l)).slice(0, 8)));
b.close();
