// The match server of net/mp_host.gd + net/rep.gd for ONE person (nation 1), in JS: it runs the sim (src/sim/match.js) and emits the same
// packets a dedicated server sends, so viewer.js plays an offline match without knowing the difference. Packets are not compressed
// (deflate "stored" blocks, which DecompressionStream reads): a loopback has no wire to save.
import { encode, decode } from "../variant.js";
import { S, C } from "../rep.js";
import * as RULES from "../sim/rules.js";
import { BUILD_DATA } from "../sim/host.js";

const BUILD_ID = { city: 0, port: 1, factory: 2, defense: 3, sam: 4, silo: 5, warship: 6, atom: 7, hydrogen: 8, mirv: 9, artillery: 10, mega: 11, mrv: 12, reinforce: 13, airfield: 14, railgun: 15, airstrike: 14, slug: 15, bunker: 17, emp: 18 };
const NUKES = [7, 8, 9, 11, 12, 18], NUKE_GAP_TICKS = 2;
const LISTS = {
  structs: { own: ["o"] }, boats: { own: ["a"] }, traders: { own: ["o"] }, warships: { own: ["o"] }, missiles: { own: ["o", "tgt_o"] }, planes: { own: ["o"] },
  attacks: { keep: ["a", "t", "troops", "aid", "started", "sent", "last", "retreat_at", "tgt"] },
  munitions: { keep: ["uid", "nk", "o", "from", "to", "tile", "t0", "t1", "victim"] }, wshells: {}, samshots: {}, ruinlist: {} /* CUSTOM (owner 2026-12-22): net/rep.gd "ruinlist" */,
};
const OWN = { structs: ["o"], boats: ["a"], traders: ["o"], warships: ["o"], missiles: ["o", "tgt_o"], planes: ["o"], attacks: ["a", "t"], munitions: ["o", "victim"], wshells: ["o"], samshots: ["o"] }; // (net/rep.gd LISTS own)
const ROUTED = ["boats", "traders"], ROUTE_LITE = ["uid", "d", "a", "o", "troops"], ROUTE_NEVER = ["src", "dst"];
const DROP = new Set(["port", "shelled", "nav_r", "nav_t", "nav_i", "src", "dst", "ms", "front", "hk", "ht", "shooter", "target", "arc"]);

/** zlib "stored" blocks (net.js inflates with DecompressionStream("deflate")): valid, no compression, a loopback has no wire to save */
export function stored(u8) {
  const nb = Math.max(1, Math.ceil(u8.length / 65535)), out = new Uint8Array(2 + u8.length + nb * 5 + 4); let o = 0, p = 0; out[o++] = 0x78; out[o++] = 0x01;
  for (let b = 0; b < nb; b++) {
    const n = Math.min(65535, u8.length - p); out[o++] = b === nb - 1 ? 1 : 0; out[o++] = n & 255; out[o++] = n >> 8; out[o++] = ~n & 255; out[o++] = (~n >> 8) & 255;
    out.set(u8.subarray(p, p + n), o); o += n; p += n;
  }
  let a = 1, c = 0; for (let i = 0; i < u8.length;) { const end = Math.min(u8.length, i + 5552); for (; i < end; i++) { a += u8[i]; c += a; } a %= 65521; c %= 65521; } // (the modulo once per 5552 bytes, zlib's NMAX)
  out[o++] = (c >> 8) & 255; out[o++] = c & 255; out[o++] = (a >> 8) & 255; out[o++] = a & 255; return out;
}
function varint(arr, v) { while (v >= 0x80) { arr.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); } arr.push(v); }
const pack = (t, d) => { const e = encode(d), b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); return b; };
const raw = (t, p) => { const b = new Uint8Array(p.length + 1); b[0] = t; b.set(p, 1); return b; };
const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0")).join("");

function plain(v, depth = 0) {
  if (v === null || v === undefined) return v;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (ArrayBuffer.isView(v)) return Array.from(v);
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  if (v instanceof Map || v instanceof Set || typeof v === "function" || depth > 3) return undefined;
  const o = {}; for (const k in v) { if (DROP.has(k) || k[0] === "_") continue; const x = plain(v[k], depth + 1); if (x !== undefined) o[k] = x; } return o;
}

export class Server {
  /** m: a Match whose _start_game ran (state "pick"); send(u8): one packet to the viewer; mapIndex: its place in the viewer's map id list */
  constructor(m, send, mapIndex = 0, opts = {}) {
    this.attract = !!opts.attract; this.my = opts.my ?? 1; this.g = m; this.send = send; this.mapIndex = mapIndex; this.ntick = 0; this.sv_sent = -1; this.stimers = new Map(); this.sent = {}; this.joined = false; this.ack = -1; this.ended = false;
    this.speed = 1.0; this.acc = 0.0; this.paused = false; this.picked = false; this.lists_prev = {}; this.nuid = 0; this.result = null;
    m.net_rec = true; m.net_dirty = m.net_dirty || []; m.net_fdirty = m.net_fdirty || []; m.luau_rec = m.luau_rec;
    m.on("note", (text, kind, to) => { if (this.joined && text && ["info", "good", "bad"].includes(kind) && (to === undefined || to === this.my)) this.send(pack(S.EVENT, { type: "note", text: String(text).slice(0, 160), kind })); });
    m.on("viewer", (e, to) => { if (!this.joined || !e || !e.type || (Array.isArray(to) && to.length && !to.includes(this.my))) return; if (this.my !== 1) { e = Object.assign({}, e); for (const f of ["actor", "target"]) if (Number.isInteger(e[f])) e[f] = this.sw(e[f]); } this.send(pack(S.EVENT, e)); }); // nuke_launch / nuke_hit / sam / attack, as net/mp_host.gd _viewer_event
    m.on("sfx", (key, vol, pitch, to) => { if (this.joined && key && !SOUND_SKIP.has(key) && (to === undefined || to === this.my)) this.send(pack(S.EVENT, { type: "sfx", key, vol, pitch })); });
  }
  /** net/rep.gd swap_id: this viewer is nation 1 in its own id space, the nation that is really 1 takes its place */
  sw(id) { const my = this.my; if (my <= 1 || id <= 0) return id; return id === 1 ? my : id === my ? 1 : id; }
  swPair(a, b) { const x = this.sw(a), y = this.sw(b); return Math.min(x, y) * 4096 + Math.max(x, y); }
  // ---- packets (net/rep.gd)
  tilesPkt(tiles) {
    const om = this.g.owner_map, seen = new Set(); const uniq = []; for (const t of tiles) if (!seen.has(t)) { seen.add(t); uniq.push(t); } uniq.sort((a, b) => a - b);
    const a = []; varint(a, uniq.length); let prev = 0; for (const t of uniq) { varint(a, t - prev); prev = t; varint(a, om[t] <= 0 ? 0 : this.sw(om[t])); } return stored(Uint8Array.from(a));
  }
  falloutPkt(tiles) {
    const f = this.g.fallout, seen = new Set(), uniq = []; for (const t of tiles) if (!seen.has(t)) { seen.add(t); uniq.push(t); } uniq.sort((a, b) => a - b);
    const a = []; varint(a, uniq.length); let prev = 0; for (const t of uniq) { varint(a, t - prev); prev = t; varint(a, f[t] === 1 ? 1 : 0); } return stored(Uint8Array.from(a));
  }
  nationsPkt(only = -1) {
    const g = this.g, out = [];
    for (let id = only < 0 ? 1 : only; id < (only < 0 ? g.nations.length : only + 1); id++) {
      const n = g.nations[id], alive = n.alive !== false, troops = alive || n.land > 0 ? n.troops : 0.0;
      out.push([this.sw(id), troops, n.gold, alive, g.bonus_rate.get(id) ?? 0.0, n.reinf_cd ?? 0.0, n.don_cd ?? 0.0, n.don_gcd ?? 0.0, alive ? 0 : this.sw(n.last_by ?? 0)]);
    }
    return stored(encode(out));
  }
  listsPkt(names, mine = -1) {
    const g = this.g, out = {};
    for (const name of Object.keys(LISTS)) {
      if (names.length && !names.includes(name)) continue; if (name === "ruinlist" && !g.ruins.size) continue; /* (never sent empty: rep.gd) */ const spec = LISTS[name], routed = ROUTED.includes(name), had = routed ? this.sent[name] || {} : {}, now = {}, arr = [];
      for (const e of this.list_of(name)) {
        if (mine >= 0 && name === "attacks" && e.a !== mine && e.t !== mine) continue; let d;
        if (routed) {
          if (e.uid === undefined && e.nuid === undefined) e.nuid = g._nuid = (g._nuid | 0) + 1; /* one counter for every viewer */ const uid = e.uid ?? e.nuid; now[uid] = true;
          if (had[uid]) { d = { _l: true }; for (const k of ROUTE_LITE) if (e[k] !== undefined) d[k] = e[k]; }
          else { d = {}; for (const k in e) if (!ROUTE_NEVER.includes(k) && k !== "nuid" && !DROP.has(k) && k[0] !== "_") { const x = plain(e[k], 1); if (x !== undefined) d[k] = x; } }
          if (Array.isArray(d.pts) && Array.isArray(d.pts[0])) d.pts = d.pts.flat(); // (the route travels flat, as rep.gd sends a PackedVector2Array: x0, y0, x1, y1, ...)
          d.uid = uid;
        } else d = plain(e) || {};
        if (spec.keep) { const lite = {}; for (const k of spec.keep) if (d[k] !== undefined) lite[k] = d[k]; d = lite; }
        if (this.my !== 1) for (const k of OWN[name] || []) if (Number.isInteger(d[k])) d[k] = this.sw(d[k]);
        if (name === "munitions" || name === "wshells" || name === "samshots") d.t = g.sim_atk.tick - (d.t0 ?? 0);
        arr.push(d);
      }
      out[name] = arr; if (routed) this.sent[name] = now;
    }
    return stored(encode(out));
  }
  list_of(name) {
    const g = this.g;
    switch (name) {
      case "munitions": return g.sim_ars ? g.sim_ars.munitions : [];
      case "wshells": return this.wshellRecords();
      case "samshots": return this.samRecords();
      case "planes": return g.planes || [];
      case "ruinlist": return [...g.ruins].map(([tile, r]) => ({ tile, k: r[0], level: r[1] }));
    }
    return g[name] || [];
  }
  wshellRecords() {
    const out = [], ws = this.g.sim_ws; if (!ws) return out;
    for (const sh of ws.shells) { if (!sh || !sh.from || !sh.target || !sh.target.ref) continue; const tg = sh.target, tk = tg.kind === "boat" ? 0 : tg.kind === "ws" ? 1 : -1; if (tk < 0 || tg.ref.uid === undefined) continue;
      out.push({ o: sh.o, from: sh.from, t0: sh.t0 ?? sh.t1 - 3, t1: sh.t1, tk, tid: tg.ref.uid, tp: ws.unit_pos ? ws.unit_pos(tg) : sh.from }); }
    return out;
  }
  // (rep.gd _samshot_records: each shot's intercept point is where the missile is met, worked out once per shot)
  samRecords() {
    const out = [], ars = this.g.sim_ars; if (!ars) return out;
    for (const s of ars.sam_shots) { const ms = s.ms; if (s._to === undefined) s._to = !ms ? s.from : this.g._missile_world_pos(ms, Math.min(Math.max(((s.k | 0) * 0.02) / Math.max(0.001, ms.dur), 0), 1)).map((v) => v / this.g.TS); out.push({ o: s.o, from: s.from, to: s._to, t0: s.t0, t1: s.t1, hit: !!(ms && ms.shot_down && (ms.sam_hit ?? -1) === s.t1) }); }
    return out;
  }
  timersPkt() {
    const out = [], now = new Map();
    for (const st of this.g.structs) {
      const bt = st.bt ?? 0.0, hp = st.hp ?? -1, shots = st.shots ?? [], n = shots.length, sig = [bt, hp, n, n ? shots[n - 1] : -1].join(), was = this.stimers.get(st.tile); now.set(st.tile, sig);
      if (was === sig) continue; if (was === undefined && bt <= 0.0 && n === 0) continue; out.push(st.tile, bt, hp, n); for (const t of shots) out.push(t);
    }
    this.stimers = now; if (!out.length) return null; return stored(new Uint8Array(new Float64Array(out).buffer));
  }
  state() {
    const g = this.g, al = {}, ex = {}, rq = {}, tr = {}, sh = {}, caps = {};
    const my = this.my, S_ = (id) => this.sw(id);
    for (const [id, t] of g.shield_until) sh[S_(id)] = t;
    for (const [k, v] of g.allies) al[this.swPair((k / 4096) | 0, k % 4096)] = v;
    for (const [k, v] of g.ally_ext) { if (!v) continue; const lo = (k / 4096) | 0, hi = k % 4096; let bits = v; if (S_(lo) > S_(hi)) bits = ((bits & 1) << 1) | ((bits & 2) >> 1); ex[this.swPair(lo, hi)] = bits; } // (bit 1 the lower id asked: a pair whose order flips swaps its bits)
    for (const [k, v] of g.ally_requests) rq[S_((k / 1024) | 0) * 1024 + S_(k % 1024)] = v;
    for (const [k, v] of g.traitor) tr[S_(k)] = v;
    if (g.sim_cap && g.sim_cap.on) for (const [id, c] of g.sim_cap.caps) caps[S_(id)] = { tile: c.tile, shield: !!c.shield };
    return { mirvs: g.mirvs_of(my), capital_fell: g.capital_knockouts.has(my), capitals: caps, tick: g.sim_atk.tick, elapsed: g.elapsed, state: g.state, deploy_t: g.deploy_t, peace: g.peace, shields: sh, land_total: g.land_total, fallout: g.fallout_count, allies: al, ext: ex, reqs: rq, traitor: tr };
  }
  hello() {
    const g = this.g;
    return pack(S.HELLO, { map_tab: 0, map_i: this.mapIndex, nations: g.nations.slice(1).map((_, i) => g.nations[this.sw(i + 1)]).map((n) => [String(n.name), hex(n.color), !!n.ai, !!n.bot, !!n.human || false, !!n.prot, n.alive !== false, "", ""]),
      my: this.my, resume: this.resume || "", capital_resume: !g.opts.noCapitals, diff: g.diff_i, team_game: false, team_expected: 0, awards: false, ranked: false, p2p: !!this.p2p });
  }
  full() {
    const g = this.g, tiles = []; for (let i = 0; i < g.owner_map.length; i++) if (g.owner_map[i] > 0) tiles.push(i);
    this.send(raw(S.SNAPSHOT, this.tilesPkt(tiles)));
    if (g.fallout_list.size) this.send(raw(S.FALLOUT, this.falloutPkt([...g.fallout_list.keys()].filter((t) => g.fallout[t] === 1))));
    this.send(raw(S.NATIONS, this.nationsPkt())); this.sent = {}; this.send(raw(S.LISTS, this.listsPkt([]))); this.send(pack(S.STATE, this.state()));
  }
  // ---- viewer -> host
  onMessage(u8) {
    const t = u8[0]; let d = null; try { d = u8.length > 1 ? decode(u8.subarray(1)) : null; } catch (e) { d = null; }
    if (t === C.JOIN) { if (this.joined) return; this.joined = true; if (this.attract) this.begin_attract(); this.send(this.hello()); this.full(); return; }
    if (t === C.RESYNC) { this.full(); return; }
    if (t === C.LEAVE || t === C.ACK || t === C.VOTE || t === C.QCHAT || t === C.PARTY || t === C.RTC) return;
    if (t !== C.INTENT || !d) return;
    if (this.my !== 1 && d.type === "console") return; // (the owner console is the hosting player's own, nation 1)
    if (Number.isInteger(d.target)) d.target = this.sw(d.target); // (ids in an intent are in this viewer's space)
    if (d.type === "console") { const text = this.console(String(d.cmd || ""), Number.isInteger(d.tile) ? d.tile : -1); this.send(pack(S.EVENT, { type: "console", text, kind: "info", flags: this.flags() })); return; }
    if (Number.isInteger(d.seq)) this.ack = Math.max(this.ack, d.seq);
    this.apply_intent(this.my, d);
  }
  // ---- the owner console, offline (game/shop.gd console_sim): the player owns the match, so no token
  flags() { const c = this.g.nations[1].con || {}; return { god: !!c.god, inf_gold: !!c.inf_gold, no_cd: !!c.no_cd }; }
  targets(sel) {
    const g = this.g, out = [];
    for (let id = 1; id < g.nations.length; id++) {
      const n = g.nations[id], k = g.kind_of(id), alive = n.alive !== false;
      if (sel === "*" || (sel === "@others" && id !== 1) || (sel === "@humans" && id === 1) || (sel === "@ai" && k === RULES.KIND_NATION) || (sel === "@tribes" && k === RULES.KIND_TRIBE) || (sel === "#" + id) || (sel === "@team" && id === 1)) if (alive || sel[0] === "#") out.push(id);
    }
    return out;
  }
  console(cmd, tile) {
    const g = this.g, w = cmd.trim().split(/\s+/), head = (w.shift() || "").toLowerCase(); let sel = ""; if (w.length && (/^(\*|@\w+|#\d+)$/.test(w[w.length - 1]))) sel = w.pop().toLowerCase();
    const ids = sel ? this.targets(sel) : [1], c = Math.min(ids.length, 100), me = g.nations[1], num = (x) => (Number.isFinite(+x) ? Math.max(-1e15, Math.min(1e15, +x)) : NaN);
    if (tile < 0 || tile >= g.W * g.H) tile = me.land > 0 ? Math.floor(me.sy / me.land) * g.W + Math.floor(me.sx / me.land) : -1;
    switch (head) {
      case "gold": case "troops": { const a = w[0] === "=" ? w[1] : w[0]; if (a === undefined || Number.isNaN(num(a))) return `Usage: ${head} <value> or ${head} +<value>`; const v = num(a); for (const id of ids.slice(0, c)) { const n = g.nations[id]; n[head] = Math.max(0, String(a).startsWith("+") ? n[head] + v : v); } return `${sel || "Your"} ${head} -> ${Math.round(g.nations[ids[0]][head])}`; }
      case "god": case "inf_gold": case "no_cd": { for (const id of ids.slice(0, c)) { const n = g.nations[id], cc = n.con || (n.con = {}); cc[head] = !cc[head]; if (cc[head] && head !== "no_cd") { n.gold = Math.max(n.gold, 999e6); if (head === "god") n.troops = Math.max(n.troops, g.troop_cap(id)); } if (!Object.values(cc).some(Boolean)) delete n.con; } return `${head} = ${me.con && me.con[head] ? "on" : "off"}`; }
      case "mirv": g.mirv_enabled = !g.mirv_enabled; return `MIRV ${g.mirv_enabled ? "on" : "off"} (for everyone in this match)`;
      case "peace": { if (!w.length || Number.isNaN(+w[0])) return "Usage: peace <seconds>"; const s = Math.max(0, Math.min(86400, +w[0])); g.peace = g.elapsed + s; return `Peace timer -> ${s} s`; }
      case "claim": { const r = Math.max(1, Math.min(120, Number.isInteger(+w[0]) && w[0] !== undefined ? +w[0] : 15)); if (tile < 0) return "Nothing to aim at: point at the map."; let before = 0; for (const id of ids.slice(0, c)) { before = g.nations[id].land; g._claim_disc(id, tile, r); } return `Claimed radius ${r} at tile ${tile} (${g.nations[ids[0]].land - before >= 0 ? "+" : ""}${g.nations[ids[0]].land - before} tiles).`; }
      case "spawn": {
        const kind = (w[0] || "").toLowerCase(), k = BUILD_ID[kind]; if (k === undefined || k > 5 && k !== 10 && k !== 14 && k !== 15 && k !== 17) return "Usage: spawn <city|port|factory|defense|sam|silo|artillery|airfield|railgun|bunker> [level]";
        const lvl = Math.max(1, Math.min(RULES.LEVEL_CAP, w[1] !== undefined && /^\d+$/.test(w[1]) ? +w[1] : 1)); // CUSTOM: spawn <kind> <level> sets the level (game/shop.gd _console_spawn), capped at LEVEL_CAP; it was ignored here
        let n = 0; for (const id of ids.slice(0, c)) { const site = g.sim_struct.place_site(id, k, tile); if (site.reason) continue; let st; if (site.upgrade) { st = site.upgrade; if (lvl <= 1) g._upgrade_struct(st); } else { g._struct_add(k, site.tile, id); st = g.struct_at.get(site.tile); st.bt = 0.0; } if (lvl > 1) { st.level = lvl; st.hp = g.sim_ars ? g.sim_ars.struct_hp_full(st) : 1000; g._sv++; } n++; } return n ? `Spawned a ${kind}${lvl > 1 ? " Lv" + lvl : ""} for ${n} nation(s).` : "No room there (own land, 15 tiles apart).";
      }
      case "nation": { const q = w.shift(), field = (w.shift() || "").toLowerCase(), val = w.shift(); const id = /^\d+$/.test(q || "") ? +q : g.nations.findIndex((x, i) => i > 0 && x.name.toLowerCase() === String(q).toLowerCase()); if (!(id > 0 && id < g.nations.length)) return "No such nation."; const n = g.nations[id]; if (field === "alive") { n.alive = val !== "false" && val !== "0"; return `${n.name} alive = ${n.alive}`; } if (field === "gold" || field === "troops") { if (Number.isNaN(num(val))) return "Usage: nation <name|id> gold|troops <value>"; n[field] = Math.max(0, String(val).startsWith("+") ? n[field] + num(val) : num(val)); return `${n.name} ${field} -> ${Math.round(n[field])}`; } return "Usage: nation <name|id> gold|troops|alive <value>"; }
      case "vars": return `tick ${g.sim_atk.tick}, nations ${g.nations.length - 1}, land ${me.land}, gold ${Math.round(me.gold)}, troops ${Math.round(me.troops)}`;
      case "win": case "lose": { if (this.ended) return "The match is over."; this.end_with(head === "win" ? 1 : 0); return head === "win" ? "Triggered VICTORY." : "Triggered DEFEAT."; }
      case "kill": { let n = 0; for (const id of ids.slice(0, c)) if (id !== 1) { const nn = g.nations[id]; for (let i = 0; i < g.owner_map.length && nn.land > 0; i++) if (g.owner_map[i] === id) g._set_owner(i, 0); n++; } return `Killed ${n}.`; }
      case "help": return "win lose gold troops god inf_gold no_cd mirv peace claim spawn nation vars kill (+ a target: * @others @ai @tribes #id)";
    }
    return "Unknown command (help).";
  }
  apply_intent(me, d) {
    const g = this.g, tile = Number.isInteger(d.tile) ? d.tile : -1;
    switch (String(d.type ?? "")) {
      case "spawn": if (g.state === "pick") { if (g._start_too_close(tile, me)) { g.notify_to(me, "Too close to another nation's start", "info"); break; } g._place_start(tile, me); this.picked = true; } break; // (social distancing, owner 2026-12-22)
      case "move_warship": { const ws = g.warships.find((w) => (w.uid | 0) === (d.uid | 0)); if (ws && ws.o === me) g.order_warship(ws, tile); break; }
      case "attack": g.intent_attack(me, tile, Number(d.ratio ?? 0.25)); break;
      case "boat": g.launch_boat(me, tile, Number(d.ratio ?? 0.25)); break;
      case "build": case "nuke": {
        const k = BUILD_ID[String(d.kind ?? "")]; if (k === undefined) break;
        if (d.type === "nuke") {
          if (d.icbm !== undefined) g.nations[me].icbm = !!d.icbm; const amt = Math.max(1, d.amount | 0);
          if (g.try_build(k, tile, me)) for (let j = 1; j < amt; j++) g.queue_nuke(k, tile, me, g.sim_atk.tick + j * NUKE_GAP_TICKS);
        } else for (let i = 0; i < Math.max(1, d.amount | 0); i++) if (!g.try_build(k, tile, me)) break;
        break;
      }
      case "reinforce": g.try_build(13, -1, me); break;
      case "delete": g.delete_struct(me, tile); break;
      case "move_capital": if (g.sim_cap && g.sim_cap.on) { const why = g.sim_cap.move_capital(me, tile); if (why) g.notify_to(me, why, "info"); } break;
      case "retreat": { const aid = d.attack_id | 0; for (const at of g.attacks) if ((at.aid | 0) === aid && aid > 0 && at.a === me) { g.retreat(at); break; } break; }
      case "ally_request": g.propose_alliance(me, d.target | 0); break;
      case "ally_break": if (g.allied(me, d.target | 0)) g.break_alliance(me, d.target | 0); break;
      case "donate": { const to = d.target | 0, mt = g.nations[me].troops; if (g.allied(me, to) && mt > 0) g.donate(me, to, Math.max(0, Math.min(1, Number(d.troops ?? 0) / mt))); break; }
      case "donate_gold": if (g.allied(me, d.target | 0)) g.donate_gold(me, d.target | 0, 0.25); break;
      case "ally_reply": if (!g.ally_reply(me, d.target | 0, !!d.accept) && d.accept) g.notify_to(me, "That alliance request has expired", "info"); break;
      case "ally_extend": { const o = d.target | 0; if (g.allied(me, o)) { const r = g.extend_alliance(me, o); if (r === "asked") { if (g.ai_answers(o)) g.ally_extensions.push([g.sim_atk.tick + (g.kind_of(o) === RULES.KIND_TRIBE ? 1 : g.rng.randiRange(20, 45)), me, o]); g.notify_to(me, `Asked ${g._nname_to(o, me)} to renew the alliance`, "info"); } else if (r === "") g.notify_to(me, "The alliance can't be renewed now", "info"); } break; }
    }
  }
  /** the title screen's live demo: no person, every nation an AI, 5x for the first 8 s, over after a winner or 300 s */
  begin_attract() { const g = this.g; g.nations[1].alive = false; g.nations[1].troops = 0; g.state = "play"; g.deploy_t = 0.0; g.begin_shields(); this.speed = 5.0; }
  // ---- the match clock (main.gd _process)
  top_up() { const g = this.g; for (let id = 1; id < g.nations.length; id++) { const c = g.nations[id].con; if (!c) continue; if (c.god || c.inf_gold) g.nations[id].gold = Math.max(g.nations[id].gold, 999e6); if (c.god) g.nations[id].troops = Math.max(g.nations[id].troops, g.troop_cap(id)); } }
  frame(dt) {
    const g = this.g; if (!this.joined || this.ended) return;
    if (this.attract && this.speed > 1.0 && g.elapsed >= 8.0 * 5) this.speed = 1.0;
    if (g.state === "pick") {
      this.pick_t = (this.pick_t ?? 0) + dt; if (this.pick_t >= 0.1) { this.pick_t = Math.min(this.pick_t - 0.1, 0.1); this.on_tick(); } /* (keeps the remainder: resetting to 0 made each tick wait 7 timer steps = 112 ms, so the spawn phase ran 12% slow and ?netmeter=1 then showed ~2 s "behind" for the whole match) */
      if (this.picked) g.deploy_t -= dt;
      if (this.picked && g.deploy_t <= 0) { if (g.start_tile < 0) { const st = g._find_spawn_tile((g.W / 2) | 0, (g.H / 3) | 0); g._place_start(st); } g.state = "play"; g.begin_shields(); this.send(pack(S.STATE, this.state())); }
      return;
    }
    if (g.state !== "play" || this.paused) return;
    this.acc = Math.min(this.acc + dt * this.speed, 0.1 * 4);
    while (this.acc >= 0.1) { this.acc -= 0.1; g._sim_tick_whole(); this.top_up(); this.on_tick(); this.check_end(); if (this.ended) break; }
  }
  on_tick(shared) {
    const g = this.g; this.ntick++; let tiles, ft; if (shared) { tiles = shared.tiles; ft = shared.ft; } else { tiles = g.net_dirty; g.net_dirty = []; ft = g.net_fdirty; g.net_fdirty = []; } // (a hosted match's room takes the lists once and hands them to every viewer)
    if (ft.length) this.send(raw(S.FALLOUT, this.falloutPkt(ft)));
    const svc = g._sv !== this.sv_sent; this.sv_sent = g._sv; const tp = this.timersPkt();
    if (tiles.length) { this.send(raw(S.DELTA, this.tilesPkt(tiles)));
      if (this.joined && g.state === "play") { let mine = 0; const om = g.owner_map; for (const t of tiles) if (om[t] === this.my) mine++; if (mine > 0) this.send(pack(S.EVENT, { type: "pop", n: mine, p: Math.min(1, (g.nations[this.my].land || 0) / (g.W * g.H * 0.2)) })); } }
    if (g.state !== "pick") this.send(raw(S.MINE, encode([this.nationsPkt(this.my), this.listsPkt(["attacks"], this.my), this.ack])));
    if (this.ntick % 3 === 0) this.send(raw(S.NATIONS, this.nationsPkt()));
    const names = ["boats", "traders", "warships", "missiles", "planes", "munitions", "wshells", "samshots"]; if (this.ntick % 5 === 0) names.push("attacks"); if (svc) names.push("structs", "ruinlist");
    this.send(raw(S.LISTS, this.listsPkt(names)));
    if (tp) this.send(raw(S.STIMERS, tp)); if (this.ntick % 5 === 0) this.send(pack(S.STATE, this.state()));
    const mark = new Uint8Array(5); mark[0] = S.TICK; new DataView(mark.buffer).setUint32(1, this.ntick, true); this.send(mark);
  }
  check_end() {
    const g = this.g; if (this.ended || g.ticks_done % 10 !== 0) return; let winner = 0;
    for (let id = 1; id < g.nations.length; id++) if (g.nations[id].alive && RULES.dominates(g.nations[id].land, g.land_total, g.fallout_count)) { winner = id; break; }
    if (!winner && g.sim_cap && g.sim_cap.winner > 0) winner = g.sim_cap.winner;
    const me = g.nations[1]; if (this.attract) { if (!winner && g.elapsed < 300) return; } else if (!winner && me.alive && me.land > 0) return;
    this.end_with(winner);
  }
  end_with(winner) {
    const g = this.g; this.ended = true; g.state = "over"; const ranks = []; for (let id = 1; id < g.nations.length; id++) ranks.push([this.sw(id), g.nations[id].land, g.nations[id].alive]);
    this.send(pack(S.END, { winner: this.sw(winner), ranks, winner_team: 0, me_team: 0, capital_win: winner > 0 && !RULES.dominates(g.nations[winner].land, g.land_total, g.fallout_count), capital_fell: g.capital_knockouts.has(this.my) }));
  }
}
const SOUND_SKIP = new Set(["atom_launch", "hydrogen_launch", "mirv_launch", "nuke_warning", "atom_hit", "hydrogen_hit", "sam_hit"]); // (the viewer plays these from the nuke_launch / nuke_hit / sam events)
