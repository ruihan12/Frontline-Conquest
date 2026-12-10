// Online viewer: joins a match server over WebSocket, learns the map and nations from S_HELLO, applies S_SNAPSHOT / S_DELTA to the territory
// texture, acks every tick (the host's flow control), and draws. ?ws=wss://host/ws  ?name=...  ?maps=../maps/upstream
import { decode } from "./variant.js";
import { S, tilesPacket, nationsPacket } from "./rep.js";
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

const net = connect(WS, async (type, pay) => {
  if (type === S.HELLO) {
    const h = decode(pay);
    ids = ids || await mapIds(MAPS);
    const m = await loadMap(MAPS, ids[Math.min(h.map_i, ids.length - 1)]);
    W = m.w; H = m.h; mapName = m.name;
    if (terr) throw new Error("second HELLO (new round) is not handled yet");
    terr = createTerritory(canvas, W, H, m.codes); terr.fit(); attachControls(canvas, terr);
    addEventListener("resize", () => terr.fit());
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
    hud.textContent = `${status}  ${mapName} ${W}x${H}  nations ${nationsInfo.length}\n` +
      `fps ${(1000 / avg).toFixed(0)}  p50 ${s[s.length >> 1].toFixed(1)}  p95 ${s[(s.length * .95) | 0].toFixed(1)}  max ${s[s.length - 1].toFixed(1)} ms  upload ${upMs.toFixed(2)} ms\n` +
      `tick ${state ? state.tick : "-"} (${state ? state.state : "-"})  packets ticks ${ticks}  delta tiles ${deltaTiles}\n` +
      (lobby && lobby.on ? `waiting room: ${lobby.players}/${lobby.max} players, starts in ${Math.ceil(lobby.left)} s${lobby.waiting ? " (waiting for another player)" : ""}\n` : "") +
      (mine ? `you: nation 1  troops ${Math.round(mine.troops)}  gold ${Math.round(mine.gold)}` : "");
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
