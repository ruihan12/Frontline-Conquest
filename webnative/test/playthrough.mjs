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
  let spawned = false, playT0 = 0; const done = new Set(); let lastExpand = 0, lastNuke = 0, nukes = 0, reinf = 0, atks = 0;
  const key = async (k) => { const code = /^\d$/.test(k) ? "Digit" + k : "Key" + k.toUpperCase(); await b.key(k, code); };
  const showTile = async (t) => { await T(`__fcPlay.focus(${t})`); await sleep(1200); return T(`__fcPlay.css(${t})`); };
  const neighbours = (t, W) => [t - 1, t + 1, t - W, t + W];
  async function borderTarget(want) { // a land tile next to mine whose owner is 0 (neutral) or another nation (enemy)
    const W = await T("__fcPlay.W()"), mine = await T("__fcPlay.mine()"); if (!mine.length) return null;
    for (let k = 0; k < 400; k++) { const m = mine[(Math.random() * mine.length) | 0]; for (const t of neighbours(m, W)) { const ow = await T(`[__fcPlay.land(${t}), __fcPlay.owner(${t})]`); if (ow[0] && (want === "neutral" ? ow[1] === 0 : ow[1] > 1)) return t; } } return null; }
  async function clickTileAt(t, opts) { const p = await showTile(t); if (!p) return false; await b.click(p[0], p[1], opts); return true; }
  async function ownSpot(kind) { const mine = await T("__fcPlay.mine()"); for (let k = 0; k < 300; k++) { const t = mine[(Math.random() * mine.length) | 0]; const pl = await T(`__fcPlay.place(${JSON.stringify(kind)}, ${t})`); if (pl && pl.ok) return t; } return null; }
  async function build(kind, hot) { const t = await ownSpot(kind); if (t == null) { say(`build ${kind}: no valid spot`); return false; } const before = (await T("__fcPlay.structs()")).length;
    await key(hot); await sleep(300); const ok = await clickTileAt(t); await sleep(1500); const after = (await T("__fcPlay.structs()")).length; say(`build ${kind} at ${t}: clicked=${ok} structs ${before}->${after}`); await shot("build_" + kind); return after > before; }
  const BUILDS = [["city", "1"], ["port", "2"], ["factory", "3"], ["defense", "4"], ["sam", "5"], ["silo", "6"]];
  for (let i = 0; (Date.now() - T0) / 1000 < total; i++) {
    await sleep(2500); const ph = await T("__fcPlay.phase()"); const me = await T("__fcPlay.me()");
    if (ph === "pick" && !spawned) { const W = await T("__fcPlay.W()"), H = await T("__fcPlay.H()");
      for (let k = 0; k < 4000 && !spawned; k++) { const t = ((H / 2 + ((Math.random() * 400) | 0) - 200) | 0) * W + ((W / 2 + ((Math.random() * 600) | 0) - 300) | 0); if (await T(`__fcPlay.land(${t}) && __fcPlay.owner(${t})===0`)) { const pos = await showTile(t); if (pos) { say(`spawn click at tile ${t}`); await b.click(pos[0], pos[1]); await sleep(800); await b.click(pos[0], pos[1]); spawned = true; } } }
      await shot("spawn"); continue; }
    if (ph === "over" || ph === "end") { say("match over"); await shot("over"); break; }
    if (ph !== "play") { await shot("wait"); continue; }
    if (!playT0) { playT0 = Date.now(); say("play began"); }
    const pt = (Date.now() - playT0) / 1000;
    if (me && !me.alive) { say("eliminated"); await shot("eliminated"); break; }
    if (pt - lastExpand > 10) { lastExpand = pt; const t = await borderTarget("neutral"); if (t != null) { atks++; await clickTileAt(t); say(`expand attack on ${t}`); } else { const e = await borderTarget("enemy"); if (e != null) { atks++; await clickTileAt(e); say(`attack enemy tile ${e}`); } } }
    for (const [kind, hot] of BUILDS) { if (done.has(kind)) continue; const av = await T(`__fcPlay.avail(${JSON.stringify(kind)})`), cost = await T(`__fcPlay.cost(${JSON.stringify(kind)})`); if (av && av.ok && me.gold >= cost && !done.has("busy")) { if (await build(kind, hot)) done.add(kind); else if (kind === "port") done.add(kind); break; } }
    if (me && !done.has("reinf")) { const av = await T(`__fcPlay.avail("reinforce")`), cost = await T(`__fcPlay.cost("reinforce")`); const bp = await T(`__fcPlay.btn("reinforce")`); if (i % 8 === 0) say(`reinforce: button=${!!bp} avail=${JSON.stringify(av)} cost=${cost}`); if (bp && av && av.ok && me.gold >= cost) { const g0 = me.gold, tr0 = me.troops; await b.click(bp.x, bp.y); await sleep(1500); const m2 = await T("__fcPlay.me()"); say(`REINFORCE clicked: troops ${Math.round(tr0)} -> ${Math.round(m2.troops)}, gold ${Math.round(g0)} -> ${Math.round(m2.gold)}`); await shot("reinforce"); done.add("reinf"); reinf++; } }
    if (pt - lastNuke > 25 && me) { const cost = await T(`__fcPlay.cost("atom")`), av = await T(`__fcPlay.avail("atom")`); if (av && av.ok && me.gold >= cost) { const e = await borderTarget("enemy"); if (e != null) { lastNuke = pt; await key("8"); await sleep(300); await clickTileAt(e); await sleep(500); await clickTileAt(e); nukes++; say(`nuke aimed at ${e}`); await sleep(2500); await shot("nuke_launched"); } } }
    await shot("p" + Math.round(pt));
  }
  say(`summary: attacks=${atks} nukes=${nukes} reinforce=${reinf} built=${[...done].join(",")} structs=${JSON.stringify(await T("__fcPlay.structs()"))}`);
  say("final buttons: " + JSON.stringify(await b.texts()));
} catch (e) { say("SCRIPT ERROR " + e.message); }
say("page errors: " + JSON.stringify(b.errors.slice(0, 6))); say("console: " + JSON.stringify(b.logs.filter((l) => /error|warn/i.test(l)).slice(0, 8)));
b.close();
