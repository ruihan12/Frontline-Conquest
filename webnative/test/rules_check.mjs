// node test/rules_check.mjs : src/sim/rules.js against Godot's own SimRules (test/rules_ref.json from test/rules_ref.gd).
// The same calls in the same order as rules_ref.gd; every float must equal Godot's to the bit.
import fs from "node:fs";
import * as R from "../src/sim/rules.js";
const ref = JSON.parse(fs.readFileSync(new URL("./rules_ref.json", import.meta.url), "utf8"));
const fs_ = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x)); // GDScript "%s" of a float
const hex = (x) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b.toString("hex"); };
const out = []; const put = (label, v) => out.push([label, v]);
for (const k of [1.0, 0.5, 2.0, 1.3, 0.7]) {
  const r = new R.SimRules(k), p = `k${fs_(k)}.`;
  put(p + "k_area", r.k_area); put(p + "legacy", r.legacy_lin); put(p + "spawn_r", r.spawn_radius); put(p + "tribe_min", r.tribe_spawn_min_dist);
  put(p + "nation_delta", r.nation_spawn_delta); put(p + "mtpt", r.max_tiles_per_tick); put(p + "def_r", r.defense_range); put(p + "struct_min", r.struct_min_dist);
  for (let i = 0; i < 15; i++) put(p + "pf4" + i, r.priority_f4[i]);
  for (const scale of [false, true]) {
    r.set_troop_scale(scale); const q = p + (scale ? "ts." : "");
    for (let kind = 0; kind < 3; kind++) for (let diff = 0; diff < 3; diff++) {
      put(q + `start${kind}.${diff}`, r.start_troops(kind, diff));
      for (const tiles of [0, 1, 50, 3000, 250000]) for (const cities of [0, 3]) put(q + `maxt${kind}.${diff}.${tiles}.${cities}`, r.max_troops(kind, tiles, cities, diff));
      for (const troops of [0.0, 500.0, 25000.0, 1.0e6, 3.0e6]) for (const cap of [1000.0, 60000.0, 2.0e6]) {
        put(q + `grow${kind}.${diff}.${troops}.${cap}`, r.troop_growth(kind, troops, cap, diff));
        put(q + `growa${kind}.${diff}.${troops}.${cap}`, r.troop_growth_applied(kind, troops, cap, diff));
      }
    }
    put(q + "city_shown", r.city_troops_shown());
  }
  r.set_troop_scale(false);
  for (const mode of [0, 1, 2]) {
    r.pop_cap_mode = mode; r.tile_norm = 0.7;
    for (let kind = 0; kind < 3; kind++) { put(p + `pop${mode}.${kind}`, r.max_troops_pop(kind, 4000, 2.0e6, 1.0e6, 2, 1)); put(p + `popn${mode}.${kind}`, r.max_troops_pop(kind, 40, 1000.0, 1.0e6, 0, 2, false)); }
  }
  r.pop_cap_mode = 2;
  for (let kind = 0; kind < 3; kind++) {
    put(p + "gold" + kind, r.gold_per_tick(kind)); put(p + "conq" + kind, r.conquer_gold(kind, 12345.0));
    for (const g of [100.0, 6000.0]) put(p + `conq${kind}.${g}`, r.conquer_gold(kind, g));
  }
  for (const src of [1.0, 50.0, 1000.0, 120000.0, 900000.0]) put(p + "ltb" + src, r.large_territory_bonus(src, 0.7));
  for (const lv of [0, 1, 2, 5, 40, 999]) {
    put(p + "sam" + lv, r.sam_range(lv));
    for (const t of [0, 10, 44, 45, 90]) put(p + `samat${lv}.${t}`, r.sam_range_at(lv, t));
    put(p + "art" + lv, r.artillery_range(lv)); put(p + "air" + lv, r.airfield_range(lv));
  }
  for (const d of [0.0, 1.0, 37.5, 120.0, 800.0]) {
    const id = Math.trunc(d);
    put(p + "tg" + id, r.trade_gold(d)); put(p + "sat" + id, r.trade_saturation(id)); put(p + "samticks" + id, r.sam_ticks_to(d)); put(p + "shellft" + id, r.shell_flight_ticks(d));
    for (let kind = 0; kind < 10; kind++) put(p + `mft${id}.${kind}`, r.munition_flight_ticks(d, kind));
    for (const rj of [0, 3, 80]) put(p + `tsr${rj}.${id}`, r.trade_spawn_rate(rj, id));
  }
  for (let kind = 0; kind < 10; kind++) { put(p + "strike_r" + kind, r.strike_radius(kind)); put(p + "nrf" + kind, r.nuke_radii_full_scaled(kind)); put(p + "nr" + kind, r.nuke_radii(kind)); put(p + "launch" + kind, r.launch_range(kind)); }
  put(p + "scn", r.scatter_near()); put(p + "scf", r.scatter_far()); put(p + "wr", r.warship_range()); put(p + "wp", r.warship_patrol());
  put(p + "wtpt1", r.warship_tiles_per_tick(true)); put(p + "wtpt0", r.warship_tiles_per_tick(false)); put(p + "ttpt", r.train_tiles_per_tick());
  put(p + "road_min", r.road_min_tiles()); put(p + "road_max", r.road_max_tiles()); put(p + "rail_max", r.rail_max_path()); put(p + "psr", r.place_search_r());
  put(p + "psm", r.port_spawn_manhattan()); put(p + "stps", r.ship_tiles_per_s()); put(p + "alr", r.alt_landing_r()); put(p + "mspread", r.mirv_spread());
  const H = 1000;
  for (const pair of [[[100, 500], [900, 480]], [[10.5, 5.25], [14.0, 9.0]], [[1990, 990], [5, 5]], [[300, 2], [310, 3]]]) for (const kind of [0, 1, 6, 7, 8]) {
    const arc = r.munition_arc(H, pair[0], pair[1], kind), tag = p + `arc${pair[0][0] | 0}.${pair[1][0] | 0}.${kind}`;
    put(tag + ".len", arc.length); put(tag + ".n", arc.lens.length); put(tag + ".ticks", r.nuke_arc_ticks(arc, kind));
    for (let i = 0; i < arc.lens.length; i++) put(tag + ".p" + i, [arc.pts[i * 2], arc.pts[i * 2 + 1]]);
    for (let i = 0; i < arc.lens.length; i++) put(tag + ".l" + i, arc.lens[i]);
    for (const s of [-0.3, 0.0, 0.123, 0.5, 0.987, 1.0, 2.0]) put(tag + ".at" + fs_(s), R.nuke_arc_at(arc, s));
  }
}
for (const n of ["city", "port", "factory", "defense", "sam", "silo", "warship", "artillery", "airfield", "railgun", "bunker", "nope"]) for (const i of [-2, 0, 1, 2, 3, 4, 5, 9, 30]) put(`bc.${n}.${i}`, R.build_cost(n, i));
for (const rel of ["self", "ally", "other"]) for (const s of [0, 5, 9, 10, 20, 60]) put(`tgold.${rel}.${s}`, R.train_gold(rel, s));
for (const lv of [0, 1, 2, 3, 10, 999]) {
  put("drm" + lv, R.defense_range_mult(lv)); for (const g of [40, 55, 70]) put(`ag${lv}.${g}`, R.artillery_gap(g, lv));
  for (const v of [0, 1, 2, 3, 7]) put("wmh" + v, R.warship_max_hp(v));
  for (const r of [0, 1, 3, 5, 9]) for (const v of [0, 1, 2, 3]) put(`sd${r}.${v}`, R.shell_damage(r, v));
}
for (const rate of [0, 1, 2, 10, 500]) for (const ex of [0, 1, 7, 1000]) put(`rtp${rate}.${ex}`, R.roll_tail_p(rate, ex));
for (const ft of [0, 1, 2, 10, 33]) put("msk" + ft, R.mirv_split_k(ft));
for (let kind = 0; kind < 10; kind++) put("inner" + kind, R.inner_frac(kind));
for (const kind of [6, 7, 8, 0]) for (const t of [0.0, 50.0, 4000.0, 100000.0, 1.0e7]) for (const src of [10.0, 500.0, 8000.0]) for (const s of [1.0, 0.4]) put(`sk${kind}.${Math.trunc(t)}.${Math.trunc(src)}.${fs_(s)}`, R.strike_kill(kind, t, src, s));
for (const t of [0.0, 100.0, 5000.0, 1.0e6]) for (const cap of [100.0, 60000.0, 2.0e6]) { put(`rt${t}.${cap}`, R.reinforce_troops(t, cap)); put(`wd${t}.${cap}`, R.warhead_death(t, cap, 1.0)); put(`wd2.${t}.${cap}`, R.warhead_death(t, cap, 0.5)); }
for (const u of [0.0, 10.0, 500.0, 2000.0]) put("trs" + u, R.train_saturation(u));
for (const f of [0, 1, 7]) for (const u of [0, 30, 900]) put(`tsr${f}.${u}`, R.train_spawn_rate(f, u));
for (const n of [...R.NUKE_NAMES, "bogus"]) { put("nk." + n, R.nuke_kind_from_name(n)); put("nc." + n, R.nuke_cost_named(n, 0)); put("nc3." + n, R.nuke_cost_named(n, 3)); }
for (const t of [0, 1, 100]) for (const c of [0, 1, 10]) { put(`ls${t}.${c}`, R.land_share(t, c)); put(`ws${t}.${c}`, R.win_share(t, c, 0)); put(`dom${t}.${c}`, R.dominates(t, c, 0)); }
for (const r of [-1.0, 0.0, 0.4, 1.0, 3.0]) put("fm" + fs_(r), R.fallout_modifier(r));
for (let kind = 0; kind < 3; kind++) put("nlpm" + kind, R.neutral_loss_per_mag(kind));

let bad = 0, ulp1 = 0; const show = (m) => { if (bad++ < (+process.env.SHOW || 12)) console.log(m); };
if (out.length !== ref.length) show(`length ${out.length} vs ${ref.length}`);
for (let i = 0; i < Math.min(out.length, ref.length); i++) {
  const [label, v] = out[i], e = ref[i];
  if (label !== e[0]) { show(`#${i} label ${label} vs ${e[0]}`); break; }
  let ok;
  if (e[1] === "f") {
    ok = hex(Number(v)) === e[2];
    if (!ok) { // JS Math.pow vs Godot's libm pow can differ in the last bit (max_troops, non-integer tiles * k_area): allowed, counted
      const g = Buffer.from(e[2], "hex").readDoubleLE(0), u = Math.abs(g) * 2 ** -52;
      if (/maxt/.test(label) && Math.abs(Number(v) - g) <= u) { ulp1++; continue; }
    }
  }
  else if (e[1] === "i") ok = Number(v) === e[2];
  else if (e[1] === "v") ok = hex(v[0]) === e[2] && hex(v[1]) === e[3];
  if (!ok) show(`${label}: js ${JSON.stringify(v)} godot ${e.slice(2).join(" ")}`);
}
console.log(out.length + " values compared, " + bad + " differ, " + ulp1 + " pow results 1 ulp off (max_troops at k != 1)");
if (bad) process.exit(1); console.log("RULES_CHECK PASS");
