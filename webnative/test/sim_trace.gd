# Godot's seeded match as numbers for the JS sim port (webnative/test/sim_check.mjs):
#   godot --headless --path . -s webnative/test/sim_trace.gd -- [--ticks=60] [--seed=5516] | grep '^TR ' > webnative/test/sim_trace.txt
# TR0 = state right after the start (nations: name,land,troops,spawn_tile,alive,color), then one TR line per tick:
# tick, hash(owner_map), rng state, weighted troop and gold sums, alive, structs, attacks, boats, traders.
extends SceneTree
func _initialize(): _run()
func _run():
	var ticks := 60; var seed := 5516
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--ticks="): ticks = int(a.substr(8))
		if a.begins_with("--seed="): seed = int(a.substr(7))
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = seed; seed(seed)
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	m.peace = 0.0
	var nl := []
	for id in range(1, m.nations.size()):
		var n = m.nations[id]
		nl.append([n.name, n.land, n.troops, int(n.get("spawn_tile", -1)), n.alive, n.color.to_html(false)])
	print("TR0 ", JSON.stringify({"W": m.W, "H": m.H, "land_total": m.land_total, "k": m.sim_rules.k_lin, "hash": hash(m.owner_map), "rng": m.rng.state, "grid": hash(m.mtn), "n": m.nations.size(), "start": m.start_tile, "nations": nl}))
	for i in ticks:
		m._sim_tick_whole()
		print("TR ", i + 1, " ", hash(m.owner_map), " ", m.rng.state, " ", _state(m))
	quit()

func _state(m) -> String:
	var tr := 0.0; var gd := 0.0; var alive := 0
	for id in range(1, m.nations.size()):
		var n = m.nations[id]
		tr += float(n.troops) * (id % 13 + 1); gd += float(n.gold) * (id % 7 + 1)
		if n.alive and n.land > 0: alive += 1
	return "%.4f %.4f %d %d %d %d %d" % [tr, gd, alive, m.structs.size(), m.attacks.size(), m.boats.size(), m.traders.size()]
