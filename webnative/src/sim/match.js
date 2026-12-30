// The match: the state and host logic of main.gd + game/*.gd that the sim needs (a port of the GDScript side; the Luau sim modules
// in src/sim/gen run beside it through src/sim/link.js). Phase 1: map load, nations, spawns, _set_owner.
import { GodotRng, hashPackedInt32, f32 } from "./rng.js";
import * as RULES from "./rules.js";
import * as COL from "./colors.js";
import { hostProps } from "./host.js";
import { Link } from "./link.js";
import { SimAttacks } from "./sim_attacks.js";
import { SimArsenal } from "./sim_arsenal.js";
import { SimStructures } from "./sim_structures.js";
import { SimRails } from "./sim_rails.js";
import { SimNaval } from "./sim_naval.js";
import { SimNav } from "./sim_nav.js";
import { SimWarships } from "./sim_warships.js";
import { SimCapitals } from "./sim_capitals.js";
import { SimAI } from "./ai.js";

export const WATER = -1, NEUTRAL = 0, PLAYER = 1;
export const KIND_HUMAN = 0, KIND_NATION = 1, KIND_TRIBE = 2;
const TRIBE_COLOR = "d1cdc7";

const rect = () => ({ x: 0, y: 0, w: 0, h: 0 });
const clampi = (v, a, b) => (v < a ? a : v > b ? b : v);

const PROT_NAMES = ["Valdoria", "Kestrel Union", "Aurenhold", "Marrow Coast", "Sunreach", "Thornvale", "Ironmere", "Caldera Pact", "Solvaria", "Nordmark", "Vesperia", "Drakensberg", "Oakhaven", "Cinderfell", "Starfall", "Westmarch", "Redcliff", "Frostholm", "Silvercrest", "Stormwatch", "Blackwater", "Goldspire", "Highgarden", "Wintermoor", "Ashenvale", "Dawnbreak", "Ravencrest", "Windward", "Deepwater", "Stonehelm", "Emberfall", "Mistralia", "Osteria", "Castellan", "Valkenreach", "Ambergris", "Halcyon", "Corinthia", "Sablemark", "Verdantia", "Pyrewatch", "Glimmerdeep", "Cragmoor", "Lionsgate", "Tidewater", "Brimstone", "Wyverncliff", "Cloudspire", "Duskwood", "Falconrest", "Hearthglen", "Ivorycoast", "Jadevale", "Kingsford", "Larkspur", "Moonbrook", "Nighthaven", "Oakridge", "Pinecrest", "Queensport", "Rosewood", "Sunspire", "Thistledown", "Umberland", "Valewatch", "Whiteharbor", "Yewdale", "Zephyrion", "Arboria", "Bastion", "Citadel", "Driftmark", "Ebonhold", "Fairwind", "Grimwatch", "Highwater", "Ironforge", "Kestrelgard", "Lorelei", "Mirefall", "Netherwind", "Oakhurst", "Pendragon", "Quicksilver", "Riverrun", "Shadowfen", "Templar", "Ulsteria", "Vanguard", "Whitecliff", "Xandria", "Yarrow", "Zanzibaria", "Avalon", "Belmont", "Crownland"]; // game/state.gd PROT_NAMES: the names of nations a map with no manifest is given
export class Match {
  /** data: { meta (map json), codes (Uint8Array W*H, 0 water 1 plains 2 highland 3 mountain 4 snow), tribeNames[], natColors{} } */
  constructor(data, opts = {}) {
    this.data = data; this.opts = opts;
    this.rng = new GodotRng(opts.seed ?? 0, true);
    this.diff_i = opts.diff ?? 1; this.nation_limit = -1; this.bot_players = opts.bots ?? 0; this.smart_bots = 2;
    this.sim_rules = new RULES.SimRules(1.0);
    this.state = "menu"; this.elapsed = 0; this.peace = 0; this.ticks_done = 0;
    this.nations = []; this.border = []; this.structs = []; this.struct_at = new Map(); this.attacks = []; this.boats = []; this.traders = [];
    this.shield_until = new Map(); this.start_tile = -1; this.deploy_t = 0;
    this.net_rec = false; this._ev = {};
    this._spawn_tiles = []; this._spawn_grid = new Map(); this.sim_atk = null; this.sim_ai = null; this.sim_cap = null; this._CapitalsC = SimCapitals;
    this.initHost(); this.luau_link = new Link(this);
  }
  on(ev, f) { (this._ev[ev] ||= []).push(f); }
  emit(ev, ...a) { for (const f of this._ev[ev] || []) f(...a); }

  // ---------------------------------------------------------------- map (game/map.gd gen_map for an upstream map)
  genMap() {
    const { meta, codes } = this.data;
    const W = this.W = meta.width, H = this.H = meta.height;
    this.TILE_NORM = f32((640.0 * 352.0) / (W * H));
    const kl = meta.k_lin ?? 1.0; this.sim_rules.tile_norm = this.TILE_NORM; this.sim_rules.set_k(kl);
    const N = W * H; const om = this.owner_map = new Int32Array(N); const mtn = this.mtn = new Uint8Array(N);
    this.fallout = new Uint8Array(N); this.fallout_list = new Map(); this.land_total = 0;
    for (let i = 0; i < N; i++) {
      const c = codes[i];
      if (c === 0) om[i] = WATER;
      else { om[i] = NEUTRAL; this.land_total++; if (c === 4) mtn[i] = 0; else if (c >= 3) mtn[i] = 2; else if (c === 2) mtn[i] = 1; else mtn[i] = 0; }
    }
    this.real_nations = (meta.nations || []).map((n) => [String(n.name), String(n.flag), n.x | 0, n.y | 0]);
    this.sim_epoch = (this.sim_epoch || 0) + 1;
    const R = this.sim_rules;
    if (!this.sim_naval) { this.sim_struct = new SimStructures(this, R); this.sim_ars = new SimArsenal(this, R); this.sim_rails = new SimRails(this); this.sim_ws = new SimWarships(this, R); this.sim_naval = new SimNaval(this, R); }
    this.sim_naval.compute_bodies(); this.sim_nav = new SimNav(); this.sim_nav.luau_attach(this); this.sim_nav.build(this.sim_naval.body, W, H);
    this.sim_naval.trade_cache.clear(); this.sim_naval.trade_gen++;
  }
  tribe_count() { const s = Number(this.data.meta.scale ?? 1.0); return Math.floor(400 * s * s + 0.5) | 0; }

  // ---------------------------------------------------------------- nations
  _new_nation(nm, col, ai) {
    if (this.border.length !== this.nations.length) { this.border.length = 0; for (let k = 0; k < this.nations.length; k++) this.border.push(new Map()); }
    this.border.push(new Map());
    this.nations.push({ name: nm, color: col, ai, land: 0, troops: 0.0, gold: 0.0, bb: rect(), alive: true, sx: 0.0, sy: 0.0, regen: 0.0, reinf_cd: 0.0, pop: 0.0 });
    return this.nations.length - 1;
  }
  _find_spawn_tile(cx, cy) {
    const { W, H, rng, owner_map } = this;
    for (let r = 0; r < 200; r += 3) for (let k = 0; k < 40; k++) {
      const x = clampi(cx + rng.randiRange(-r, r), 0, W - 1), y = clampi(cy + rng.randiRange(-r, r), 0, H - 1);
      if (owner_map[y * W + x] === NEUTRAL) return y * W + x;
    }
    return -1;
  }
  _claim_disc(id, c, radius) {
    const { W, H, owner_map } = this; const cx = c % W, cy = (c / W) | 0, ri = Math.ceil(radius) + 1, r2 = radius * radius;
    for (let dy = -ri; dy <= ri; dy++) {
      const y = cy + dy; if (y < 0 || y >= H) continue;
      for (let dx = -ri; dx <= ri; dx++) {
        const x = cx + dx; if (x < 0 || x >= W) continue;
        const fx = dx + 0.5, fy = dy + 0.5;
        if (fx * fx + fy * fy <= r2 || (dx === 0 && dy === 0)) { const i = y * W + x; if (owner_map[i] === NEUTRAL) this._set_owner(i, id); }
      }
    }
  }
  _spawn_note(t) {
    this._spawn_tiles.push(t); const cs = Math.max(1, Math.ceil(this.sim_rules.tribe_spawn_min_dist)), W = this.W;
    const key = (((t % W) / cs) | 0) * 65536 + (((t / W | 0) / cs) | 0); let a = this._spawn_grid.get(key); if (!a) this._spawn_grid.set(key, a = []); a.push(t);
  }
  _spawn_near(t) {
    const md = this.sim_rules.tribe_spawn_min_dist, cs = Math.max(1, Math.ceil(md)), W = this.W, x = t % W, y = (t / W) | 0;
    for (let gy = ((y / cs) | 0) - 1; gy < ((y / cs) | 0) + 2; gy++) for (let gx = ((x / cs) | 0) - 1; gx < ((x / cs) | 0) + 2; gx++) {
      const a = this._spawn_grid.get(gx * 65536 + gy); if (!a) continue;
      for (const s of a) if (Math.abs((s % W) - x) + Math.abs(((s / W) | 0) - y) < md) return true;
    }
    return false;
  }
  /** CUSTOM (owner 2026-12-22): a person's start pick is refused within tribe_spawn_min_dist (Manhattan) of another nation's start */
  _start_too_close(t, o) {
    const md = this.sim_rules.tribe_spawn_min_dist, W = this.W, x = t % W, y = (t / W) | 0;
    for (let id = 1; id < this.nations.length; id++) { if (id === o || !this.nations[id].alive || this.nations[id].tribe) continue; const s = this.nations[id].spawn_tile ?? this.nations[id].start_tile ?? -1; if (s >= 0 && Math.abs((s % W) - x) + Math.abs(((s / W) | 0) - y) < md) return true; }
    return false;
  }
  _owned_near(t) {
    const { W, H, owner_map } = this, x = t % W;
    if (x > 0 && owner_map[t - 1] > 0) return true; if (x < W - 1 && owner_map[t + 1] > 0) return true;
    if (t >= W && owner_map[t - W] > 0) return true; if (t < W * (H - 1) && owner_map[t + W] > 0) return true; return false;
  }
  _random_start() {
    const { W, H, rng, owner_map } = this;
    for (let tries = 1; tries <= 1000; tries++) {
      const c = rng.randi() % (W * H);
      if (owner_map[c] !== NEUTRAL || this._owned_near(c)) continue;
      if (tries <= 750 && this._spawn_near(c)) continue;
      return c;
    }
    return -1;
  }
  _nation_spawn_land(cx, cy) {
    const { W, H, rng, owner_map, mtn } = this, d = Math.max(1, Math.floor(this.sim_rules.nation_spawn_delta + 0.5));
    for (let k = 0; k < 50; k++) {
      const x = rng.randiRange(cx - d, cx + d - 1), y = rng.randiRange(cy - d, cy + d - 1);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const c = y * W + x; if (owner_map[c] !== NEUTRAL) continue;
      if (this._spawn_near(c)) continue; // (CUSTOM, owner 2026-12-22, social distancing)
      if (mtn[c] === 2 && rng.randi() % 2 === 0) continue;
      return c;
    }
    return -1;
  }
  _spawn_cap(id, kind) { return this.sim_rules.max_troops(kind, this.nations[id].land, 0, this.diff_i); }

  _rw_spawn_all() {
    const R = this.sim_rules, { rng } = this; this._spawn_tiles = []; this._spawn_grid = new Map();
    let list = [];
    if (this.nation_limit === 0) { /* no map nations */ }
    else if (this.real_nations.length) {
      list = this.real_nations.slice();
      if (this.nation_limit >= 0 && this.nation_limit < list.length) {
        for (let i = list.length - 1; i > 0; i--) { const j = rng.randiRange(0, i); const t = list[i]; list[i] = list[j]; list[j] = t; }
        list.length = this.nation_limit;
      }
    } else {
      // generated maps have no manifest (game/nations.gd _rw_spawn_all): the nation count from the map's index, random starts. The names are shuffled with Math.random as Godot's
      // Array.shuffle uses the global generator, not the match's, so the match's draws stay the same as Godot's
      const mi = this.opts.mapIndex | 0, base_prot = (5 + (mi % 4) * 2) * 4, np = Math.round(base_prot * rng.randfRange(1.5, 2.0)), pool = PROT_NAMES.slice();
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
      for (let k = 0; k < np; k++) { const nm = pool[k % pool.length]; list.push([k < pool.length ? nm : "New " + nm, "", -1, -1]); }
    }
    this.nation_limit = -1;
    for (let k = 0; k < list.length; k++) {
      const e = list[k]; const hex = this.data.natColors[e[1]] || "";
      const col = hex !== "" ? COL.html(hex) : COL.fromHsv((k * 0.61803398875) % 1.0, rng.randfRange(0.62, 0.86), rng.randfRange(0.82, 0.96));
      const id = this._new_nation(e[0], col, true); const n = this.nations[id]; n.prot = true; n.troops = R.start_troops(KIND_NATION, this.diff_i);
      let t = -1, crowded = false;
      if (e[2] >= 0) { t = this._nation_spawn_land(e[2], e[3]); if (t < 0) t = this._find_spawn_tile(e[2], e[3]); if (t >= 0 && this._spawn_near(t)) { t = -1; crowded = true; } } // (CUSTOM: a start too close to another one is not placed)
      if (t < 0 && !crowded) t = this._random_start();
      if (crowded) n.alive = false;
      if (t >= 0) { this._claim_disc(id, t, R.spawn_radius); this._spawn_note(t); n.spawn_tile = t; n.troops = Math.min(R.start_troops(KIND_NATION, this.diff_i), this._spawn_cap(id, KIND_NATION)); }
      n.authored_color = hex !== "";
    }
    this._nudge_nation_colors();
    const names = this.data.tribeNames, nn = names.length, order = new Int32Array(nn);
    for (let i = 0; i < nn; i++) order[i] = i;
    for (let i = nn - 1; i > 0; i--) { const j = rng.randi() % (i + 1); const t = order[i]; order[i] = order[j]; order[j] = t; }
    const nt = this.tribe_count();
    for (let k = 0; k < nt; k++) {
      rng.randf(); rng.randf();
      let nm = ""; if (nn > 0) { nm = names[order[k % nn]]; if (k >= nn) nm += " " + (((k / nn) | 0) + 1); } else nm = "Tribe " + (k + 1);
      const id = this._new_nation(nm, COL.html(TRIBE_COLOR), true); const n = this.nations[id]; n.tribe = true; /* CUSTOM (owner 2026-12-23): the start-spacing refusal counts nations only */ n.troops = R.start_troops(KIND_TRIBE, this.diff_i);
      const t = this._random_start();
      if (t >= 0) { this._claim_disc(id, t, R.spawn_radius); this._spawn_note(t); n.spawn_tile = t; n.troops = Math.min(R.start_troops(KIND_TRIBE, this.diff_i), this._spawn_cap(id, KIND_TRIBE)); }
      else n.alive = false;
    }
  }
  _nudge_nation_colors() {
    const r = 70.0 * this.sim_rules.legacy_lin, r2 = r * r, W = this.W, nats = this.nations;
    for (let id = 2; id < nats.length; id++) {
      const t = nats[id].spawn_tile ?? -1; if (t < 0 || !nats[id].alive) continue;
      const px = t % W, py = (t / W) | 0; const refs = [];
      for (let o = 2; o < nats.length; o++) {
        if (o === id || !nats[o].alive) continue; const to = nats[o].spawn_tile ?? -1; if (to < 0) continue;
        const dx = f32(px - (to % W)), dy = f32(py - ((to / W) | 0));
        if (f32(f32(dx * dx) + f32(dy * dy)) <= r2) refs.push(COL.oklab(nats[o].color));
      }
      if (nats[id].authored_color) nats[id].color = COL.nudge(nats[id].color, refs);
      else nats[id].color = COL.pick(COL.humanPalette(), refs, this.rng);
    }
  }

  // ---------------------------------------------------------------- start
  _start_game() {
    this.genMap();
    this.rng.randi(); // the growth-noise seed (grow_n is not used by the sim)
    this.nations = [{}]; this.border = [new Map()];
    this._new_nation("You", COL.html(this.opts.color || "268cff"), false);
    this._rw_spawn_all();
    this.shield_until.clear();
    if (this.bot_players > 0) this.add_bot_players(this.bot_players);
    this.peace = this.sim_rules.human_grace_ticks(this.diff_i) / 10.0;
    this.elapsed = 0.0;
    this.sim_atk = new SimAttacks(this, this.sim_rules); this.sim_ai = new SimAI(this, this.sim_rules); this._rebuild_kind_cache(); this.sim_ai.setup();
    this.start_tile = -1; this.deploy_t = 5.0; this.state = "pick";
  }
  _clear_nation(id) { const { owner_map } = this; for (let i = 0; i < owner_map.length; i++) if (owner_map[i] === id) this._set_owner(i, NEUTRAL); }
  _place_start(t, o = PLAYER) {
    const { owner_map } = this; if (t < 0 || (owner_map[t] !== NEUTRAL && owner_map[t] !== o)) { if (t >= 0) this.notify_to(o, "That land was just taken — pick another spot", "info"); return; } // (upstream Sim: a pick that is gone)
    this._clear_nation(o); this._claim_disc(o, t, this.sim_rules.spawn_radius);
    this.nations[o].troops = Math.min(this.start_troops_of(o), this._spawn_cap(o, KIND_HUMAN));
    if (o === PLAYER) this.start_tile = t; this.nations[o].start_tile = t;
  }
  /** sim_start(tab, idx, at, claim_r, gold) for the upstream maps */
  sim_start(at = [0.5, 0.38], gold = -1.0) {
    this._start_game();
    const st = this._find_spawn_tile((this.W * f32(at[0])) | 0, (this.H * f32(at[1])) | 0);
    this._place_start(st); this.deploy_t = 0.0; this.state = "play"; this.begin_shields();
    if (gold >= 0.0) this.nations[PLAYER].gold = gold;
    return st;
  }

  // ---------------------------------------------------------------- _set_owner (game/map.gd), without painting
  _upd_border_fast(t) {
    const { owner_map: om, W, H } = this; const o = om[t]; if (o <= 0) return;
    const x = t % W; let b = false, u;
    if (x > 0) { u = om[t - 1]; if (u !== o && u >= 0) b = true; }
    if (!b && x < W - 1) { u = om[t + 1]; if (u !== o && u >= 0) b = true; }
    if (!b && t >= W) { u = om[t - W]; if (u !== o && u >= 0) b = true; }
    if (!b && t < W * (H - 1)) { u = om[t + W]; if (u !== o && u >= 0) b = true; }
    const d = this.border[o]; if (b) d.set(t, true); else d.delete(t);
  }
  _set_owner(i, o) {
    const om = this.owner_map, W = this.W, H = this.H, old = om[i], x = i % W, y = (i / W) | 0, nats = this.nations;
    if (old > 0 && old < this.border.length) this.border[old].delete(i);
    if (old > 0) { const no = nats[old]; no.land -= 1; no.sx -= x; no.sy -= y; }
    om[i] = o;
    if (this.net_rec) this.net_dirty.push(i);
    if (this.luau_rec) { this.luau_dirty.push(i, o); }
    if (old > 0 && o > 0) nats[old].last_by = o;
    if (this.struct_at.size && this.struct_at.has(i)) this._struct_owner(i, old, o);
    if (o > 0 && old <= 0 && this.ruins.size && this.ruins.has(i)) this._claim_ruin(i, o); // (CUSTOM, owner 2026-12-22; game/map.gd _set_owner)
    if (o > 0 && this.fallout.length > i && this.fallout[i] === 1) {
      this.fallout[i] = 0; this.fallout_list.delete(i);
      if (this.luau_frec) this.luau_fdirty.push(i, 0);
    }
    if (o > 0) {
      const n = nats[o]; n.land += 1; const bb = n.bb;
      if (bb.w === 0 && bb.h === 0) n.bb = { x, y, w: 1, h: 1 };
      else if (x < bb.x || y < bb.y || x >= bb.x + bb.w || y >= bb.y + bb.h) {
        const x0 = Math.min(bb.x, x), y0 = Math.min(bb.y, y), x1 = Math.max(bb.x + bb.w, x + 1), y1 = Math.max(bb.y + bb.h, y + 1);
        n.bb = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
      n.sx += x; n.sy += y;
    }
    if (this.border.length === nats.length) {
      const lr = W * (H - 1); this._upd_border_fast(i);
      const nb = (t) => { const p = om[t]; if (p > 0) { if (o >= 0) { if (p !== o) this.border[p].set(t, true); else this._upd_border_fast(t); } else this._upd_border_fast(t); } };
      if (x > 0) nb(i - 1); if (x < W - 1) nb(i + 1); if (i >= W) nb(i - W); if (i < lr) nb(i + W);
    }
  }

  ownerHash() { return hashPackedInt32(this.owner_map); }
}
Object.assign(Match.prototype, hostProps);
