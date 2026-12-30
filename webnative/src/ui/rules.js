// Port of client/ui/ui_rules.gd (UIRules.luau): the interface's game knowledge: the build / nuke catalogue, costs, what a
// click on a tile would do, the radial menu's contents, bulk rings and placement checks. Hints only: the server checks
// every order. Map facts come from the terrain codes (0 water, 1 plains, 2 highland, 3 mountain) and the owner array.
import { fmtCost, fmtNum, fmtTime, fmtTroops, commas } from "./theme.js";
import { LEVEL_CAP } from "../sim/rules.js"; // CUSTOM: level cap 999 (sim/rules.gd LEVEL_CAP)
import { PHASE_SPAWN, PHASE_PLAYING, TICK_RATE, STRUCT_TITLES, S_OF } from "./ctx.js";

export const BUILD_KINDS = ["city", "port", "factory", "defense", "sam", "silo", "warship"];
export const NUKE_KINDS = ["atom", "hydrogen", "mirv"];
export const ACTIONS = ["city", "port", "factory", "defense", "sam", "silo", "warship", "atom", "hydrogen", "mirv"];
export const HOTKEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
export const ARSENAL_HOTKEYS = ["Z", "X", "C", "V", "B", "N", "M", "F", "G"]; // CUSTOM (owner 2026-12-30, "some keybinds don't work"): nine slotted items (every arsenal item but Reinforce, which is R), the last two had no key
export const ARSENAL_BUILD = ["artillery", "airfield", "railgun", "bunker"];
export const ARSENAL_NUKES = ["mega", "mrv", "airstrike", "slug", "emp"];
export const ARSENAL = ["artillery", "airfield", "railgun", "bunker", "mega", "mrv", "airstrike", "slug", "emp", "reinforce"];
export const TITLES = { city: "City", port: "Port", factory: "Factory", defense: "Defense Post", sam: "SAM Launcher", silo: "Missile Silo", warship: "Warship", atom: "Atom Bomb", hydrogen: "Hydrogen Bomb", mirv: "MIRV", artillery: "Artillery", airfield: "Airfield", railgun: "Railgun", bunker: "Bunker", emp: "EMP", mega: "Mega Nuke", mrv: "MRV", airstrike: "Air Strike", slug: "Railgun Shot", reinforce: "Reinforcements" };
export const SHORT = { city: "City", port: "Port", factory: "Factory", defense: "Defense", sam: "SAM", silo: "Silo", warship: "Warship", atom: "Atom", hydrogen: "H-Bomb", mirv: "MIRV", artillery: "Artillery", airfield: "Airfield", railgun: "Railgun", bunker: "Bunker", emp: "EMP", mega: "Mega", mrv: "MRV", airstrike: "Strike", slug: "Slug", reinforce: "Troops" };
const BLURBS = {
  city: "Raises your troop cap by {city}. Your free capital keeps the next City at its base price.",
  port: "Coastal. Sends trade ships for gold and builds warships.",
  factory: "Road hub. Trucks pay gold at every stop they pass.",
  defense: "Land within {def_r} tiles costs attackers {def_mag}x the troops and {def_cost}x the time. Each level widens it.",
  sam: "Shoots down bombs aimed within {sam_r} tiles. It can hit MIRV warheads, but not the carrier.",
  silo: "Required to launch nuclear weapons.",
  warship: "Patrols where you send it: sinks transports, then warships, and captures trade ships. Heals at your ports.",
  atom: "Small blast that wipes troops and structures, leaving fallout.",
  hydrogen: "Massive blast that leaves fallout. A capital shield absorbs one blast.",
  mirv: "Splits into up to {mirv_n} warheads. SAMs can shoot down the warheads, not the carrier. One MIRV can break a capital shield and destroy the capital. Not to be confused with MRV.",
  artillery: "Shells enemy troops and structures within {art_r} tiles. Capital cities survive. Each level fires faster.",
  airfield: "Flies Air Strikes on any spot within {air_r} tiles. Rearms in {air_s} s. Each level holds one more.",
  railgun: "Fires at any spot on the map. Reloads in {rail_s} s. Each level holds one more shot.",
  bunker: "Structures within {bunker_r} tiles shrug off an EMP. It must be finished and working when the pulse lands.",
  emp: "Kills nobody and takes no land: ports, factories, SAMs, silos, airfields, railguns and batteries in {emp_r} tiles go dark for {emp_s} s. Only SAMs of level 2 or more can shoot it down, and not for 10 s after one shot down another bomb.",
  mega: "Twice an Atom Bomb's radius: four times the ground, gone.",
  mrv: "An Atom Bomb with {mrv_lo} to {mrv_hi} warheads that come down around it. Not to be confused with MIRV.",
  airstrike: "Hits troops and structures in a {air_blast}-tile circle. SAMs cannot intercept it. Capital cities survive.",
  slug: "Takes a level off structures it hits. Capital cities are immune.",
  reinforce: "Brings a fifth of your troop cap at once. Ready again every {rein_s} s.",
};
// sim/rules.gd constants the UI reads (native maps: k_lin 1)
export const R = {
  CITY_TROOPS: 250000, DEFENSE_POST_MAG: 4.5, DEFENSE_POST_COST: 3, MIRV_WARHEADS: 350, ARTILLERY_RANGE_FULL: 112.5, AIRFIELD_RANGE_FULL: 390,
  RELOAD_TICKS: [0, 0, 0, 0, 90, 90, 0, 300, 250, 0], BUNKER_RADIUS_FULL: 30, EMP_SECS: 30, MRV_MIN: 4, MRV_MAX: 6,
  REINFORCE_COST: 100000, REINFORCE_FRACTION: 0.2, REINFORCE_COOLDOWN_TICKS: 300, MAX_BOATS_PLAYER: 10, SILO_COOLDOWN_TICKS: 90,
  NUKE_COST: [750000, 5000000, 25000000, 0, 2500000, 3750000, 0, 0, 0, 1500000], MIRV_COST_STEP: 15000000,
  NUKE_INNER_FULL: [12, 80, 0, 12, 24, 12, 0, 0, 0, 0], NUKE_OUTER_FULL: [30, 100, 0, 18, 60, 30, 3.75, 37.5, 12.5, 60],
  TRAITOR_TICKS: 450, TRAITOR_ATTACK_MULT: 0.35, ALLY_REQUEST_COOLDOWN_TICKS: 300, ALLIANCE_TICKS: 3000, ALLIANCE_EXTEND_WINDOW_TICKS: 300,
  GOLD_DONATE_MIN: 1000, DEFENSE_RANGE: 30, BUILD_TICKS: [20, 50, 20, 50, 300, 100, 80, 100, 150],
};
export const NUKE_NAMES = ["atom", "hydrogen", "mirv", "warhead", "mega", "mrv", "shell", "airstrike", "slug", "emp"];
// the game's build ids (RWGameState.BUILD_ID) and the server's struct kind ids
export const BUILD_ID = { city: 0, port: 1, factory: 2, defense: 3, sam: 4, silo: 5, warship: 6, atom: 7, hydrogen: 8, mirv: 9, artillery: 10, mega: 11, mrv: 12, reinforce: 13, airfield: 14, railgun: 15, airstrike: 14, slug: 15, bunker: 17, emp: 18 };
export const STRUCT_KIND = { city: 0, port: 1, factory: 2, defense: 3, sam: 4, silo: 5, artillery: 6, airfield: 7, railgun: 8, bunker: 9 };
export const UPGRADABLE = ["city", "port", "factory", "defense", "sam", "silo", "artillery", "airfield", "railgun", "bunker"];
export const STRUCTURE_BULK_STEPS = [5, 10], NUKE_BULK_STEPS = [2, 5], MAX_BULK = 50;
const S_AIRFIELD = 7, S_RAILGUN = 8, S_SILO = 5, S_PORT = 1;
const N_AIRSTRIKE = 7, N_SLUG = 8;
export const defenseRangeMult = (lv) => (lv <= 1 ? 1 : (150 - 480 / (lv + 5)) / 70);
export const samRange = (lv) => 150 - 480 / (Math.max(lv, 1) + 5);
export const reinforceTroops = (troops, cap) => Math.max(0, Math.min(Math.floor(cap * R.REINFORCE_FRACTION), Math.floor(cap) - Math.floor(troops)));
export function buildCost(kind, n) {
  n = Math.max(n, 0);
  switch (kind) {
    case "city": case "port": case "factory": return Math.min(1e6, 125000 * 2 ** Math.min(n, 4));
    case "defense": return Math.min(250000, 50000 * (n + 1));
    case "sam": return Math.min(2250000, 1125000 * (n + 1));
    case "silo": return 1e6;
    case "warship": return Math.min(1e6, 250000 * (n + 1));
    case "artillery": return Math.min(750000, 150000 * (n + 1));
    case "airfield": return Math.min(1.5e6, 500000 * (n + 1));
    case "railgun": return Math.min(7.5e6, 2500000 * (n + 1));
    case "bunker": return Math.min(1.5e6, 500000 * (n + 1));
  }
  return -1;
}
export const isNuke = (k) => ["atom", "hydrogen", "mirv", "mega", "mrv", "airstrike", "slug", "emp"].includes(k);
export const isStrike = (k) => k === "airstrike" || k === "slug";
export const launcher = (k) => (k === "airstrike" ? S_AIRFIELD : k === "slug" ? S_RAILGUN : S_SILO);
export const troopRateRising = (rate, last) => isNaN(last) || rate >= last;
export const troopRateText = (perSecond) => "+" + fmtTroops(Math.max(perSecond, 0)) + "/s";
import { ARSENAL_ITEMS, arsenalItem } from "./arsenal_data.js";
export { ARSENAL_ITEMS, arsenalItem };

/** map facts from the terrain codes, plus the owner array for borders (client/borders.gd, the parts the UI needs) */
export function createMapInfo(codes, W, H, kLin = 1) {
  const land = (t) => codes[t] > 0;
  const coastal = (t) => { if (!land(t)) return false; const x = t % W, y = (t / W) | 0; return (x > 0 && !codes[t - 1]) || (x < W - 1 && !codes[t + 1]) || (y > 0 && !codes[t - W]) || (y < H - 1 && !codes[t + W]); };
  return { W, H, k_lin: kLin || 1, is_land: land, is_water: (t) => codes[t] === 0, is_coastal: coastal, is_contestable: land, terrain: (t) => codes[t] };
}

export function createRules(ctx) {
  const s = ctx.state;
  let pc = { tile: -1, at: 0, tick: -1, ratio: -1, res: null }, mineCache = null;
  const map = () => s.map;
  const kl = () => Math.max((map() && map().k_lin) || 1, 0.01);
  const me = () => ctx.me();
  const rules = {
    TITLES, SHORT,
    blurb(kind) {
      const v = { city: fmtTroops(R.CITY_TROOPS), def_r: String(Math.round(R.DEFENSE_RANGE)), def_mag: String(R.DEFENSE_POST_MAG).replace(/\.0$/, ""), def_cost: String(Math.round(R.DEFENSE_POST_COST)), sam_r: String(Math.round(samRange(1))), mirv_n: String(R.MIRV_WARHEADS), art_r: String(Math.round(R.ARTILLERY_RANGE_FULL)), air_r: String(Math.round(R.AIRFIELD_RANGE_FULL)), air_s: String(R.RELOAD_TICKS[S_AIRFIELD] / TICK_RATE), rail_s: String(R.RELOAD_TICKS[S_RAILGUN] / TICK_RATE), air_blast: String(Math.round(R.NUKE_OUTER_FULL[N_AIRSTRIKE])), bunker_r: String(Math.round(R.BUNKER_RADIUS_FULL)), emp_r: String(Math.round(R.NUKE_OUTER_FULL[9])), emp_s: String(Math.round(R.EMP_SECS)), mrv_lo: String(R.MRV_MIN), mrv_hi: String(R.MRV_MAX), rein_s: String(R.REINFORCE_COOLDOWN_TICKS / TICK_RATE) };
      return (BLURBS[kind] || "").replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
    },
    arsenal_locked(kind) { const it = arsenalItem(kind); if (!it) return false; return !(ctx.hooks.hasUnlock ? ctx.hooks.hasUnlock(it.key) : false); },
    nuke_radii(kind) { const k = NUKE_NAMES.indexOf(kind); if (k < 0) return [0, 0]; const d = kl(); return [R.NUKE_INNER_FULL[k] / d, R.NUKE_OUTER_FULL[k] / d]; },
    nuke_radius(kind) { return Math.round(rules.nuke_radii(kind)[1]); },
    blast_text(kind) { const r = rules.nuke_radii(kind); if (kind === "mirv") return `Up to ${R.MIRV_WARHEADS} warheads across the target nation`; return r[0] > 0 ? `${Math.round(r[1])} tiles (${Math.round(r[0])} wiped out)` : `${Math.round(r[1])} tiles`; },
    // the local player's structures by kind: level sums, finished / building counts, soonest finish, the list
    _mine() {
      const cnt = s.structures().length, t = s.tick;
      if (mineCache && mineCache.tick === t && mineCache.cnt === cnt) return mineCache;
      const m = { tick: t, cnt, count: Array(10).fill(0), level: Array(10).fill(0), act: Array(10).fill(0), building: Array(10).fill(0), soonest: Array(10).fill(Infinity), list: Array.from({ length: 10 }, () => []) };
      for (const st of s.structures()) {
        const k = S_OF[st.k]; if (st.o !== me() || k == null) continue;
        m.count[k]++; m.level[k] += st.level || 1;
        if ((st.bt || 0) > 0) { m.building[k]++; m.soonest[k] = Math.min(m.soonest[k], st.bt); } else m.act[k]++;
        m.list[k].push(st);
      }
      return (mineCache = m);
    },
    struct_count(k) { return k >= 0 && k < 10 ? rules._mine().count[k] : 0; },
    transports() { return (s.raw.units && s.raw.units.boats ? s.raw.units.boats.filter((b) => b.a === me()).length : 0); },
    warships() { return (s.raw.units && s.raw.units.warships ? s.raw.units.warships.filter((w) => w.o === me()).length : 0); },
    owned(kind) {
      if (!me()) return 0;
      if (kind === "warship") return rules.warships();
      if (kind === "mirv") return s.mirvs;
      if (isNuke(kind) || kind === "reinforce") return 0;
      const kinds = kind === "port" || kind === "factory" ? [S_PORT, 2] : [STRUCT_KIND[kind]];
      let n = 0; for (const k of kinds) n += k >= 0 && k < 10 ? rules._mine().level[k] : 0; return n; // (the level sum: sim/host.js owned() prices by it, so a level-100 city shows x100 and the next one costs for 100; it counted structures)
    },
    cost(kind) {
      if (kind === "reinforce") return R.REINFORCE_COST;
      if (isStrike(kind)) return 0;
      if (isNuke(kind)) { const nk = NUKE_NAMES.indexOf(kind); let c = R.NUKE_COST[nk] + (kind === "mirv" ? R.MIRV_COST_STEP * s.mirvs : 0); if (ctx.icbm) c *= 1.1; if (s.is_traitor(me())) c *= kind === "emp" ? 0.8 : 0.85; return c; }
      let n = rules.owned(kind);
      if (kind === "city" && s.capital_of(me())) n = Math.max(0, n - 1); // the free capital is not on the price curve
      return buildCost(kind, n);
    },
    ready_launchers(kind) {
      const cd = R.RELOAD_TICKS[kind] || 0; let n = 0, soonest = Infinity;
      for (const st of rules._mine().list[kind] || []) {
        if ((st.bt || 0) > 0) continue; let busy = 0, first = Infinity;
        for (const t of st.shots || []) if (t + cd > s.tick) { busy++; first = Math.min(first, t + cd - s.tick); }
        const free = Math.max(0, (st.level || 1) - busy); n += free; if (!free) soonest = Math.min(soonest, first);
      }
      return [n, n === 0 && soonest < Infinity ? soonest / TICK_RATE : 0];
    },
    active_structs(kind) { const m = rules._mine(); return [m.act[kind], m.building[kind], m.building[kind] > 0 ? m.soonest[kind] : 0]; },
    ready_missiles() { return rules.ready_launchers(S_SILO)[0]; },
    availability(kind) {
      const c = rules.cost(kind), out = { ok: false, locked: false, reason: "", cost: c, arsenal: null }, o = ctx.my();
      if (rules.arsenal_locked(kind)) { const it = arsenalItem(kind); out.reason = "Unlock " + it.title + " in the Arsenal"; out.locked = true; out.arsenal = it.key; return out; }
      if (!o || !ctx.in_match()) { out.reason = "Join a match first"; out.locked = true; return out; }
      if (!o.spawned) { out.reason = "Place your capital first"; out.locked = true; return out; }
      if (!o.alive) { out.reason = "You have been eliminated"; out.locked = true; return out; }
      if (s.phase !== PHASE_PLAYING) { out.reason = "Available once the match begins"; out.locked = true; return out; }
      if (isNuke(kind)) {
        const lk = launcher(kind), title = STRUCT_TITLES[lk];
        if (rules.struct_count(lk) === 0) { out.reason = "Requires " + (lk === S_AIRFIELD ? "an " : "a ") + title; out.locked = true; return out; }
        const a = rules.active_structs(lk);
        if (a[0] === 0) { out.reason = (lk === S_SILO ? "Silo" : title) + " under construction · ready in " + fmtTime(Math.ceil(a[2])); out.locked = true; return out; }
        if (isStrike(kind)) { const rl = rules.ready_launchers(lk); if (rl[0] === 0) { out.reason = `${lk === S_AIRFIELD ? "Airfield rearming" : "Railgun reloading"} · ready in ${fmtTime(Math.ceil(rl[1]))}`; return out; } }
      }
      if (kind === "reinforce") {
        const wait = o.reinfCd || 0; if (wait > 0) { out.reason = "Ready in " + fmtTime(Math.ceil(wait)); return out; }
        if (reinforceTroops(o.troops, o.max_troops) <= 0) { out.reason = "Your army is at its cap"; return out; }
      }
      if (kind === "port" && !s.raw.myCoast) { out.reason = "Requires a coastline"; out.locked = true; return out; }
      if (kind === "warship" && rules.struct_count(S_PORT) === 0) { out.reason = "Requires a Port"; out.locked = true; return out; }
      if (kind === "warship") { const ap = rules.active_structs(S_PORT); if (ap[0] === 0) { out.reason = "Port under construction · ready in " + fmtTime(Math.ceil(ap[2])); out.locked = true; return out; } }
      if (c < 0) { out.reason = "Unavailable"; out.locked = true; return out; }
      if (o.gold < c) { out.reason = "Need " + fmtNum(c - o.gold) + " more gold"; return out; }
      out.ok = true; return out;
    },
    bulk_cost(kind, amount) {
      if (isNuke(kind)) { const per = rules.cost(kind); if (kind === "mirv") return per * amount + R.MIRV_COST_STEP * (ctx.icbm ? 1.1 : 1) * amount * (amount - 1) / 2; return per * amount; }
      const count = rules.owned(kind); let total = 0; for (let i = 0; i < amount; i++) total += buildCost(kind, count + i); return total;
    },
    bulk_max(kind) { const o = ctx.my(), gold = o ? o.gold : 0; let cap = MAX_BULK; if (isNuke(kind)) cap = Math.min(cap, rules.ready_missiles()); let most = 0; for (let n = 1; n <= cap; n++) { if (rules.bulk_cost(kind, n) > gold) break; most = n; } return most; },
    bulk_ring(prefix, kind) {
      const most = rules.bulk_max(kind); if (most <= 1) return [];
      const nuke = isNuke(kind), steps = nuke ? NUKE_BULK_STEPS : STRUCTURE_BULK_STEPS, loaded = nuke ? rules.ready_missiles() : 1 << 30;
      return [1, steps[0], steps[1], most].map((n) => { const c = rules.bulk_cost(kind, n), ok = n <= most; return { id: `${prefix}:${kind}:${n}`, label: `×${n} · ${fmtCost(c)}`, icon: kind, ok, reason: ok ? "" : nuke && n > loaded ? `Only ${loaded} missile${loaded === 1 ? "" : "s"} loaded` : "Not enough gold", danger: nuke, cost: c }; });
    },
    structure_at(tile, radius = 1) {
      const W = map().W, x = tile % W, y = (tile / W) | 0; let best = null, bd = Infinity;
      for (const st of s.structures()) { const dx = (st.tile % W) - x, dy = ((st.tile / W) | 0) - y, d = dx * dx + dy * dy; if (d <= radius * radius && d < bd) { bd = d; best = st; } }
      return best;
    },
    in_reach(skind, nkind, tile) {
      const W = map().W, cd = R.RELOAD_TICKS[skind];
      for (const st of rules._mine().list[skind] || []) {
        if ((st.bt || 0) > 0) continue; let busy = 0; for (const t of st.shots || []) if (t + cd > s.tick) busy++;
        if (busy < (st.level || 1)) { const dx = (st.tile % W) - (tile % W), dy = ((st.tile / W) | 0) - ((tile / W) | 0); const reach = nkind === N_AIRSTRIKE ? (R.AIRFIELD_RANGE_FULL * defenseRangeMult(st.level || 1)) / kl() : 0; if (reach <= 0 || dx * dx + dy * dy <= reach * reach) return true; }
      }
      return false;
    },
    placement(kind, tile) {
      const out = { ok: false, reason: "", warn: "", tile, upgrade: false, level: 1 };
      if (!map() || tile < 0) { out.reason = "Point at the map"; return out; }
      const own = s.tile_owner(tile), mine = me(), m = map();
      if (isNuke(kind)) {
        if (own === mine && own) { out.reason = "That is your own land"; return out; }
        if (!m.is_land(tile) && kind !== "mirv") out.warn = "Open water: little to hit";
        if (own && s.are_allies(mine, own)) { out.reason = s.same_team(mine, own) ? "That is your teammate's land" : "That is your ally's land"; return out; }
        if (kind === "mirv" && !own) { out.reason = "Target a nation"; return out; }
        if (isStrike(kind)) { out.warn = ""; if (kind === "airstrike" && !rules.in_reach(S_AIRFIELD, N_AIRSTRIKE, tile)) { out.reason = "Out of your Airfields' reach"; return out; } if (!own) out.warn = "Nobody's land: nothing to hit"; }
        out.ok = true; return out;
      }
      if (kind === "warship") { if (m.is_water(tile)) out.ok = true; else out.reason = "Warships go on water"; return out; }
      // CUSTOM (owner 2026-12-30, "should be less sensitive"): a tap a few tiles off your land (or, for a Port, off your coast) lands on the nearest tile that works instead of a flat refusal
      const near = (pred, r) => { const W = m.W, H = m.H, x0 = tile % W, y0 = (tile / W) | 0, R = Math.ceil(r / kl()); let best = -1, bd = Infinity;
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const x = x0 + dx, y = y0 + dy, d = dx * dx + dy * dy; if (x < 0 || y < 0 || x >= W || y >= H || d > R * R || d >= bd) continue; const t = y * W + x; if (pred(t)) { bd = d; best = t; } }
        return best; };
      if (own !== mine) { const t = near((u) => s.tile_owner(u) === mine && (kind !== "port" || m.is_coastal(u)), 5); if (t < 0) { out.reason = "Build on your own land"; return out; } tile = t; out.tile = t; }
      if (kind === "port" && !m.is_coastal(tile)) { const t = near((u) => s.tile_owner(u) === mine && m.is_coastal(u), 6); if (t < 0) { out.reason = "Ports must be on the coast"; return out; } tile = t; out.tile = t; }
      out.ok = true;
      // CUSTOM (owner 2026-12-30, "it should refuse crammed builds"): the host's place_site rule (sim/structures.gd) in the preview: a same-kind structure of yours within struct_min_dist
      // (15 tiles / k_lin) is upgraded; any other structure that close blocks the tile, and the order is refused here instead of sliding to a free tile the aim never showed.
      { const W = map().W, tx = tile % W, ty = (tile / W) | 0, md = 15 / kl(), md2 = md * md; let up = null, ud = Infinity, blocked = false;
        for (const st of s.structures()) {
          const dx = (st.tile % W) - tx, dy = ((st.tile / W) | 0) - ty, d = dx * dx + dy * dy; if (d > md2) continue;
          if (UPGRADABLE.includes(kind) && S_OF[st.k] === STRUCT_KIND[kind] && d < ud) { up = st; ud = d; }
          if (d < md2) blocked = true;
        }
        if (up && up.o === mine && !((up.bt || 0) > 0)) { out.upgrade = true; out.level = (up.level || 1) + 1; out.tile = up.tile; if ((up.level || 1) >= LEVEL_CAP) { out.ok = false; out.upgrade = false; out.level = LEVEL_CAP; out.reason = `Already at the top level (${LEVEL_CAP})`; } } // (the host refuses a build at the cap and takes no gold)
        else if (blocked) { out.ok = false; out.reason = "No room: buildings need 15 tiles of space"; }
      }
      return out;
    },
    boat_landing(tile) {
      const m = map(); if (!m || tile < 0) return -1;
      if (!s.raw.myCoast) return -1; // none of our coasts reach any water
      if (m.is_coastal(tile)) return tile;
      const own = s.tile_owner(tile), W = m.W, H = m.H, rmax = Math.ceil(120 / kl()), cx = tile % W, cy = (tile / W) | 0; let best = -1, bd = Infinity;
      for (let r = 1; r <= rmax; r++) {
        for (let dy = -r; dy <= r; dy++) { const y = cy + dy; if (y < 0 || y >= H) continue; const edge = dy === -r || dy === r;
          for (let dx = -r; dx <= r; dx += edge ? 1 : 2 * r) { const x = cx + dx; if (x < 0 || x >= W) continue; const t = y * W + x; if (m.is_coastal(t) && s.tile_owner(t) === own) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = t; } } } }
        if (best >= 0 && r * r >= bd / 2) break;
      }
      return best;
    },
    primary(tile) {
      const now = performance.now();
      if (tile === pc.tile && now - pc.at < 400 && s.tick === pc.tick && Math.abs(ctx.ratio - pc.ratio) < 1e-6) return Object.assign({}, pc.res);
      const res = rules._primary(tile); pc = { tile, at: now, tick: s.tick, ratio: ctx.ratio, res }; return Object.assign({}, res);
    },
    invalidate() { pc.tile = -1; },
    _primary(tile) {
      const out = { type: "none", ok: false, reason: "", target: 0, troops: 0, verb: "", icon: "info" }, m = map();
      if (!m || tile < 0 || tile >= m.W * m.H) return out;
      const mine = me(), own = s.tile_owner(tile); out.target = own;
      if (!mine || !ctx.in_match()) { out.type = "inspect"; out.ok = own !== 0; return out; }
      const o = ctx.my();
      if (s.phase === PHASE_SPAWN) {
        if (o && o.spawned && own === mine) { out.type = "inspect"; out.ok = true; return out; }
        if (m.is_contestable(tile) && !own && !s.has_fallout(tile)) { out.type = "spawn"; out.ok = true; out.verb = "Start here"; out.icon = "target"; }
        else out.reason = m.is_land(tile) ? "Pick unclaimed land" : "Pick land, not water";
        return out;
      }
      if (s.phase !== PHASE_PLAYING || !o || !o.alive) { out.type = "inspect"; out.ok = own !== 0; return out; }
      if (own === mine || (own && s.are_allies(mine, own))) { out.type = "inspect"; out.ok = true; return out; }
      if (!m.is_contestable(tile)) return out;
      const fallout = !own && s.has_fallout(tile), troops = o.troops * ctx.ratio; out.troops = troops;
      if (troops < 1) { out.reason = "No troops available"; return out; }
      let land = false;
      if (s.borders_tile(mine, tile)) land = true;
      else if (!own) { const touch = s.region_touches_me(tile); land = touch === 1 || (touch === -1 && s.borders_owner(mine, 0)); }
      else { land = s.borders_owner(mine, own); if (land && rules.boat_landing(tile) >= 0 && s.region_touches_me(tile) === 0) { land = false; out.land_too = true; } }
      if (land) { out.type = own === 0 ? "expand" : "attack"; out.ok = true; out.verb = own === 0 ? (fallout ? "Expand into fallout" : "Expand") : "Attack"; out.icon = "attack"; return out; }
      const landing = rules.boat_landing(tile);
      if (landing >= 0) { out.boat_tile = landing; out.type = "boat"; out.icon = "boat"; if (rules.transports() >= R.MAX_BOATS_PLAYER) { out.reason = `All ${R.MAX_BOATS_PLAYER} transports at sea`; return out; } out.ok = true; out.verb = "Boat invasion"; return out; }
      out.reason = own === 0 ? "Out of reach: expand toward it" : "No border or sea route"; return out;
    },
    primary_intent(tile, a) {
      if (a.type === "spawn") return { type: "spawn", tile };
      if (a.type === "expand" || a.type === "attack") return { type: "attack", tile, ratio: ctx.ratio };
      if (a.type === "boat") return { type: "boat", tile: a.boat_tile ?? tile, ratio: ctx.ratio };
      return null;
    },
    confirm_text(a) {
      const troops = fmtTroops(a.troops || 0), target = a.target || 0;
      if (a.type === "spawn") return "Starting position set";
      if (a.type === "expand") return "Expanding with " + troops;
      if (a.type === "attack") return `Attacking ${s.owner_name(target)} with ${troops}`;
      if (a.type === "boat") return target === 0 ? "Boat launched with " + troops : `Invading ${s.owner_name(target)} by sea with ${troops}`;
      return "";
    },
    donate_plan(own) { const want = Math.floor(ctx.troops_for_ratio()), o = s.get_owner(own), cap = o ? o.max_troops : 0; let room = want; if (cap > 0) room = Math.max(0, Math.floor(cap - o.troops)); const amount = Math.max(0, Math.min(want, room)); return { amount, want, room, cap, capped: amount < want, full: cap > 0 && room < Math.max(1, cap * 0.01) }; },
    radial_items(tile) {
      const items = []; if (!map() || tile < 0) return items;
      const mine = me(), own = s.tile_owner(tile), playing = s.phase === PHASE_PLAYING && ctx.alive_player(), land = map().is_contestable(tile);
      if (playing && land && own !== mine && !s.are_allies(mine, own)) {
        const p = rules.primary(tile), isBoat = p.type === "boat", landToo = !!p.land_too;
        const atk = { id: "attack", label: own === 0 ? "Expand" : "Attack", icon: "attack", ok: (p.ok && !isBoat) || (landToo && p.troops >= 1), reason: "", danger: false };
        if (isBoat && !landToo) atk.reason = "No land border: send a boat"; else if (!p.ok && !isBoat) atk.reason = p.reason;
        items.push(atk);
        const boat = { id: "boat", label: "Boat", icon: "boat", ok: false, reason: "", danger: false };
        if (rules.boat_landing(tile) < 0) boat.reason = map().is_coastal(tile) ? "None of your coasts reach it" : "No coast of theirs within reach";
        else if (rules.transports() >= R.MAX_BOATS_PLAYER) boat.reason = "All transports are at sea";
        else if (ctx.troops_for_ratio() < 1) boat.reason = "No troops available";
        else boat.ok = true;
        items.push(boat);
      }
      if (playing && own !== mine && mine) for (const a of s.attacks()) if (a.a === mine && a.t === own) { items.push({ id: "retreat", label: "Retreat", icon: "retreat", ok: true, reason: "", danger: false, aid: a.aid }); break; }
      if (playing && own === mine) {
        const kinds = BUILD_KINDS.concat(ARSENAL_BUILD.filter((k) => !rules.arsenal_locked(k)));
        const sub = kinds.map((k) => { const av = rules.availability(k), pl = rules.placement(k, tile), ok = av.ok && pl.ok; const it = { id: "build:" + k, label: SHORT[k], icon: k, ok, reason: !av.ok ? av.reason : pl.reason, danger: false, cost: av.cost }; if (ok && pl.upgrade) { const ring = rules.bulk_ring("build", k); if (ring.length) it.sub = ring; } return it; });
        items.push({ id: "build", label: "Build", icon: "city", ok: true, reason: "", danger: false, sub });
      }
      // CUSTOM (owner 2026-12-18): move the capital onto another of your own cities for 5M gold (the host checks everything again)
      if (playing && own === mine && mine && !s.is_capital_tile(tile)) for (const st of s.structures()) if (st.tile === tile && st.o === mine && st.k === 0) { const ok = (s.get_owner(mine) || {}).gold >= 5000000, why = ok ? "" : "Needs 5M gold"; items.push({ id: "move_capital", label: "Capital", icon: "city", ok, reason: why, danger: false, sub: [{ id: "move_capital:yes", label: "Move here", icon: "city", ok, reason: why, danger: false, note: "Costs 5M gold" }, { id: "cancel", label: "Keep", icon: "alliance", ok: true, reason: "", danger: false }] }); break; }
      if (playing && own === mine && mine) for (const st of s.structures()) if (st.tile === tile && st.o === mine) { const can = !s.is_capital_tile(tile); items.push({ id: "delete", label: "Delete", icon: "retreat", ok: can, reason: can ? "" : "The capital can't be deleted", danger: true, sub: [{ id: "delete:yes", label: "Delete", icon: "retreat", ok: can, reason: "", danger: true, note: "No refund" }, { id: "cancel", label: "Keep", icon: "alliance", ok: true, reason: "", danger: false }] }); break; }
      const launch = [];
      if (playing && own !== mine && mine) for (const k of NUKE_KINDS.concat(ARSENAL_NUKES.filter((k) => !rules.arsenal_locked(k)))) if (rules.struct_count(launcher(k)) > 0) launch.push(k);
      if (launch.length) {
        const nsub = launch.map((k) => { const av = rules.availability(k), pl = rules.placement(k, tile), ok = av.ok && pl.ok; const it = { id: "nuke:" + k, label: SHORT[k], icon: k, ok, reason: !av.ok ? av.reason : pl.reason, danger: true, cost: av.cost }; if (ok && ["atom", "hydrogen", "mirv", "mega", "mrv", "emp"].includes(k)) { const ring = rules.bulk_ring("nuke", k); if (ring.length) it.sub = ring; } return it; });
        const onlyStrikes = rules.struct_count(S_SILO) === 0;
        items.push({ id: "nuke", label: onlyStrikes ? "Strike" : "Nuke", icon: onlyStrikes ? launch[0] : "atom", ok: true, reason: "", danger: true, sub: nsub });
      }
      if (playing && own && own !== mine) {
        const ti = s.get_owner(own);
        if (s.are_allies(mine, own)) {
          const plan = rules.donate_plan(own), o = ctx.my(), dcd = o ? o.donCd || 0 : 0, gcd = o ? o.donGcd || 0 : 0;
          items.push({ id: "donate", label: "Donate", icon: "donate", ok: plan.want >= 1 && !plan.full && dcd <= 0, reason: plan.want < 1 ? "No troops to spare" : plan.full ? "At their troop cap" : dcd > 0 ? `Ready in ${Math.ceil(dcd)}s` : "", danger: false, troops: plan.amount, capped: plan.capped });
          const gold = o ? Math.floor(o.gold * 0.25) : 0;
          items.push({ id: "donate_gold", label: "Gold", icon: "gold", ok: gold >= R.GOLD_DONATE_MIN && gcd <= 0, reason: gold < R.GOLD_DONATE_MIN ? "No gold to spare" : gcd > 0 ? `Ready in ${Math.ceil(gcd)}s` : "", danger: false, note: fmtNum(gold) + " gold (25%)" });
          const ai = s.alliance_info(mine, own);
          if (ai && ai.until - s.tick <= R.ALLIANCE_EXTEND_WINDOW_TICKS) items.push({ id: "ally_extend", label: "Renew", icon: "alliance", ok: !ai.renew_a, reason: ai.renew_a ? "Renewal asked" : "", danger: false });
          if (s.has_alliance(mine, own)) items.push({ id: "ally_break", label: "Betray", icon: "betray", ok: true, reason: "", danger: true, sub: [{ id: "ally_break:yes", label: "Betray", icon: "betray", ok: true, reason: "", danger: true, note: `You become a Traitor for ${R.TRAITOR_TICKS / TICK_RATE} s: your attacks are ${Math.round((1 - R.TRAITOR_ATTACK_MULT) * 100)}% weaker` }, { id: "cancel", label: "Keep", icon: "alliance", ok: true, reason: "", danger: false }] });
        } else if (s.has_request(own, mine)) items.push({ id: "ally_accept", label: "Accept", icon: "alliance", ok: true, reason: "", danger: false });
        else if (s.has_request(mine, own)) items.push({ id: "ally_request", label: "Ally", icon: "alliance", ok: false, reason: "Request pending", danger: false });
        else if (ti && ti.alive) items.push({ id: "ally_request", label: "Ally", icon: "alliance", ok: true, reason: "", danger: false });
      }
      items.push({ id: "focus", label: "Focus", icon: "eye", ok: true, reason: "", danger: false });
      if (own) items.push({ id: "info", label: "Info", icon: "info", ok: true, reason: "", danger: false });
      return items;
    },
  };
  return rules;
}
export { commas };
