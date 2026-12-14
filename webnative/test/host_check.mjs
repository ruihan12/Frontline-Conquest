// node test/host_check.mjs : the JS match server (src/host/server.js) against the viewer's own packet decoders: join, spawn, play 300 ticks, build, and check what a viewer would hold
import { Match } from "../src/sim/match.js";
import { Server } from "../src/host/server.js";
import { loadMap } from "./sim_data.mjs";
import { encode, decode } from "../src/variant.js";
import { S, C, tilesPacket, nationsPacket, falloutPacket } from "../src/rep.js";
import zlib from "node:zlib";
const inflateRaw = async (u8) => new Uint8Array(zlib.inflateSync(u8));
const m = new Match(loadMap("world"), { seed: 5516 }); m._start_game(); m.peace = 0.0;
const got = []; const srv = new Server(m, (u8) => got.push(u8), 0);
const send = (t, d) => { const e = d === undefined ? new Uint8Array(0) : encode(d); const b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); srv.onMessage(b); };
send(C.JOIN, { name: "t" });
const types = () => { const c = {}; for (const p of got) c[p[0]] = (c[p[0]] || 0) + 1; return c; };
console.log("after join", JSON.stringify(types()));
const hello = decode(got[0].subarray(1)); console.log("hello nations", hello.nations.length, "my", hello.my, hello.nations[0]);
const spawn = m._find_spawn_tile((m.W * 0.5) | 0, (m.H * 0.38) | 0); send(C.INTENT, { type: "spawn", tile: spawn, seq: 1 });
let t = Date.now(); for (let i = 0; i < 70; i++) srv.frame(0.1); console.log("state after pick", m.state, "start", m.start_tile, "ms", Date.now() - t);
t = Date.now(); for (let i = 0; i < 300; i++) srv.frame(0.1); console.log("ticks", srv.ntick, "ticks_done", m.ticks_done, "ms", Date.now() - t);
m.nations[1].gold = 5e6; send(C.INTENT, { type: "build", kind: "city", tile: m.start_tile, seq: 2 }); send(C.INTENT, { type: "build", kind: "port", tile: m.start_tile, seq: 3 }); send(C.INTENT, { type: "attack", tile: spawn + 1, ratio: 0.3, seq: 4 });
for (let i = 0; i < 20; i++) srv.frame(0.1);
// what a viewer holds: snapshot + deltas
const owners = new Int32Array(m.W * m.H); let nat = null, lists = {}, st = null, lastTick = -1, mine = null;
for (const p of got) {
  const type = p[0], pay = p.subarray(1);
  if (type === S.SNAPSHOT) owners.fill(0), (() => 0)();
  if (type === S.SNAPSHOT || type === S.DELTA) { const r = tilesPacket(await inflateRaw(pay)); for (let i = 0; i < r.tiles.length; i++) owners[r.tiles[i]] = r.owners[i]; }
  else if (type === S.NATIONS) nat = nationsPacket(await inflateRaw(pay));
  else if (type === S.LISTS) { const L = decode(await inflateRaw(pay)); for (const k in L) lists[k] = L[k]; }
  else if (type === S.STATE) st = decode(pay);
  else if (type === S.MINE) { const a = decode(pay); mine = nationsPacket(await inflateRaw(a[0])); decode(await inflateRaw(a[1])); }
  else if (type === S.TICK) lastTick = new DataView(pay.buffer, pay.byteOffset, 4).getUint32(0, true);
}
let bad = 0; for (let i = 0; i < owners.length; i++) if (m.owner_map[i] > 0 ? owners[i] !== m.owner_map[i] : owners[i] !== 0) bad++;
console.log("owner tiles differing:", bad, "| nations", nat.length, "me troops", Math.round(nat[0].troops), "vs", Math.round(m.nations[1].troops), "| tick", lastTick, "| state", st.state, st.tick);
console.log("structs", lists.structs && lists.structs.length, "mine", mine && Math.round(mine[0].gold), "types", JSON.stringify(types()));
const mineCity = lists.structs.find((x) => x.o === 1 && x.k === 0);
console.log("my city level in the viewer's list:", mineCity && mineCity.level);
console.log(bad === 0 && mineCity && mineCity.level === 2 ? "HOST_CHECK PASS" : "HOST_CHECK FAIL");
// the offline console
const cons = (cmd) => { got.length = 0; send(C.INTENT, { type: "console", cmd, tile: -1, payload: "", sig: "" }); const e = decode(got.find((p) => p[0] === S.EVENT).subarray(1)); return e.text; };
console.log(cons("gold 1234")); console.log(cons("troops +500")); console.log(cons("god")); console.log(cons("claim 5")); console.log(cons("spawn sam")); console.log(cons("gold 1 @ai").slice(0, 60)); console.log(cons("nation Alaska troops 77"));
