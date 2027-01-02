// Port of client/ui/ui_ctx.gd and client/game_state.gd for the web viewer: the UI's shared context (layout metrics, the
// Attack ratio, settings, sounds) and the GameState facade over the packets the viewer keeps (S_HELLO nations, S_NATIONS,
// S_MINE, S_STATE, S_LISTS, S_TEAMS, S_LOBBY and the territory). The viewer is always nation 1 in its own id space.
import { T, color, ownerUiColor, viewport, touchDevice } from "./theme.js";

export const PHASE_SPAWN = 0, PHASE_PLAYING = 1, PHASE_OVER = 2;
export const KIND_NATION = 0, KIND_TRIBE = 1, KIND_HUMAN = 2;
export const TICK_RATE = 10;
export const WIN_SHARE = 0.8; // SimRules.WIN_SHARE (upstream 0.8; owner 2026-12-17)
export const RATIO_STOPS = [0.10, 0.25, 0.35, 0.50, 0.75], DEFAULT_RATIO = 0.25;
export const STRUCT_NAMES = ["city", "port", "factory", "defense", "sam", "silo", "artillery", "airfield", "railgun", "bunker"];
export const STRUCT_TITLES = ["City", "Port", "Factory", "Defense Post", "SAM Launcher", "Missile Silo", "Artillery", "Airfield", "Railgun", "Bunker"];
// sim struct kind ids (LISTS structs k) -> the client's S_* (GameState.S_OF)
export const S_OF = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 10: 6, 14: 7, 15: 8, 17: 9 };
const NATION_TROOP_MULT = [0.5, 0.75, 1.0];
const TEAM_BASE = { Red: "#eb3333", Blue: "#2962ff", Yellow: "#e7b008", Green: "#41be52", Purple: "#9234ea", Orange: "#ff7f0e", Teal: "#06b6d4", Humans: "#2962ff", Nations: "#eb3333" }; // net/teams.gd BASE
const NUMBERED_PALETTE = ["#ff5d8f", "#00a896", "#8d99ae", "#bc6c25", "#7209b7", "#80b918", "#f72585", "#3a86ff", "#fb8500", "#2ec4b6", "#b5179e", "#9d4edd"]; // net/teams.gd NUMBERED_PALETTE

function lsGet(k, d) { try { const v = localStorage.getItem("fcui." + k); return v == null ? d : JSON.parse(v); } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem("fcui." + k, JSON.stringify(v)); } catch { /* private mode */ } }

/** the facade: the viewer fills `raw`, the UI reads through the methods */
export function createState() {
  const s = {
    raw: { nations: [], my: null, state: null, lobby: null, teams: null, structs: [], attacks: [], land: null, diff: 0, ranked: false, teamGame: false, hello: null, tickAt: 0, tick: 0 },
    local_owner: 1,
    _owners: [], _byId: new Map(), _ver: -1, _verSeen: -2,
    get tick() { return this.raw.state ? this.raw.state.tick | 0 : this.raw.tick | 0; },
    /** a smooth tick between packets (GameState.render_tick) */
    get render_tick() { const t = this.tick; const dt = Math.min(0.25, (performance.now() - (this.raw.tickAt || performance.now())) / 1000); return Math.min(t + 1, t + dt * TICK_RATE); },
    get phase() { const st = this.raw.state ? this.raw.state.state : "pick"; return st === "play" ? PHASE_PLAYING : st === "over" ? PHASE_OVER : PHASE_SPAWN; },
    get stateName() { return this.raw.state ? this.raw.state.state : "pick"; },
    get fallout_count() { return this.raw.state ? this.raw.state.fallout | 0 : 0; },
    get contestable() { return this.raw.state ? this.raw.state.land_total | 0 : 0; },
    get mirvs() { return this.raw.state ? this.raw.state.mirvs | 0 : 0; },
    get phase_ticks_left() { const st = this.raw.state; return st && st.state === "pick" ? Math.ceil(Math.max(st.deploy_t || 0, 0) * TICK_RATE) : 0; },
    time_limit_ticks: 0,
    inWaitingRoom() { const l = this.raw.lobby; return !!(l && l.on); },
    /** online with a room (any S_LOBBY seen: its "on" is only the waiting room): one shared spawn timer for everybody (game_state.gd spawn_seconds_left) */
    sharedSpawn() { const l = this.raw.lobby; return !!(l && "on" in l); },
    spawn_seconds_left() { const st = this.raw.state; if (!st || st.state !== "pick") return -1; if (this.inWaitingRoom()) return -1; /* (counts down against deployEnd, see hud_root state()) */ /* (the host's number arrives twice a second; between them it counts down here, main.gd) */
      if (!this.sharedSpawn()) { const o = this.get_owner(this.local_owner); if (!o || !o.spawned) return -1; } /* solo: the countdown runs once the capital is placed (game_state.gd) */ return this.raw.deployRun && this.raw.deployEnd != null ? Math.max((this.raw.deployEnd - performance.now()) / 1000, 0) : Math.max(st.deploy_t || 0, 0); },
    grace_seconds_left() { const st = this.raw.state; if (!st || st.state !== "play") return 0; return Math.max((st.peace || 0) - (st.elapsed || 0), 0); },
    bump() { this._ver++; },
    _refresh() {
      if (this._verSeen === this._ver && this._owners.length === this.raw.nations.length) return;
      this._verSeen = this._ver; this._owners = []; this._byId.clear();
      const land = this.raw.land;
      for (let i = 0; i < this.raw.nations.length; i++) {
        const n = this.raw.nations[i]; if (!n) continue; const id = i + 1;
        const tiles = land ? land[id] || 0 : 0; const kind = n.human || n.bot || id === 1 ? KIND_HUMAN : n.prot ? KIND_NATION : KIND_TRIBE;
        const cities = n.cities || 0;
        let cap = 2 * (Math.pow(Math.max(tiles, 0), 0.6) * 1000 + 50000) + cities * 250000;
        if (kind === KIND_TRIBE) cap /= 3; else if (kind === KIND_NATION) cap *= NATION_TROOP_MULT[Math.max(0, Math.min(2, this.raw.diff | 0))];
        const tm = this.teamOfRaw(id);
        const o = { id, name: n.name, color: color(n.color), hex: n.color, tiles, troops: n.troops || 0, gold: n.gold || 0, alive: n.alive !== false && (tiles > 0 || this.phase === PHASE_SPAWN || n.alive), max_troops: n.alive !== false ? cap : 0, kind, team: tm || 0, flag: n.flag || "", cflag: n.flag || "", skin: n.skin || "", human: !!n.human, spawned: true, traitor_until: this.raw.state && this.raw.state.traitor ? this.raw.state.traitor[id] || 0 : 0, label_tile: n.label_tile ?? -1, bonus: n.bonus || 0, reinfCd: n.reinfCd || 0, donCd: n.donCd || 0, donGcd: n.donGcd || 0, killer: n.killer || 0 };
        o.spawned = this.phase !== PHASE_SPAWN || tiles > 0; /* (placed = holds land: the "N / M placed" count read every other player as unplaced here, and as placed in the Godot client) */
        this._owners.push(o); this._byId.set(id, o);
      }
    },
    owners() { this._refresh(); return this._owners; },
    get_owner(id) { this._refresh(); return this._byId.get(id) || null; },
    owner_name(id) { const n = this.raw.nations[id - 1]; return n ? n.name : ""; },
    owner_color(id) { const n = this.raw.nations[id - 1]; return n ? color(n.color) : T.TEXT_3; },
    tile_owner(tile) { return this.raw.owner ? this.raw.owner[tile] || 0 : 0; },
    has_fallout(tile) { return this.raw.fall ? !!this.raw.fall[tile] : false; },
    // diplomacy (S_STATE: alliance keys min*4096+max, request keys from*1024+to, renewal bits)
    has_alliance(a, b) { const al = this.raw.state && this.raw.state.allies; if (!al || a === b) return false; return al[Math.min(a, b) * 4096 + Math.max(a, b)] != null; },
    alliance_info(a, b) { const al = this.raw.state && this.raw.state.allies; if (!al) return null; const k = Math.min(a, b) * 4096 + Math.max(a, b); if (al[k] == null) return null; const ex = (this.raw.state.ext || {})[k] || 0; return { until: al[k], asked_lo: !!(ex & 1), asked_hi: !!(ex & 2), renew_a: a < b ? !!(ex & 1) : !!(ex & 2), renew_b: a < b ? !!(ex & 2) : !!(ex & 1), get me_asked() { return this.renew_a; }, get other_asked() { return this.renew_b; } }; },
    are_allies(a, b) { return this.same_team(a, b) || this.has_alliance(a, b); },
    has_request(a, b) { const rq = this.raw.state && this.raw.state.reqs; return !!(rq && rq[a * 1024 + b] != null); },
    request_at(a, b) { const rq = this.raw.state && this.raw.state.reqs; return rq ? rq[a * 1024 + b] : null; },
    is_traitor(id) { const tr = this.raw.state && this.raw.state.traitor; return !!(tr && tr[id] > this.tick); },
    traitor_left(id) { const tr = this.raw.state && this.raw.state.traitor; return tr && tr[id] > this.tick ? (tr[id] - this.tick) / TICK_RATE : 0; },
    shield_left(id) { const sh = this.raw.state && this.raw.state.shields; return sh && sh[id] > this.tick ? (sh[id] - this.tick) / TICK_RATE : 0; },
    /** false in a match with no capitals (solo toggle off, or an online room started with NO_CAPITALS): HELLO capital_resume */
    capitals_on() { const h = this.raw.hello; return !h || h.capital_resume !== false; },
    capitals() { return (this.raw.state && this.raw.state.capitals) || {}; },
    capital_of(id) { const c = this.capitals()[id]; return c || null; },
    is_capital_tile(tile) { for (const c of Object.values(this.capitals())) if (c.tile === tile) return true; return false; },
    // teams (S_TEAMS {names, me_team, teams: {id: team}})
    teamOfRaw(id) { const t = this.raw.teams; if (!t || !t.teams) return 0; return t.teams[id] ?? t.teams[String(id)] ?? 0; },
    is_team_game() { return !!(this.raw.teams && this.raw.teams.teams); },
    team_of(id) { return this.teamOfRaw(id); },
    same_team(a, b) { if (!this.is_team_game()) return false; const x = this.team_of(a); return x !== 0 && x === this.team_of(b); },
    team_name(t) { const tt = this.raw.teams; if (!tt) return ""; const n = tt.names && tt.names[t - 1]; /* CUSTOM: was names[t] ?? names[t - 1], which read team 1 as the second team's name (client/game_state.gd team_name: names[team - 1]) */ return n != null ? String(n) : "Team " + t; },
    team_color(t) { const n = this.team_name(t), base = TEAM_BASE[n]; return color(base || NUMBERED_PALETTE[((t - 1) * 7) % NUMBERED_PALETTE.length]); }, // (net/teams.gd color(): the named teams' base colours, else the numbered palette; the Godot client reads the same table)
    team_ranking() { const by = new Map(); for (const o of this.owners()) { if (!o.team || !o.alive) continue; const r = by.get(o.team) || { team: o.team, tiles: 0, members: 0 }; r.tiles += o.tiles; r.members++; by.set(o.team, r); } return [...by.values()].sort((a, b) => b.tiles - a.tiles || a.team - b.team); },
    land_share(id) { const o = this.get_owner(id); return o ? o.tiles / Math.max(this.contestable, 1) : 0; },
    ranking() { return this.owners().filter((o) => o.alive && o.tiles > 0).sort((a, b) => b.tiles - a.tiles || a.id - b.id); },
    structures() { return this.raw.structs; },
    attacks() { return this.raw.attacks; },
    income(id) { const o = this.get_owner(id); if (!o || !o.tiles) return 0; return Math.floor((o.kind === KIND_TRIBE ? 50 : 100) * 10 + (o.bonus || 0)); },
    troop_growth(id) { const o = this.get_owner(id); if (!o || !o.alive || !o.tiles) return 0; const cap = o.max_troops, tr = o.troops; if (tr > cap) return (cap - tr) * TICK_RATE; let add = (10 + Math.pow(Math.max(tr, 0), 0.73) / 4) * (1 - tr / Math.max(cap, 1)); if (o.kind === KIND_TRIBE) add *= 0.5; return (Math.min(tr + add, cap) - tr) * TICK_RATE; },
    // the map and borders (client/borders.gd, the parts the UI reads): map = createMapInfo, raw.owner = the territory's owner array
    map: null,
    get W() { return this.map ? this.map.W : 0; },
    _bScan: -1e9, _nbr: new Set(), _coast: false,
    /** one pass over the local player's tiles at most every 0.4 s: the owners they touch (0 = unclaimed land) and whether any is coastal */
    neighbour_ids() { this._borders(); return [...(this._nbr || [])].filter((x) => x > 0); },
    has_coast() { this._borders(); return !!this._coast; },
    _borders() {
      const now = performance.now(); if (now - this._bScan < 400) return; this._bScan = now;
      const own = this.raw.owner, m = this.map; this._nbr = new Set(); this._coast = false; if (!own || !m) return;
      const W = m.W, H = m.H, me = this.local_owner, nbr = this._nbr, bx = this.raw.myBox; // (only the rows and columns my land spans, from the last land count: a whole-map scan took 10s of ms on a slow core)
      const x0 = bx ? Math.max(0, bx[0] - 2) : 0, y0 = bx ? Math.max(0, bx[1] - 2) : 0, x1 = bx ? Math.min(W - 1, bx[2] + 2) : W - 1, y1 = bx ? Math.min(H - 1, bx[3] + 2) : H - 1;
      for (let y = y0; y <= y1; y++) for (let x = x0, t = y * W + x0; x <= x1; x++, t++) {
        if (own[t] !== me) continue;
        if (!this._coast && m.is_coastal(t)) this._coast = true;
        let o;
        if (x > 0 && (o = own[t - 1]) !== me && m.is_land(t - 1)) nbr.add(o);
        if (x < W - 1 && (o = own[t + 1]) !== me && m.is_land(t + 1)) nbr.add(o);
        if (y > 0 && (o = own[t - W]) !== me && m.is_land(t - W)) nbr.add(o);
        if (y < H - 1 && (o = own[t + W]) !== me && m.is_land(t + W)) nbr.add(o);
      }
      this.raw.myCoast = this._coast;
    },
    /** does a's land touch b's (b 0 = unclaimed land)? exact for the local player, else a scan of a's border */
    borders_owner(a, b) {
      if (a === this.local_owner) { this._borders(); return this._nbr.has(b); }
      const own = this.raw.owner, m = this.map; if (!own || !m) return false; const W = m.W, H = m.H;
      for (let t = 0; t < own.length; t++) { if (own[t] !== a) continue; const x = t % W;
        if ((x > 0 && own[t - 1] === b && m.is_land(t - 1)) || (x < W - 1 && own[t + 1] === b && m.is_land(t + 1)) || (t >= W && own[t - W] === b && m.is_land(t - W)) || (t < (H - 1) * W && own[t + W] === b && m.is_land(t + W))) return true; }
      return false;
    },
    /** is `tile` next to a tile of `a`? */
    borders_tile(a, tile) {
      const own = this.raw.owner, m = this.map; if (!own || !m || tile < 0) return false; const W = m.W, H = m.H, x = tile % W;
      return (x > 0 && own[tile - 1] === a) || (x < W - 1 && own[tile + 1] === a) || (tile >= W && own[tile - W] === a) || (tile < (H - 1) * W && own[tile + W] === a);
    },
    /** BorderTracker._touches: does the land region of `tile`'s owner around it touch the local player? 1 yes, 0 no, -1 past 3000 tiles */
    region_touches_me(tile) {
      const own = this.raw.owner, m = this.map; if (!own || !m || tile < 0 || !m.is_land(tile)) return 0;
      const W = m.W, H = m.H, me = this.local_owner, who = own[tile], seen = new Set([tile]), q = [tile];
      for (let i = 0; i < q.length; i++) {
        if (seen.size > 3000) return -1; const t = q[i], x = t % W;
        for (const n of [x > 0 ? t - 1 : -1, x < W - 1 ? t + 1 : -1, t >= W ? t - W : -1, t < (H - 1) * W ? t + W : -1]) {
          if (n < 0 || !m.is_land(n)) continue; const o = own[n]; if (o === me) return 1;
          if (o === who && !seen.has(n)) { seen.add(n); q.push(n); }
        }
      }
      return 0;
    },
    struct_level_sum(id, k) { let n = 0; for (const st of this.raw.structs) if (st.o === id && (S_OF[st.k] ?? -1) === k) n += st.level || 1; return n; },
  };
  return s;
}

/** the UI context: what every HUD part reads (UICtx) */
export function createCtx(state, hooks = {}) {
  const ctx = {
    state, hooks, vp: viewport(), insets: { x: 0, y: 0, z: 0, w: 0 }, compact: false, touch: touchDevice, touch_device: touchDevice, wide: true,
    reserved_top_left: { x: 0, y: 0, w: 420, h: 58, get end() { return { x: this.x + this.w, y: this.y + this.h }; } },
    ratio: lsGet("ratio", DEFAULT_RATIO), ratio_max: 1, play_start_tick: -1, alive_from_tick: NaN, settings: lsGet("settings", {}),
    listeners: {},
    on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    emit(ev, ...a) { for (const f of this.listeners[ev] || []) f(...a); },
    me() { return state.local_owner; },
    my() { return state.get_owner(state.local_owner); },
    in_match() { return !!state.raw.hello; },
    capitals_on() { return state.capitals_on(); }, // (the spawn overlay and the click hint ask the ctx; the answer is the state's, from HELLO capital_resume)
    alive_player() { const o = this.my(); return !!o && o.alive && this.in_match(); },
    needs_spawn() { const o = this.my(); return !!o && this.in_match() && !o.spawned && (state.phase === PHASE_SPAWN); },
    leader() { let best = null; for (const o of state.owners()) if (o.alive && o.tiles > 0 && (!best || o.tiles > best.tiles || (o.tiles === best.tiles && o.id < best.id))) best = o; return best; },
    rank_of(id) { const m = state.get_owner(id); if (!m || !m.alive || !m.tiles) return 0; let r = 1; for (const o of state.owners()) if (o.id !== m.id && o.alive && o.tiles > 0 && (o.tiles > m.tiles || (o.tiles === m.tiles && o.id < m.id))) r++; return r; },
    render_tick() { return Math.max(state.render_tick, state.tick); },
    match_seconds() { if (this.play_start_tick < 0) return 0; return Math.max(0, (this.render_tick() - this.play_start_tick) / TICK_RATE); },
    alive_seconds() { if (this.play_start_tick < 0 || !this.alive_player()) return 0; const now = this.render_tick(); if (isNaN(this.alive_from_tick)) this.alive_from_tick = now; return Math.max(0, (now - this.alive_from_tick) / TICK_RATE); },
    win_share(id) { const o = state.get_owner(id); if (!o) return 0; return o.tiles / Math.max(state.contestable - state.fallout_count, 1); },
    team_share(t, tiles = -1) { if (!t) return 0; if (tiles < 0) { tiles = 0; for (const r of state.team_ranking()) if (r.team === t) tiles = r.tiles; } return tiles / Math.max(state.contestable - state.fallout_count, 1); },
    team_label(t) { const n = state.team_name(t); if (!n) return ""; if (n.startsWith("Team ") || n === "Humans" || n === "Nations") return n; return n + " team"; },
    relation(id) { if (!id) return ""; if (id === this.me()) return "You"; if (state.same_team(this.me(), id)) return "Teammate"; if (state.has_alliance(this.me(), id)) return "Ally"; if (state.is_traitor(id)) return "Traitor"; if (this.at_war(id)) return "At war"; return "Neutral"; },
    relation_color(rel) { return ({ You: T.AMBER, Teammate: T.CYAN, Ally: T.GREEN, Traitor: T.RED, "At war": T.ORANGE })[rel] || T.TEXT_2; },
    at_war(id) { for (const a of state.attacks()) if (a.t === id) return true; for (const a of state.raw.incoming || []) if (a.a === id) return true; return false; },
    kind_title(k) { return k === KIND_HUMAN ? "Player" : k === KIND_NATION ? "Nation" : "Tribe"; },
    place_top(w, y) { const margin = 8, left = (this.vp.x - w) * 0.5, res = this.reserved_top_left; if (y >= res.end.y || left >= res.end.x + margin) return [0, y]; const dx = res.end.x + margin - left; if (left + dx + w <= this.vp.x - this.insets.z - margin) return [dx, y]; return [0, res.end.y + 4]; },
    // the Attack ratio (UICtx.set_ratio / step_ratio)
    set_ratio(r) { this.ratio = Math.max(0.01, Math.min(this.ratio_max, r)); lsSet("ratio", this.ratio); this.emit("ratio", this.ratio); },
    step_ratio(dir) { this.set_ratio(Math.max(0.01, Math.min(1, Math.round((this.ratio + dir * 0.05) * 100) / 100))); },
    troops_for_ratio() { const o = this.my(); return o ? o.troops * this.ratio : 0; },
    setting(k, d = null) { return k in this.settings ? this.settings[k] : d; },
    set_setting(k, v) { this.settings[k] = v; lsSet("settings", this.settings); },
    sfx(id, db = 0) { if (hooks.sfx) hooks.sfx(id, db); },
    send(intent) { if (hooks.send) hooks.send(intent); },
    music_enabled() { return hooks.musicOn ? hooks.musicOn() : true; },
    pops_enabled() { return this.setting("pops", true); },
    owner_ui_color: ownerUiColor,
    // layout helpers (UICtx): logical px inside the scaled #ui root
    airship_bar: { x: 0, y: 0, w: 350, h: 58, get end() { return { x: this.x + this.w, y: this.y + this.h }; } },
    ui_scale: 1, ui_root: null, tooltip: null, icbm: lsGet("icbm", false),
    set_icbm(on) { this.icbm = !!on; lsSet("icbm", this.icbm); this.emit("icbm", this.icbm); }, // (sent with each nuke intent: {type: "nuke", icbm})
    to_ui(cx, cy) { const r = this.ui_root ? this.ui_root.getBoundingClientRect() : { left: 0, top: 0 }; return [(cx - r.left) / this.ui_scale, (cy - r.top) / this.ui_scale]; },
    rect_of(el) { const r = el.getBoundingClientRect(), [x, y] = this.to_ui(r.left, r.top); return { x, y, w: r.width / this.ui_scale, h: r.height / this.ui_scale }; },
    _mouse: [0, 0], mouse_pos() { return this._mouse; },
    clear_rect() { let top = Math.max(this.insets.y, this.airship_bar.end.y); if (this.compact) top = Math.max(top, this.reserved_top_left.end.y); return { x: this.insets.x, y: top, w: this.vp.x - this.insets.x - this.insets.z, h: this.vp.y - top - this.insets.w }; },
    /** the tile's centre in logical px, or [-1, -1] off the view (hooks.tileScreen gives CSS px) */
    tile_screen_pos(t) { if (t == null || t < 0 || !hooks.tileScreen) return [-1, -1]; const p = hooks.tileScreen(t); if (!p || p[0] < 0) return [-1, -1]; return this.to_ui(p[0], p[1]); },
    show_hint(anchor, spec, force = false) { if (this.tooltip && (force || !this.touch)) this.tooltip.show_anchor(spec, anchor); },
    hide_hint(anchor = null) { const tt = this.tooltip; if (!tt || !tt.is_shown()) return; if (!anchor || tt.anchor_is(anchor)) tt.hide(); },
    terrain_title(t) {
      if (t == null || t < 0) return ""; if (state.has_fallout && state.has_fallout(t)) return "Fallout";
      const m = state.map; if (!m) return ""; const c = m.terrain(t);
      return c === 0 ? (m.is_lake && m.is_lake(t) ? "Lake" : "Ocean") : c === 1 ? "Plains" : c === 2 ? "Highland" : c === 3 ? "Mountains" : "";
    },
  };
  if (typeof window !== "undefined") window.addEventListener("pointermove", (e) => { ctx._mouse = ctx.to_ui(e.clientX, e.clientY); }, { passive: true });
  return ctx;
}
