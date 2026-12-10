// Online viewer: joins a match server over WebSocket, learns the map and nations from S_HELLO, applies S_SNAPSHOT / S_DELTA to the territory
// texture, acks every tick (the host's flow control), and draws. ?ws=wss://host/ws  ?name=...  ?maps=../maps/upstream
import { decode } from "./variant.js";
import { S, C, tilesPacket, nationsPacket } from "./rep.js";
import { connect, inflateRaw } from "./net.js";
import { mapIds, loadMap, hexRgb } from "./maps.js";
import { createTerritory, attachControls } from "./territory.js";

const qs = new URLSearchParams(location.search);
const WS = qs.get("ws") || `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
const NAME = qs.get("name") || "webviewer";
const MAPS = qs.get("maps") || "../maps/upstream";
const canvas = document.getElementById("c"), hud = document.getElementById("hud");

let terr = null, W = 0, H = 0, mapName = "", nationsInfo = [], lobby = null, state = null, nations = [];
let ticks = 0, deltaTiles = 0, lastTick = 0, status = "connecting";
const dts = []; let last = performance.now(), lastHud = last, upMs = 0;
let ids = null;

let seq = 0, ratio = 0.25, land = null, landAt = 0, board = "";
function intent(d) { net.send(C.INTENT, Object.assign({ seq: ++seq }, d)); }
// tap: spawn during the pick phase, otherwise attack that tile with the chosen share of troops (the server validates both)
function onTap(x, y) {
  if (!terr || x < 0 || y < 0 || x >= W || y >= H) return;
  const tile = y * W + x;
  if (state && state.state === "pick") intent({ type: "spawn", tile });
  else if (state && state.state === "play") intent({ type: "attack", tile, ratio });
}
addEventListener("keydown", (e) => { const r = { 1: .1, 2: .25, 3: .5, 4: 1 }[e.key]; if (r) { ratio = r; } });
for (const b of document.querySelectorAll("#ratio button")) b.onclick = () => { ratio = +b.dataset.r; };
const net = connect(WS, async (type, pay) => {
  if (type === S.HELLO) {
    const h = decode(pay);
    ids = ids || await mapIds(MAPS);
    const m = await loadMap(MAPS, ids[Math.min(h.map_i, ids.length - 1)]);
    W = m.w; H = m.h; mapName = m.name;
    if (terr && (terr.w !== W || terr.h !== H)) { location.reload(); return; } // another map: start over
    if (!terr) { terr = createTerritory(canvas, W, H, m.codes); terr.w = W; terr.h = H; terr.fit(); attachControls(canvas, terr, onTap); addEventListener("resize", () => terr.fit()); }
    else terr.clearOwners(); // a new round on the same map
    nationsInfo = h.nations;
    const pal = [[0, 0, 0]]; for (const n of h.nations) pal.push(hexRgb(n[1])); terr.setPalette(pal);
    status = "joined";
  } else if (!terr) {
    return; // packets before the map is ready are rare (the server waits for the client); drop them rather than guess
  } else if (type === S.SNAPSHOT) {
    terr.clearOwners(); const r = tilesPacket(await inflateRaw(pay)); terr.apply(r.tiles, r.owners);
  } else if (type === S.DELTA) {
    const r = tilesPacket(await inflateRaw(pay)); terr.apply(r.tiles, r.owners); deltaTiles += r.tiles.length;
  } else if (type === S.NATIONS) {
    nations = nationsPacket(await inflateRaw(pay));
  } else if (type === S.STATE) {
    state = decode(pay);
  } else if (type === S.LOBBY) {
    lobby = decode(pay);
  } else if (type === S.TICK) {
    lastTick = new DataView(pay.buffer, pay.byteOffset, pay.byteLength).getUint32(0, true); ticks++; net.ack(lastTick);
  } else if (type === S.REJECT) {
    status = "rejected: " + JSON.stringify(decode(pay));
  }
}, (s) => { status = s === "open" ? "open, joining" : s; if (s === "open") net.join(NAME); });
addEventListener("pagehide", () => net.leave());

function frame(now) {
  const dt = now - last; last = now; dts.push(dt); if (dts.length > 600) dts.shift();
  if (terr) upMs = terr.draw();
  if (now - lastHud > 500) {
    lastHud = now;
    const s = [...dts].sort((a, b) => a - b), avg = dts.reduce((a, b) => a + b, 0) / dts.length;
    const mine = nations.find((n) => n.id === 1);
    if (terr && now - landAt > 2000) { // tiles per nation from the ownership array, every 2 s (about 4 ms on the biggest map)
      landAt = now; land = land || new Int32Array(nationsInfo.length + 2); land.fill(0); const o = terr.owner;
      for (let i = 0; i < o.length; i++) if (o[i]) land[o[i]]++;
      const top = []; for (let id = 1; id <= nationsInfo.length; id++) if (land[id]) top.push(id); top.sort((a, b) => land[b] - land[a]);
      board = top.slice(0, 8).map((id, k) => `${k + 1}. ${id === 1 ? "YOU " : ""}${nationsInfo[id - 1][0]}  ${land[id]}`).join("\n");
    }
    hud.textContent = `${status}  ${mapName} ${W}x${H}  nations ${nationsInfo.length}\n` +
      `fps ${(1000 / avg).toFixed(0)}  p50 ${s[s.length >> 1].toFixed(1)}  p95 ${s[(s.length * .95) | 0].toFixed(1)}  max ${s[s.length - 1].toFixed(1)} ms  upload ${upMs.toFixed(2)} ms\n` +
      `tick ${state ? state.tick : "-"} (${state ? state.state : "-"})  packets ticks ${ticks}  delta tiles ${deltaTiles}\n` +
      (lobby && lobby.on ? `waiting room: ${lobby.players}/${lobby.max} players, starts in ${Math.ceil(lobby.left)} s${lobby.waiting ? " (waiting for another player)" : ""}\n` : "") +
      (mine ? `you: nation 1  troops ${Math.round(mine.troops)}  gold ${Math.round(mine.gold)}  land ${land ? land[1] : 0}\n` : "") +
      `attack ${Math.round(ratio * 100)}% (keys 1-4 or the buttons)  ${state && state.state === "pick" ? "tap the map to pick your start" : "tap a tile to attack it"}\n` + board;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
