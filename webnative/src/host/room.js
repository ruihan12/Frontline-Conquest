// A hosted match for several people (net/mp_host.gd with host_is_player): the JS sim (src/sim/match.js) is ticked once here and every person gets
// their own view of it (host/server.js with `my` = their nation, ids swapped as net/rep.gd swap_id), so a friend's viewer.js plays it like any server's.
// Transport-free: send(peer, u8) and onMessage(peer, u8) are all it needs, so the same room serves a worker (host in my browser, over WebRTC) and node tests.
// Peer 0 is the person who hosts and plays nation 1. Others take the open seats in order. No waiting room, no votes (the host starts the match when
// the spawn phase ends), no reconnecting (a person who drops is replaced by a bot), no Stars or Elo.
import { encode, decode } from "../variant.js";
import { S, C } from "../rep.js";
import { Server } from "./server.js";
import * as COL from "../sim/colors.js";
import * as RULES from "../sim/rules.js";

const pack = (t, d) => { const e = encode(d), b = new Uint8Array(e.length + 1); b[0] = t; b.set(e, 1); return b; };
const SPAWN_SECS = 20, EARLY_SECS = 3;

export class Room {
  /** m: a Match whose _start_game ran; send(peer, u8); opts.maxHumans (2 to 8, default 8), opts.mapIndex */
  constructor(m, send, opts = {}) {
    this.g = m; this.send = send; this.mapIndex = opts.mapIndex | 0; this.max = Math.max(2, Math.min(8, opts.maxHumans | 0 || 8));
    this.seats = new Map(); this.slots = [1]; this.ended = false; this.speed = 1.0; this.acc = 0.0; this.paused = false; this.pick_t = 0; this.placed_any = false;
    for (let i = 1; i < this.max; i++) { const id = m._new_nation("(open)", COL.html("808080"), false); m.nations[id].alive = false; this.slots.push(id); }
    m._rebuild_kind_cache(); m.net_humans = new Set(); // (nobody is a person until they join)
    m.deploy_t = SPAWN_SECS; // (the sim's own grace period for people stays: _start_game set it)
  }
  get humans() { return this.seats.size; }
  /** one packet from a person's channel */
  onMessage(peer, u8) {
    const t = u8[0]; let seat = this.seats.get(peer);
    if (!seat) {
      if (t !== C.JOIN) return; let d = null; try { d = u8.length > 1 ? decode(u8.subarray(1)) : null; } catch (e) { d = null; }
      return this.join(peer, d || {}, u8);
    }
    if (t === C.LEAVE) { this.peerGone(peer); return; }
    if (this.ended && t === C.INTENT) return;
    seat.view.onMessage(u8);
    if (t === C.INTENT && this.g.state === "pick") this.placed_any = this.placed_any || this.anyPlaced();
  }
  anyPlaced() { for (const s of this.seats.values()) if ((this.g.nations[s.nid].start_tile ?? -1) >= 0) return true; return false; }
  join(peer, d, u8) {
    const g = this.g;
    if (this.ended || (g.state !== "pick") || this.seats.size >= this.max) { this.send(peer, pack(S.REJECT, { reason: g.state !== "pick" || this.ended ? "match_started" : "match_full" })); return; }
    let nid = -1; const taken = new Set([...this.seats.values()].map((s) => s.nid));
    for (const id of this.slots) { if (id === 1 && peer !== 0) continue; if (peer === 0 && id !== 1) break; if (!taken.has(id)) { nid = id; break; } }
    if (nid < 0) { this.send(peer, pack(S.REJECT, { reason: "match_full" })); return; }
    const n = g.nations[nid], name = String(d.name || "").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 20) || "Guest_" + (1000 + Math.floor(Math.random() * 9000));
    n.name = name; n.alive = true; n.human = true; n.ai = false; n.bot = false;
    if (nid !== 1) n.color = COL.fromHsv(g.rng.randf(), g.rng.randfRange(0.6, 0.85), g.rng.randfRange(0.85, 0.97));
    g.net_humans.add(nid); g._rebuild_kind_cache();
    const view = new Server(g, (b) => this.send(peer, b), this.mapIndex, { my: nid, shared: true }); view.p2p = true;
    this.seats.set(peer, { nid, view, name });
    view.onMessage(u8); // hello + the full picture
    const info = (my) => [[my.sw(nid), name, "#" + COL.toHtml(n.color), true, true, "", ""]];
    for (const [p, s] of this.seats) if (p !== peer) this.send(p, pack(S.NATION_INFO, info(s.view)));
  }
  /** a person's channel closed or they left: before the match their seat opens again, in it a bot plays on */
  peerGone(peer) {
    const seat = this.seats.get(peer); if (!seat) return; this.seats.delete(peer); const g = this.g, n = g.nations[seat.nid];
    g.net_humans.delete(seat.nid);
    if (g.state === "play" && n.alive && n.land > 0) { n.human = false; n.bot = true; g._rebuild_kind_cache(); g.sim_ai.prepare_seat(seat.nid); const st = g.sim_ai.st.get(seat.nid); if (st) st.next_think = g.sim_atk.tick; }
    else { g._clear_nation(seat.nid); n.alive = false; n.human = false; n.start_tile = -1; n.name = "(open)"; g._rebuild_kind_cache(); }
    if (this.seats.size === 0) this.ended = true;
  }
  // ---- the match clock (as host/server.js frame, for everyone)
  frame(dt) {
    const g = this.g; if (this.ended || !this.seats.size) return;
    if (g.state === "pick") {
      this.pick_t += dt; if (this.pick_t >= 0.1) { this.pick_t = 0; this.tickViews(); }
      if (this.placed_any) { g.deploy_t -= dt; if (this.allPlaced() && g.deploy_t > EARLY_SECS) g.deploy_t = EARLY_SECS; }
      if (this.placed_any && g.deploy_t <= 0) this.start_play();
      return;
    }
    if (g.state !== "play" || this.paused) return;
    this.acc = Math.min(this.acc + dt * this.speed, 0.1 * 4);
    while (this.acc >= 0.1) { this.acc -= 0.1; g._sim_tick_whole(); this.top_up(); this.tickViews(); this.check_end(); if (this.ended) break; }
  }
  allPlaced() { for (const s of this.seats.values()) if ((this.g.nations[s.nid].start_tile ?? -1) < 0) return false; return true; }
  start_play() {
    const g = this.g;
    for (const s of this.seats.values()) if ((g.nations[s.nid].start_tile ?? -1) < 0) { const t = g._random_start(); if (t >= 0) { g._place_start(t, s.nid); g.notify_to(s.nid, "You didn't pick a start, so you were placed here.", "good"); } }
    g.state = "play"; g.begin_shields(); for (const s of this.seats.values()) s.view.send(pack(S.STATE, s.view.state()));
  }
  top_up() { Server.prototype.top_up.call({ g: this.g }); }
  tickViews() {
    const g = this.g, shared = { tiles: g.net_dirty, ft: g.net_fdirty }; g.net_dirty = []; g.net_fdirty = [];
    for (const s of this.seats.values()) s.view.on_tick(shared);
  }
  check_end() {
    const g = this.g; if (this.ended || g.ticks_done % 10 !== 0) return; let winner = 0;
    for (let id = 1; id < g.nations.length; id++) if (g.nations[id].alive && RULES.dominates(g.nations[id].land, g.land_total, g.fallout_count)) { winner = id; break; }
    if (!winner && g.sim_cap && g.sim_cap.winner > 0) winner = g.sim_cap.winner;
    let anyone = false; for (const s of this.seats.values()) { const n = g.nations[s.nid]; if (n.alive && n.land > 0) { anyone = true; break; } }
    if (!winner && anyone) return; this.end_with(winner);
  }
  end_with(winner) { this.ended = true; for (const s of this.seats.values()) { s.view.ended = false; s.view.end_with(winner); } }
}
