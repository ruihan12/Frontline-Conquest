# Godot's own SimRules outputs for test/rules_check.mjs (floats as the hex of their 8 bytes, exact):
# godot --headless --path . -s webnative/test/rules_ref.gd | grep '^JSON=' | cut -c6- > webnative/test/rules_ref.json
extends SceneTree
const SimRulesC := preload("res://sim/rules.gd")
var out := []
func fx(x: float) -> String: return PackedFloat64Array([x]).to_byte_array().hex_encode()
func put(label: String, v) -> void:
	if v is float: out.append([label, "f", fx(v)])
	elif v is int: out.append([label, "i", v])
	elif v is Vector2: out.append([label, "v", fx(v.x), fx(v.y)])
	elif v is bool: out.append([label, "i", int(v)])
	else: out.append([label, "?", str(v)])
func _init() -> void:
	for k in [1.0, 0.5, 2.0, 1.3, 0.7]:
		var R := SimRulesC.new(k)
		var p := "k%s." % k
		put(p + "k_area", R.k_area); put(p + "legacy", R.legacy_lin); put(p + "spawn_r", R.spawn_radius); put(p + "tribe_min", R.tribe_spawn_min_dist)
		put(p + "nation_delta", R.nation_spawn_delta); put(p + "mtpt", R.max_tiles_per_tick); put(p + "def_r", R.defense_range); put(p + "struct_min", R.struct_min_dist)
		for i in 15: put(p + "pf4%d" % i, R.priority_f4[i])
		for scale in [false, true]:
			R.set_troop_scale(scale)
			var q := p + ("ts." if scale else "")
			for kind in 3:
				for diff in 3:
					put(q + "start%d.%d" % [kind, diff], R.start_troops(kind, diff))
					for tiles in [0, 1, 50, 3000, 250000]:
						for cities in [0, 3]:
							put(q + "maxt%d.%d.%d.%d" % [kind, diff, tiles, cities], R.max_troops(kind, tiles, cities, diff))
					for troops in [0.0, 500.0, 25000.0, 1.0e6, 3.0e6]:
						for cap in [1000.0, 60000.0, 2.0e6]:
							put(q + "grow%d.%d.%d.%d" % [kind, diff, int(troops), int(cap)], R.troop_growth(kind, troops, cap, diff))
							put(q + "growa%d.%d.%d.%d" % [kind, diff, int(troops), int(cap)], R.troop_growth_applied(kind, troops, cap, diff))
			put(q + "city_shown", R.city_troops_shown())
		R.set_troop_scale(false)
		for mode in [0, 1, 2]:
			R.pop_cap_mode = mode; R.tile_norm = 0.7
			for kind in 3:
				put(p + "pop%d.%d" % [mode, kind], R.max_troops_pop(kind, 4000, 2.0e6, 1.0e6, 2, 1))
				put(p + "popn%d.%d" % [mode, kind], R.max_troops_pop(kind, 40, 1000.0, 1.0e6, 0, 2, false))
		R.pop_cap_mode = 2
		for kind in 3:
			put(p + "gold%d" % kind, R.gold_per_tick(kind)); put(p + "conq%d" % kind, R.conquer_gold(kind, 12345.0))
			for g in [100.0, 6000.0]: put(p + "conq%d.%d" % [kind, int(g)], R.conquer_gold(kind, g))
		for src in [1.0, 50.0, 1000.0, 120000.0, 900000.0]:
			put(p + "ltb%d" % int(src), R.large_territory_bonus(src, 0.7))
		for lv in [0, 1, 2, 5, 40, 999]:
			put(p + "sam%d" % lv, R.sam_range(lv))
			for t in [0, 10, 44, 45, 90]: put(p + "samat%d.%d" % [lv, t], R.sam_range_at(lv, t))
			put(p + "art%d" % lv, R.artillery_range(lv)); put(p + "air%d" % lv, R.airfield_range(lv))
		for d in [0.0, 1.0, 37.5, 120.0, 800.0]:
			put(p + "tg%d" % int(d), R.trade_gold(d)); put(p + "sat%d" % int(d), R.trade_saturation(int(d))); put(p + "samticks%d" % int(d), R.sam_ticks_to(d))
			put(p + "shellft%d" % int(d), R.shell_flight_ticks(d))
			for kind in 10: put(p + "mft%d.%d" % [int(d), kind], R.munition_flight_ticks(d, kind))
			for rj in [0, 3, 80]: put(p + "tsr%d.%d" % [rj, int(d)], R.trade_spawn_rate(rj, int(d)))
		for kind in 10:
			put(p + "strike_r%d" % kind, R.strike_radius(kind)); put(p + "nrf%d" % kind, R.nuke_radii_full_scaled(kind)); put(p + "nr%d" % kind, R.nuke_radii(kind))
			put(p + "launch%d" % kind, R.launch_range(kind))
		put(p + "scn", R.scatter_near()); put(p + "scf", R.scatter_far()); put(p + "wr", R.warship_range()); put(p + "wp", R.warship_patrol())
		put(p + "wtpt1", R.warship_tiles_per_tick(true)); put(p + "wtpt0", R.warship_tiles_per_tick(false)); put(p + "ttpt", R.train_tiles_per_tick())
		put(p + "road_min", R.road_min_tiles()); put(p + "road_max", R.road_max_tiles()); put(p + "rail_max", R.rail_max_path()); put(p + "psr", R.place_search_r())
		put(p + "psm", R.port_spawn_manhattan()); put(p + "stps", R.ship_tiles_per_s()); put(p + "alr", R.alt_landing_r()); put(p + "mspread", R.mirv_spread())
		var H := 1000
		for pair in [[Vector2(100, 500), Vector2(900, 480)], [Vector2(10.5, 5.25), Vector2(14.0, 9.0)], [Vector2(1990, 990), Vector2(5, 5)], [Vector2(300, 2), Vector2(310, 3)]]:
			for kind in [0, 1, 6, 7, 8]:
				var arc: Dictionary = R.munition_arc(H, pair[0], pair[1], kind)
				var tag := p + "arc%d.%d.%d" % [int(pair[0].x), int(pair[1].x), kind]
				put(tag + ".len", arc.length); put(tag + ".n", arc.pts.size()); put(tag + ".ticks", R.nuke_arc_ticks(arc, kind))
				for i in arc.pts.size(): put(tag + ".p%d" % i, arc.pts[i])
				for i in arc.lens.size(): put(tag + ".l%d" % i, arc.lens[i])
				for s in [-0.3, 0.0, 0.123, 0.5, 0.987, 1.0, 2.0]: put(tag + ".at%s" % s, SimRulesC.nuke_arc_at(arc, s))
	# statics
	for n in ["city", "port", "factory", "defense", "sam", "silo", "warship", "artillery", "airfield", "railgun", "bunker", "nope"]:
		for i in [-2, 0, 1, 2, 3, 4, 5, 9, 30]: put("bc.%s.%d" % [n, i], SimRulesC.build_cost(n, i))
	for rel in ["self", "ally", "other"]:
		for s in [0, 5, 9, 10, 20, 60]: put("tgold.%s.%d" % [rel, s], SimRulesC.train_gold(rel, s))
	for lv in [0, 1, 2, 3, 10, 999]:
		put("drm%d" % lv, SimRulesC.defense_range_mult(lv))
		for g in [40, 55, 70]: put("ag%d.%d" % [lv, g], SimRulesC.artillery_gap(g, lv))
		for v in [0, 1, 2, 3, 7]: put("wmh%d" % v, SimRulesC.warship_max_hp(v))
		for r in [0, 1, 3, 5, 9]: for v in [0, 1, 2, 3]: put("sd%d.%d" % [r, v], SimRulesC.shell_damage(r, v))
	for rate in [0, 1, 2, 10, 500]:
		for ex in [0, 1, 7, 1000]: put("rtp%d.%d" % [rate, ex], SimRulesC.roll_tail_p(rate, ex))
	for ft in [0, 1, 2, 10, 33]: put("msk%d" % ft, SimRulesC.mirv_split_k(ft))
	for kind in 10: put("inner%d" % kind, SimRulesC.inner_frac(kind))
	for kind in [6, 7, 8, 0]:
		for t in [0.0, 50.0, 4000.0, 100000.0, 1.0e7]:
			for src in [10.0, 500.0, 8000.0]:
				for s in [1.0, 0.4]: put("sk%d.%d.%d.%s" % [kind, int(t), int(src), s], SimRulesC.strike_kill(kind, t, src, s))
	for t in [0.0, 100.0, 5000.0, 1.0e6]:
		for cap in [100.0, 60000.0, 2.0e6]:
			put("rt%d.%d" % [int(t), int(cap)], SimRulesC.reinforce_troops(t, cap)); put("wd%d.%d" % [int(t), int(cap)], SimRulesC.warhead_death(t, cap, 1.0)); put("wd2.%d.%d" % [int(t), int(cap)], SimRulesC.warhead_death(t, cap, 0.5))
	for u in [0.0, 10.0, 500.0, 2000.0]: put("trs%d" % int(u), SimRulesC.train_saturation(u))
	for f in [0, 1, 7]: for u in [0, 30, 900]: put("tsr%d.%d" % [f, u], SimRulesC.train_spawn_rate(f, u))
	for n in SimRulesC.NUKE_NAMES + ["bogus"]:
		put("nk.%s" % n, SimRulesC.nuke_kind_from_name(n)); put("nc.%s" % n, SimRulesC.nuke_cost_named(n, 0)); put("nc3.%s" % n, SimRulesC.nuke_cost_named(n, 3))
	for t in [0, 1, 100]: for c in [0, 1, 10]: put("ls%d.%d" % [t, c], SimRulesC.land_share(t, c)); put("ws%d.%d" % [t, c], SimRulesC.win_share(t, c, 0)); put("dom%d.%d" % [t, c], SimRulesC.dominates(t, c, 0))
	for r in [-1.0, 0.0, 0.4, 1.0, 3.0]: put("fm%s" % r, SimRulesC.fallout_modifier(r))
	for kind in 3: put("nlpm%d" % kind, SimRulesC.neutral_loss_per_mag(kind))
	print("JSON=" + JSON.stringify(out))
	quit()
