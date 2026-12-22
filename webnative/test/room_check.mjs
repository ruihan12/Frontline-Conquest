// node test/room_check.mjs : a hosted match for 3 people (src/host/room.js): each person's packets are in their own id space, intents act on their own nation, and the three views agree
import { Match } from "../src/sim/match.js";
import { Room } from "../src/host/room.js";
import { loadMap } from "./sim_data.mjs";
import { encode, decode } from "../src/variant.js";
import { S, C, tilesPacket, nationsPacket } from "../src/rep.js";
import zlib from "node:zlib";
const inflate = (u8) => new Uint8Array(zlib.inflateSync(u8));
const m = new Match(loadMap("world"), { seed: 5516, bots: 6 }); m._start_game();
const got = { 0: [], 1: [], 2: [] }; const room = new Room(m, (p, u8) => got[p].push(u8), { maxHumans: 4 });
const send = (p, t, d) => { const e = d === undefined ? new Uint8Array(0) : encode(d); const b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); room.onMessage(p, b); };
let bad = 0; const ck = (c, msg) => { if (!c) { bad++; console.log("FAIL", msg); } };
send(0, C.JOIN, { name: "host" }); send(1, C.JOIN, { name: "ann" }); send(2, C.JOIN, { name: "bob" });
const helloOf = (p) => decode(got[p].find((x) => x[0] === S.HELLO).subarray(1));
const h = [0, 1, 2].map(helloOf);
console.log("my", h.map((x) => x.my), "names at own index 0:", h.map((x) => x.nations[0][0]), "p2p", h[1].p2p);
const N = h.map((x) => x.my); ck(N[0] === 1 && N[1] > 1 && N[2] > N[1], "seat ids");
for (const p of [0, 1, 2]) ck(h[p].nations[0][0] === ["host", "ann", "bob"][p], "own nation first for " + p);
ck(h[1].nations[N[1] - 1][0] === "host", "ann sees the host as nation 2");
ck(got[0].some((x) => x[0] === S.NATION_INFO), "host told about late joiners");
// each person places
// (a start within tribe_spawn_min_dist of another one is refused, owner 2026-12-22: take three legal, far apart ones)
const spots = []; for (let i = 0; i < m.owner_map.length && spots.length < 3; i += 1009) if (m.owner_map[i] === 0 && !m._start_too_close(i, 0) && spots.every((t) => Math.abs((t % m.W) - (i % m.W)) + Math.abs(((t / m.W) | 0) - ((i / m.W) | 0)) > 100)) spots.push(i);
spots.forEach((t, p) => send(p, C.INTENT, { type: "spawn", tile: t, seq: 1 }));
ck(N.every((id, i) => m.owner_map[spots[i]] === id), "spawns landed on nations 1,2,3: " + N.map((id, i) => m.owner_map[spots[i]]));
for (let i = 0; i < 80; i++) room.frame(0.1);
ck(m.state === "play", "play started, state " + m.state);
for (let i = 0; i < 200; i++) room.frame(0.1);
// a person's view: territory in their own space
const own = [0, 1, 2].map(() => new Int32Array(m.W * m.H));
for (const p of [0, 1, 2]) for (const x of got[p]) if (x[0] === S.SNAPSHOT || x[0] === S.DELTA) { const r = tilesPacket(inflate(x.subarray(1))); for (let i = 0; i < r.tiles.length; i++) own[p][r.tiles[i]] = r.owners[i]; }
const sw = (id, my) => (my <= 1 || id <= 0 ? id : id === 1 ? my : id === my ? 1 : id);
for (const p of [0, 1, 2]) { let diff = 0; for (let i = 0; i < own[p].length; i++) if (own[p][i] !== (m.owner_map[i] > 0 ? sw(m.owner_map[i], N[p]) : 0)) diff++; ck(diff === 0, `view ${p} agrees with the sim (${diff} tiles differ)`); let mine = 0; for (let i = 0; i < own[p].length; i++) if (own[p][i] === 1) mine++; ck(mine > 0 && mine === m.nations[N[p]].land, `view ${p} owns ${mine} tiles as nation 1, sim says ${m.nations[N[p]].land}`); }
// intents act on the right nation: ann (nation 2) builds a city
m.nations[N[1]].gold = 5e6; const c0 = m.nations[N[1]].gold, cs = m.struct_at.get(spots[1]); send(1, C.INTENT, { type: "build", kind: "city", tile: spots[1], seq: 2 }); const c1 = m.nations[N[1]].gold;
ck(c1 < c0, "ann's build spent nation " + N[1] + "'s gold (" + c0 + " -> " + c1 + "), the others' not: " + (m.nations[1].gold < 5e6 ? "host spent too" : "ok"));
// ann attacks outward: troops of nation 2 fall, nation 3 and 1 untouched
const tr = m.nations.map((n) => n.troops); const nb = [...Array(m.W * m.H).keys()].find((t) => m.owner_map[t] >= 0 && m.owner_map[t] !== N[1] && [1, -1, m.W, -m.W].some((d) => m.owner_map[t + d] === N[1])); send(1, C.INTENT, { type: "attack", tile: nb, ratio: 0.5, seq: 3 });
console.log("attack: nb", nb, "owner", m.owner_map[nb], "troops", tr[N[1]], "->", m.nations[N[1]].troops, "attacks", m.attacks.length, "state", m.state, "alive", m.nations[N[1]].alive); ck(m.nations[N[1]].troops < tr[N[1]] * 0.9, "ann's attack spent her troops");
// ann's MINE packet carries her own nation id 1 in her space
const last = [...got[1]].reverse().find((x) => x[0] === S.MINE); const mine = decode(last.subarray(1)); const nn = nationsPacket(inflate(mine[0]));
console.log("ann MINE nation row", JSON.stringify(nn).slice(0, 120));
// leaving: bob drops, a bot takes his nation
room.peerGone(2); ck(m.nations[N[2]].bot && !m.nations[N[2]].human, "bob's nation is a bot"); for (let i = 0; i < 20; i++) room.frame(0.1);
// a late join is refused
got[7] = []; send(7, C.JOIN, { name: "late" }); ck(got[7].length === 1 && got[7][0][0] === S.REJECT, "late join refused");
console.log(bad ? "ROOM_CHECK FAIL " + bad : "ROOM_CHECK PASS");
