// Offline match worker: the JS sim (src/sim) and its server (src/host/server.js) off the main thread. Messages in: {t:"init", maps, mapId, mapIndex, seed, diff},
// {t:"pkt", u8} (viewer -> server), {t:"speed", x}, {t:"pause", on}. Out: {t:"ready"}, {t:"pkt", u8}, {t:"err", msg}.
import { Match } from "../sim/match.js";
import { Server } from "./server.js";
import { Room } from "./room.js";
import { loadMap } from "../maps.js";

let srv = null, last = 0, timer = 0, multi = false;
async function init(m) {
  const meta = (await loadMap(m.maps, m.mapId)), idx = await (await fetch(`${m.maps}/index.json`)).json(), natColors = await (await fetch(new URL("../sim/nat_colors.json", import.meta.url))).json();
  const match = new Match({ meta: meta.meta, codes: meta.codes, tribeNames: idx.tribe_names, natColors }, { seed: m.seed >>> 0, diff: m.diff ?? 1, bots: m.bots | 0, color: m.color || "" });
  match._start_game();
  if (m.multi) srv = new Room(match, (peer, u8) => postMessage({ t: "pkt", peer, u8 }, [u8.buffer]), { maxHumans: m.maxHumans, mapIndex: m.mapIndex | 0 }); // (a match for friends: peer 0 is this page's own player)
  else { match.peace = 0.0; srv = new Server(match, (u8) => postMessage({ t: "pkt", u8 }, [u8.buffer]), m.mapIndex | 0, { attract: !!m.attract }); }
  multi = !!m.multi;
  last = performance.now(); timer = setInterval(() => { const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now; try { srv.frame(dt); } catch (e) { clearInterval(timer); postMessage({ t: "err", msg: String(e && e.stack || e) }); } }, 16);
  postMessage({ t: "ready" });
}
self.onmessage = (e) => {
  const m = e.data;
  if (m.t === "init") init(m).catch((err) => postMessage({ t: "err", msg: String(err && err.stack || err) }));
  else if (m.t === "pkt" && srv) { if (multi) srv.onMessage(m.peer | 0, m.u8); else srv.onMessage(m.u8); }
  else if (m.t === "gone" && srv && multi) srv.peerGone(m.peer | 0);
  else if (m.t === "speed" && srv && !multi) srv.speed = Math.max(0.1, Math.min(10, +m.x || 1));
  else if (m.t === "pause" && srv && !multi) srv.paused = !!m.on;
};
