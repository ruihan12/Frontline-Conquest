# Godot's seeded match as numbers for the JS sim port (webnative/test/sim_check.mjs):
#   godot --headless --path . -s webnative/test/sim_trace.gd -- [--ticks=60] [--seed=5516] | grep '^TR ' > webnative/test/sim_trace.txt
# sim_trace_player.gd is this file plus scripted player actions (_act); keep it identical to webnative/test/sim_player_check.mjs.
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
	var N: int = m.W * m.H
	for i in ticks:
		_act(m, i, N)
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

func _first_owned(m, o: int, N: int, from := 0) -> int:
	for t in range(from, N):
		if m.owner_map[t] == o: return t
	return -1
func _act(m, i: int, N: int) -> void:
	var W: int = m.W
	if i % 100 == 20:
		var tgt := -1
		for t in range(N):
			if m.owner_map[t] == 0 and ((t % W > 0 and m.owner_map[t - 1] == 1) or (t % W < W - 1 and m.owner_map[t + 1] == 1) or (t >= W and m.owner_map[t - W] == 1) or (t < N - W and m.owner_map[t + W] == 1)):
				tgt = t; break
		if tgt >= 0: print("ACT ", i, " attack ", tgt, " ", m.intent_attack(1, tgt, 0.5))
	if i == 150:
		m.nations[1].gold = 5000000.0
		for k in [0, 1, 2, 5, 4, 3]:
			var from := 0
			for tries in 60:
				var t: int = _first_owned(m, 1, N, from)
				if t < 0: break
				if m.try_build(k, t, 1): print("ACT ", i, " build ", k, " ", t); break
				from = t + 1
	if i == 300: print("ACT ", i, " ally ", m.propose_alliance(1, 2))
	if i == 400:
		var t5: int = _first_owned(m, 5, N)
		if t5 >= 0: print("ACT ", i, " boat ", t5, " ", m.launch_boat(1, t5, 0.3))
	if i == 1000:
		m.nations[1].gold = 9000000.0
		var t3: int = _first_owned(m, 3, N)
		if t3 >= 0: print("ACT ", i, " nuke ", t3, " ", m.launch_nuke(1, 7, t3))
