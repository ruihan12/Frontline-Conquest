// Online viewer: joins a match server over WebSocket, learns the map and nations from S_HELLO, applies S_SNAPSHOT / S_DELTA to the territory
// texture, acks every tick (the host's flow control), and draws. ?ws=wss://host/ws  ?name=...  ?maps=../maps/upstream
import { decode } from "./variant.js";
import { S, C, tilesPacket, nationsPacket, structTimers, falloutPacket } from "./rep.js";
import { createOverlay } from "./overlay.js";
import { createUnits } from "./units.js";
import { connect, inflateRaw } from "./net.js";
import { mapIds, loadMap, hexRgb } from "./maps.js";
import { createTerritory, attachControls } from "./territory.js";

const qs = new URLSearchParams(location.search);
const WS = qs.get("ws") || `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
const NAME = qs.get("name") || "webviewer";
const MAPS = qs.get("maps") || "../maps/upstream";
const canvas = document.getElementById("c"), hud = document.getElementById("hud");

const T0 = performance.now(); const marks = {}; const mark = (k) => { if (!(k in marks)) marks[k] = Math.round(performance.now() - T0); };
let units = null, overlay = null, listsGot = {}, terr = null, W = 0, H = 0, mapName = "", nationsInfo = [], lobby = null, state = null, nations = [];
let ticks = 0, deltaTiles = 0, lastTick = 0, status = "connecting";
const dts = []; let last = performance.now(), lastHud = last, upMs = 0;
let ids = null;

// what a tap does: attack, or place a structure / launch a bomb (kind ids as the server's intents name them, net/intents.gd)
const TOOLS = [["attack", "Attack"], ["city", "City"], ["port", "Port"], ["factory", "Factory"], ["defense", "Post"], ["sam", "SAM"], ["silo", "Silo"],
  ["artillery", "Artillery"], ["airfield", "Airfield"], ["railgun", "Railgun"], ["bunker", "Bunker"], ["warship", "Warship"],
  ["atom", "Atom"], ["hydrogen", "H-bomb"], ["mirv", "MIRV"], ["mega", "Mega"], ["scatter", "Scatter"], ["emp", "EMP"]];
const NUKES = new Set(["atom", "hydrogen", "mirv", "mega", "scatter", "emp"]);
let tool = "attack";
const bar = document.getElementById("tools");
for (const [id, label] of TOOLS) { const b = document.createElement("button"); b.textContent = label; b.dataset.t = id; b.onclick = () => { tool = id; for (const x of bar.children) x.classList.toggle("on", x === b); }; if (id === "attack") b.classList.add("on"); bar.appendChild(b); }
let structsAt = new Map(), seq = 0, ratio = 0.25, land = null, landAt = 0, board = "";
function intent(d) { net.send(C.INTENT, Object.assign({ seq: ++seq }, d)); }
// tap: spawn during the pick phase, otherwise attack that tile with the chosen share of troops (the server validates both)
function onTap(x, y) {
  if (!terr || x < 0 || y < 0 || x >= W || y >= H) return;
  const tile = y * W + x;
  if (state && state.state === "pick") intent({ type: "spawn", tile });
  else if (state && state.state === "play") {
    if (tool === "attack") intent({ type: "attack", tile, ratio });
    else if (NUKES.has(tool)) intent({ type: "nuke", kind: tool, tile, amount: 1 });
    else intent({ type: "build", kind: tool, tile, amount: 1 });
  }
}
addEventListener("keydown", (e) => { const r = { 1: .1, 2: .25, 3: .5, 4: 1 }[e.key]; if (r) { ratio = r; } });
for (const b of document.querySelectorAll("#ratio button")) b.onclick = () => { ratio = +b.dataset.r; };
const net = connect(WS, async (type, pay) => {
  if (type === S.HELLO) {
    mark("hello"); const h = decode(pay);
    ids = ids || await mapIds(MAPS);
    const m = await loadMap(MAPS, ids[Math.min(h.map_i, ids.length - 1)]);
    mark("map loaded"); W = m.w; H = m.h; mapName = m.name;
    if (terr && (terr.w !== W || terr.h !== H)) { location.reload(); return; } // another map: start over
    if (!terr) { terr = createTerritory(canvas, W, H, m.codes); terr.w = W; terr.h = H; terr.fit(); attachControls(canvas, terr, onTap); addEventListener("resize", () => terr.fit()); }
    else terr.clearOwners(); // a new round on the same map
    nationsInfo = h.nations;
    const pal = [[0, 0, 0]]; for (const n of h.nations) pal.push(hexRgb(n[1])); terr.setPalette(pal);
    overlay = await createOverlay(document.getElementById("o"), terr, qs.get("assets") || "../assets/rw/map_sprites");
    units = await createUnits(qs.get("assets") || "../assets/rw/map_sprites");
    overlay.colors = pal.map((c) => c); overlay.units = units; mark("sprites + gl ready"); status = "joined";
  } else if (!terr) {
    return; // packets before the map is ready are rare (the server waits for the client); drop them rather than guess
  } else if (type === S.SNAPSHOT) {
    mark("snapshot"); terr.clearOwners(); const r = tilesPacket(await inflateRaw(pay)); terr.apply(r.tiles, r.owners);
  } else if (type === S.DELTA) {
    const r = tilesPacket(await inflateRaw(pay)); terr.apply(r.tiles, r.owners); deltaTiles += r.tiles.length;
  } else if (type === S.NATIONS) {
    nations = nationsPacket(await inflateRaw(pay));
  } else if (type === S.LISTS) {
    const L = decode(await inflateRaw(pay));
    if (L.structs) { overlay.structs = L.structs; structsAt = new Map(L.structs.map((st) => [st.tile, st])); }
    if (units) units.ingest(L);
  } else if (type === S.STIMERS) {
    for (const t of structTimers(await inflateRaw(pay))) { const st = structsAt.get(t.tile); if (st) { st.bt = t.bt; if (t.hp >= 0) st.hp = t.hp; st.shots = t.shots; } }
  } else if (type === S.STATE) {
    state = decode(pay);
  } else if (type === S.LOBBY) {
    lobby = decode(pay);
  } else if (type === S.TICK) {
    lastTick = new DataView(pay.buffer, pay.byteOffset, pay.byteLength).getUint32(0, true); ticks++; if (units) units.setTick(lastTick, performance.now()); net.ack(lastTick);
  } else if (type === S.REJECT) {
    status = "rejected: " + JSON.stringify(decode(pay));
  }
}, (s) => { status = s === "open" ? "open, joining" : s; if (s === "open") { mark("ws open"); net.join(NAME); } });
addEventListener("pagehide", () => net.leave());

function frame(now) {
  const dt = now - last; last = now; dts.push(dt); if (dts.length > 600) dts.shift();
  if (terr) { if (!("first frame" in marks)) mark("first frame"); upMs = terr.draw(); if (overlay) overlay.draw(W, now); }
  if (now - lastHud > 500) {
    lastHud = now;
    const s = [...dts].sort((a, b) => a - b), avg = dts.reduce((a, b) => a + b, 0) / dts.length;
    const mine = nations.find((n) => n.id === 1);
    if (terr && now - landAt > 2000) { // tiles per nation from the ownership array, every 2 s (about 4 ms on the biggest map)
      landAt = now; land = land || new Int32Array(nationsInfo.length + 2); land.fill(0); const o = terr.owner;
      for (let i = 0; i < o.length; i++) if (o[i]) land[o[i]]++;
      const top = []; for (let id = 1; id <= nationsInfo.length; id++) if (land[id]) top.push(id); top.sort((a, b) => land[b] - land[a]);
      if (overlay) { const sx = new Float64Array(nationsInfo.length + 2), sy = new Float64Array(nationsInfo.length + 2);
        for (let i = 0; i < o.length; i++) { const id = o[i]; if (id) { sx[id] += i % W; sy[id] += (i / W) | 0; } }
        overlay.names = top.filter((id) => land[id] > 40).map((id) => { const nn = nations.find((n) => n.id === id); return { name: nationsInfo[id - 1][0], x: sx[id] / land[id], y: sy[id] / land[id], tiles: land[id], troops: nn ? nn.troops : null }; }); }
      board = top.slice(0, 8).map((id, k) => `${k + 1}. ${id === 1 ? "YOU " : ""}${nationsInfo[id - 1][0]}  ${land[id]}`).join("\n");
    }
    hud.textContent = `${status}  ${mapName} ${W}x${H}  nations ${nationsInfo.length}\n` +
      `load ms: ${Object.entries(marks).map(([k, v]) => k + " " + v).join(" | ")}\n` +
      `fps ${(1000 / avg).toFixed(0)}  p50 ${s[s.length >> 1].toFixed(1)}  p95 ${s[(s.length * .95) | 0].toFixed(1)}  max ${s[s.length - 1].toFixed(1)} ms  upload ${upMs.toFixed(2)} ms\n` +
      `tick ${state ? state.tick : "-"} (${state ? state.state : "-"})  packets ticks ${ticks}  delta tiles ${deltaTiles}\n` +
      (lobby && lobby.on ? `waiting room: ${lobby.players}/${lobby.max} players, starts in ${Math.ceil(lobby.left)} s${lobby.waiting ? " (waiting for another player)" : ""}\n` : "") +
      (mine ? `you: nation 1  troops ${Math.round(mine.troops)}  gold ${Math.round(mine.gold)}  land ${land ? land[1] : 0}\n` : "") +
      `attack ${Math.round(ratio * 100)}% (keys 1-4 or the buttons)  ${state && state.state === "pick" ? "tap the map to pick your start" : "tool: " + tool + " (tap the map)"}\n` + board;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
