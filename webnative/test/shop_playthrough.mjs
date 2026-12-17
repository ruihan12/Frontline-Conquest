// node test/shop_playthrough.mjs <outdir>: the title's Arsenal (shop) in headless Chrome with the wallet stubbed in the page (no account is touched):
// 60,000 Stars, buy Reinforcements (press twice), check the saved unlock list, close, start a solo match, check the build bar shows it and that it can be used.
import { launch, sleep } from "./cdp.mjs"; import fs from "fs";
const out = process.argv[2] || "/tmp/shop"; fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const b = await launch({ w: 1280, h: 720, port: 9344 }); let n = 0; const log = [];
const say = (s) => { console.log(s); log.push(s); fs.writeFileSync(out + "/log.txt", log.join("\n")); };
const shot = async (l) => { await b.shot(`${out}/${String(n++).padStart(2, "0")}_${l}.jpg`); };
const PRICE = { mega: 20000, scatter: 40000, reinf: 40000, art: 50000, air: 200000, rail: 500000, x2: 15000, emp: 30000, reload: 10000 };
try {
  await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{ const st={stars:60000,unlocked:[]}; const PRICE=${JSON.stringify(PRICE)}; window.__wallet=st; const of=window.fetch.bind(window);
    window.fetch=async(u,o)=>{ const url=String(u); if(url.includes("/wallet")){ const m=(o&&o.method)||"GET"; if(m==="POST"){ const body=JSON.parse(o.body); if(body.op==="buy"){ const p=PRICE[body.id]; if(st.unlocked.includes(body.id)||st.stars<p) return new Response(JSON.stringify({error:"cannot buy"}),{status:400}); st.stars-=p; st.unlocked.push(body.id); } }
      const w={stars:st.stars,unlocked:st.unlocked.slice()}; return new Response(JSON.stringify({wallet:w,...w}),{status:200,headers:{"content-type":"application/json"}}); } return of(u,o); }; })();` });
  await b.goto("http://127.0.0.1:8111/webnative/viewer.html?attract=0&ws=ws://127.0.0.1:8190"); await sleep(6000); await shot("title");
  say("ARSENAL click: " + (await b.clickText(/ARSENAL/i))); await sleep(2500); await shot("arsenal");
  say("buttons: " + JSON.stringify(await b.texts()));
  say("select Reinforcements: " + (await b.clickText(/Reinforcements/i))); await sleep(1500); await shot("reinf_selected");
  say("buttons: " + JSON.stringify(await b.texts()));
  const tex = await b.eval(`[...document.querySelectorAll("*")].filter(e=>e.children.length===0&&e.getClientRects().length&&/unlock|buy|stars|spend|press/i.test(e.textContent||"")).map(e=>e.textContent.trim().slice(0,50))`); say("texts: " + JSON.stringify(tex.slice(0, 14)));
  // the buy button: by its text
  for (let i = 0; i < 2; i++) { say(`buy press ${i + 1}: ` + (await b.clickText(/^(UNLOCK|PRESS AGAIN.*|SPEND.*)$/))); await sleep(1200); await shot("buy" + i); }
  await sleep(1500); say("wallet after: " + JSON.stringify(await b.eval("window.__wallet")) + " saved list: " + (await b.eval(`localStorage.getItem("fcunlocks")`)));
  await shot("after_buy"); say("texts: " + JSON.stringify((await b.eval(`[...document.querySelectorAll("*")].filter(e=>e.children.length===0&&e.getClientRects().length&&/unlocked|owned|equipped|stars/i.test(e.textContent||"")).map(e=>e.textContent.trim().slice(0,50))`)).slice(0, 10)));
  say("select Artillery (should show UNLOCK with the wallet at " + (await b.eval("window.__wallet.stars")) + " Stars)");
  await b.goto("http://127.0.0.1:8111/webnative/viewer.html?solo=1&map=world&bots=9&attract=0&name=Tester"); await sleep(14000);
  for (let k = 0; k < 20; k++) { if ((await b.eval("window.__fcPlay.phase()")) === "pick") break; await sleep(2000); }
  say("hasUnlock: " + JSON.stringify(await b.eval("window.__fcPlay.unlocked()")) + " reinforce button: " + JSON.stringify(await b.eval('window.__fcPlay.btn("reinforce")'))); await shot("solo_bar");
  say("page errors: " + JSON.stringify(b.errors.slice(0, 5)));
} catch (e) { say("SCRIPT ERROR " + e.message); }
b.close();
