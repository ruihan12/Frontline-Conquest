# A public match on a dedicated server (no player host): three remote players each build, call in reinforcements,
# steer a warship, buy an ICBM-fee nuke price, see ships move smoothly, hear their own sounds (warship fire on the
# Luau path too) and read their own notes.
#   godot --headless --path . -s res://tests/test_net_public.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const NetRep = preload("res://net/rep.gd")
var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


## An interior tile of nation `id`, as far as possible from its buildings.
func _own_tile(m, id: int) -> int:
	var W: int = m.W
	var best := -1
	var best_d := -1.0
	for i in range(W + 1, m.owner_map.size() - W - 1):
		if m.owner_map[i] == id and not m.struct_at.has(i) and m.mtn[i] == 0:
			if m.owner_map[i - 1] == id and m.owner_map[i + 1] == id and m.owner_map[i - W] == id and m.owner_map[i + W] == id:
				var d := 1e9
				for st in m.structs:
					if int(st.o) == id:
						d = minf(d, Vector2(i % W, i / W).distance_to(Vector2(int(st.tile) % W, int(st.tile) / W)))
				if d > best_d:
					best_d = d
					best = i
	return best


## A free tile next to nation `id`'s land, to attack.
func _edge(m, id: int) -> int:
	var W: int = m.W
	for i in range(W + 1, m.owner_map.size() - W - 1):
		if m.owner_map[i] == id:
			for t in [i + 1, i - 1, i + W, i - W]:
				if m.owner_map[t] == 0: return t
	return -1


func _has_note(evs: Array, part: String) -> bool:
	for e in evs:
		if str(e.get("type", "")) == "note" and str(e.get("text", "")).contains(part): return true
	return false


func _count(m, o: int, k: int) -> int:
	var c := 0
	for st in m.structs:
		if int(st.o) == o and int(st.k) == k: c += 1
	return c


func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var vs: Array = []
	for i in 3:
		vs.append(load("res://sim/headless_sim.gd").new(self))
	await hs.ready_async()
	for v in vs: await v.ready_async()
	var clients := {}
	var events := {1: [], 2: [], 3: []}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void:
		if pkt.size() > 0 and pkt[0] == Host.S_EVENT:
			events[peer].append(bytes_to_var(pkt.slice(1)))
		clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	_ok(not host.host_is_player, "dedicated server: nation 1 is a remote person")
	vs[0].m.save["unlocked"] = ["mega", "reinf", "reload", "art", "no_such_item"]  # P1 owns Rapid Reload and Artillery
	for i in [1, 2]:
		vs[i].m.save["unlocked"] = ["mega", "reinf"]  # P2 and P3 are players from before 2026-12-06 (they own the two old defaults)
	for i in 3:
		var pid := i + 1
		var c := Client.new(vs[i].m, func(pkt: PackedByteArray) -> void: host.on_message(pid, pkt))
		clients[pid] = c
		c.join("P%d" % pid)
	var nids: Array = []
	for i in 3: nids.append(int(host.peers[i + 1].nid))
	# P3 starts on a coast so it can own a port
	var coast := -1
	for c in hs.m.sim_naval.coast_list:
		if hs.m.owner_map[c] == 0 and absi(int(c) % hs.m.W - hs.m.W / 2) < hs.m.W / 4:
			coast = int(c)
			break
	var spots := [Vector2(0.52, 0.30), Vector2(0.25, 0.32)]
	for i in 2:
		clients[i + 1].send_intent({"type": "spawn", "tile": hs.m._find_spawn_tile(int(hs.m.W * spots[i].x), int(hs.m.H * spots[i].y))})
	clients[3].send_intent({"type": "spawn", "tile": coast})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(30)
	for r in 3:
		for i in 3:
			clients[i + 1].send_intent({"type": "attack", "tile": _edge(hs.m, nids[i]), "ratio": 0.8})
		hs.step(100)
	for i in 3: hs.m.nations[nids[i]].gold = 5e6
	hs.step(3)

	# 1) building from the viewer's own build bar (game/economy.gd try_build -> _net_try_build), for every seat
	for i in 3:
		var vm = vs[i].m
		var before := _count(hs.m, nids[i], 0)
		var sent: bool = vm.try_build(0, _own_tile(vm, 1))
		hs.step(3)
		_ok(sent and _count(hs.m, nids[i], 0) == before + 1, "P%d's city click builds on the server (%d -> %d)" % [i + 1, before, _count(hs.m, nids[i], 0)])
	_ok(hs.m.can_build(nids[1]) and hs.m.can_build(nids[2]), "seats 2+ may build (a person, not a bot)")
	var b_rad := _count(hs.m, nids[1], 0)
	clients[2].send_intent({"type": "build", "kind": "city", "tile": _own_tile(vs[1].m, 1)})
	hs.step(3)
	_ok(_count(hs.m, nids[1], 0) == b_rad + 1, "P2's radial-menu build intent builds too")

	# 2) Reinforcements: once per cooldown on the server, and the viewer's button counts down
	for i in 3:
		var n: Dictionary = hs.m.nations[nids[i]]
		n.troops = 100.0
		var grants := 0
		for r in 4:
			var t0: float = n.troops
			clients[i + 1].send_intent({"type": "reinforce"})
			if n.troops > t0 + 1000.0: grants += 1
			hs.step(3)
		_ok(grants == 1, "P%d: four reinforce orders in a row grant once (%d)" % [i + 1, grants])
		_ok(float(vs[i].m.nations[1].get("reinf_cd", 0.0)) > 0.0, "P%d's viewer sees the reinforce cooldown (%.1f s)" % [i + 1, float(vs[i].m.nations[1].get("reinf_cd", 0.0))])
	var vm1 = vs[0].m
	vm1.nations[1].reinf_cd = 0.0  # (a stale local value: the next nations packet corrects it)
	_ok(vm1.try_build(13, -1), "the viewer's Reinforce button asks the server")
	_ok(float(vm1.nations[1].reinf_cd) > 0.0, "and starts the countdown at once")
	_ok(not vm1.try_build(13, -1), "a second press during the countdown is refused locally")

	# 3) ICBM toggle: each person's own, sent with the nuke order
	var nb: int = nids[1]
	_ok(not hs.m.icbm_on(nb), "P2's ICBM toggle starts off on the server")
	hs.m.nations[nb].gold = 0.0  # (too poor to launch: only the toggle is checked)
	clients[2].send_intent({"type": "nuke", "kind": "atom", "tile": _own_tile(hs.m, nids[0]), "icbm": true})
	_ok(hs.m.icbm_on(nb) and not hs.m.icbm_on(nids[0]), "P2's ICBM toggle reached the server, P1's stays off")
	_ok(hs.m.nuke_cost(7, nb) > hs.m.nuke_cost(7, nids[0]), "P2 pays the ICBM fee, P1 doesn't")

	# 4) a warship steered from the viewer goes where it was sent
	var nc: int = nids[2]
	hs.m.nations[nc].gold = 1e9
	var port_ok := false
	for c in hs.m.sim_naval.coast_list:
		if hs.m.owner_map[c] == nc:
			hs.m._ai_place_budget = 100
			if hs.m.try_build(1, int(c), nc):
				port_ok = true
				break
	for st in hs.m.structs: st.bt = 0.0
	hs.m._sv += 1
	var ws_ok: bool = port_ok and hs.m.spawn_warship(nc)
	_ok(ws_ok, "P3 has a port and a warship")
	if ws_ok:
		hs.step(3)
		var hws: Dictionary = hs.m.warships[hs.m.warships.size() - 1]
		var W: int = hs.m.W
		var dest := -1
		var c0 := int(hws.pos.x) + int(hws.pos.y) * W
		for r in range(6, 40):
			for t in [c0 + r, c0 - r, c0 + r * W, c0 - r * W]:
				if t >= 0 and t < W * hs.m.H and hs.m.owner_map[t] == hs.m.WATER and hs.m.sim_ws._body_at(Vector2(t % W + 0.5, t / W + 0.5)) == hs.m.sim_ws._body_at(hws.pos):
					dest = t
					break
			if dest >= 0: break
		var vws_seen := false
		for v in vs[2].m.warships:
			if int(v.get("uid", -1)) == int(hws.uid) and int(v.o) == 1: vws_seen = true
		_ok(vws_seen, "P3's viewer lists the warship as its own")
		var err: String = RWSession.new(vs[2].m).move_warship(int(hws.uid), dest)
		var want := Vector2(dest % W + 0.5, dest / W + 0.5)
		_ok(err == "" and dest >= 0 and Vector2(hws.tgt).distance_to(want) < 0.01, "P3's move order reached the server's warship")

	# 5) ships on a route: the route travels once, then only the progress; viewers keep the whole ship
	hs.m.nations[nc].troops = 1e6
	var launched := false
	for c in hs.m.sim_naval.coast_list:
		var oc: int = hs.m.owner_map[c]
		if oc != nc and oc >= 0 and absi(int(c) % hs.m.W - coast % hs.m.W) > 40 and hs.m.launch_boat(nc, int(c), 0.2):
			launched = true
			break
	hs.step(6)
	var sent := {}
	var first: PackedByteArray = NetRep.encode_lists(hs.m, nids[0], ["boats", "traders"], sent)
	var second: PackedByteArray = NetRep.encode_lists(hs.m, nids[0], ["boats", "traders"], sent)
	var ships: int = hs.m.boats.size() + hs.m.traders.size()
	_ok(launched and ships > 0 and second.size() < first.size(), "a repeat route update is smaller (%d -> %d bytes, %d ships)" % [first.size(), second.size(), ships])
	var ha = vs[0].m
	var route_ok := true
	for name in ["boats", "traders"]:
		var hl: Array = hs.m.get(name)
		var vl: Array = ha.get(name)
		if vl.size() != hl.size(): route_ok = false
		for e in vl:
			if not e.has("pts") or not e.has("cum") or e.has("_l") or e.has("src"): route_ok = false
	_ok(route_ok and ha.boats.size() > 0, "P1's viewer holds every boat and trade ship with its route (%d boats, %d traders)" % [ha.boats.size(), ha.traders.size()])
	var lite := {"traders": [{"uid": 77, "d": 3.0, "_l": true}]}
	var old := [{"uid": 77, "d": 1.0, "pts": PackedVector2Array([Vector2.ZERO, Vector2(9, 0)]), "cum": PackedFloat32Array([0.0, 9.0]), "o": 2}]
	var merged: Array = NetRep._merge_routes(old, lite.traders)
	_ok(merged.size() == 1 and float(merged[0].d) == 3.0 and merged[0].pts.size() == 2, "a progress-only record keeps the route it had")
	_ok(NetRep._merge_routes([], lite.traders).is_empty(), "a progress-only record for an unknown ship is dropped")

	# 6) sounds of the sim reach the person they belong to, not the others
	for k in events: (events[k] as Array).clear()
	hs.m.sfx_to(nb, "ka_ching")
	var got_b := false
	for e in events[2]:
		if str(e.get("type", "")) == "sfx" and str(e.get("key", "")) == "ka_ching": got_b = true
	var got_other := false
	for k in [1, 3]:
		for e in events[k]:
			if str(e.get("type", "")) == "sfx": got_other = true
	_ok(got_b and not got_other, "P2 hears its own capture sound, nobody else does")
	hs.m.sfx("ka_ching")
	var got_a := false
	for e in events[1]:
		if str(e.get("type", "")) == "sfx": got_a = true
	_ok(got_a, "on a dedicated server nation 1's sounds go to its person too")
	hs.m.notify("Test note", "good")
	var note_a := false
	for e in events[1]:
		if str(e.get("type", "")) == "note" and str(e.get("text", "")) == "Test note": note_a = true
	_ok(note_a, "nation 1's notes go to its person")
	for k in events: (events[k] as Array).clear()
	hs.m.sfx_to(nb, "atom_launch")
	_ok((events[2] as Array).is_empty(), "sounds the viewer already plays from its own events are not sent again")

	# 7) notes: each person reads their own, with the others' names (not "You" for nation 1)
	var na: int = nids[0]
	for k in events: (events[k] as Array).clear()
	hs.m.form_alliance(nb, nc)
	_ok(_has_note(events[2], "You are now allied with P3") and _has_note(events[3], "You are now allied with P2"), "both new allies get the alliance note with the other's name")
	_ok(not _has_note(events[1], "allied"), "nation 1's person doesn't get it")
	hs.m.end_alliance(nb, nc, nb)
	_ok(_has_note(events[2], "You broke the alliance with P3") and _has_note(events[3], "P2 betrayed you"), "the traitor and the victim each get their own note")
	for k in events: (events[k] as Array).clear()
	hs.m.notify_to(nb, "%s did something" % hs.m._nname_to(na, nb), "info")
	_ok(_has_note(events[2], "P1 did something"), "nation 1 is named, not \"You\", in another person's note")
	# a nuke at P1: one launch note for P1 (from the host), none made up again by the viewer
	hs.m.nations[nb].gold = 1e12
	var silo_ok := false
	for t2 in range(hs.m.owner_map.size()):
		if hs.m.owner_map[t2] == nb and hs.m.build_req(5, t2, nb) == "":
			hs.m._ai_place_budget = 100
			if hs.m.try_build(5, t2, nb):
				silo_ok = true
				break
	for st in hs.m.structs: st.bt = 0.0
	hs.m._sv += 1
	for k in events: (events[k] as Array).clear()
	var vnotes0: int = vs[0].m.notes.size()
	var target := _own_tile(hs.m, na)
	clients[2].send_intent({"type": "nuke", "kind": "atom", "tile": target, "icbm": false})
	var launch_notes := 0
	for e in vs[0].m.notes.slice(0, vs[0].m.notes.size() - vnotes0) if vs[0].m.notes.size() > vnotes0 else []:
		if str(e.text).contains("launched"): launch_notes += 1
	_ok(silo_ok and _has_note(events[1], "P2 launched a") and _has_note(events[1], "at you"), "P1 gets the host's launch note (silo %s)" % silo_ok)
	_ok(launch_notes <= 1, "the viewer doesn't add a second launch note (%d)" % launch_notes)
	_ok(_has_note(events[2], "launched at P1"), "P2 gets its own launch note naming P1")

	# 8) warship fire on the Luau path reaches both people
	if ws_ok:
		var hws2: Dictionary = hs.m.warships[hs.m.warships.size() - 1]
		var enemy := {"o": nb, "pos": Vector2(hws2.pos) + Vector2(2, 0), "home": int(hws2.home), "hp": 1000.0, "vet": 0, "kills": 0, "tgt": Vector2(hws2.pos), "cd": 0.0}
		if hs.m.owner_map[int(enemy.pos.y) * hs.m.W + int(enemy.pos.x)] != hs.m.WATER: enemy.pos = Vector2(hws2.pos)
		hs.m.sim_ws.init_ship(enemy)
		enemy["patrol"] = enemy.pos
		hs.m.warships.append(enemy)
		for k in events: (events[k] as Array).clear()
		var lc0: int = hs.m.sim_ws.luau_calls
		hs.step(40)
		var shot := {2: false, 3: false}
		for k in [2, 3]:
			for e in events[k]:
				if str(e.get("type", "")) == "sfx" and str(e.get("key", "")) == "warship_shot": shot[k] = true
		_ok(shot[2] and shot[3], "both warship owners hear the shots (P2 %s, P3 %s; Luau ticks %d)" % [shot[2], shot[3], hs.m.sim_ws.luau_calls - lc0])

	# 9) each person's own Arsenal: P1 sent Rapid Reload and Artillery, P2 only Mega and Reinforcements
	var ul1: Array = hs.m.nations[na].get("unlocked", [])
	var ul2: Array = hs.m.nations[nb].get("unlocked", [])
	_ok(ul1.has("reload") and ul1.has("art") and not ul1.has("no_such_item"), "the server keeps P1's own unlocks, known ids only (%s)" % str(ul1))
	var own2: Array = vs[1].m.save.get("unlocked", [])
	_ok(not ul2.has("art") and ul2.all(func(id): return id in own2), "P2 has only what its own save lists, nothing by default (%s)" % str(ul2))
	_ok(hs.m.build_req(10, _own_tile(hs.m, nb), nb).begins_with("Locked"), "the server refuses Artillery for P2")
	_ok(not hs.m.build_req(10, _own_tile(hs.m, na), na).begins_with("Locked"), "and allows it for P1")
	var art0 := _count(hs.m, nb, 10)
	hs.m.nations[nb].gold = 1e12
	clients[2].send_intent({"type": "build", "kind": "artillery", "tile": _own_tile(vs[1].m, 1)})
	hs.step(2)
	_ok(_count(hs.m, nb, 10) == art0, "a spoofed Artillery order from P2 builds nothing")
	_ok(hs.m.rapid_reload(na) and not hs.m.rapid_reload(nb) and not hs.m.rapid_reload(nids[2]), "Rapid Reload for P1 only")
	var fake1 := {"o": na, "k": 5, "tile": 0, "level": 1}
	var fake2 := {"o": nb, "k": 5, "tile": 0, "level": 1}
	_ok(hs.m.sim_ars.shot_stamp(fake1) < hs.m.sim_ars.shot_stamp(fake2), "P1's silo shot is stamped earlier (reloads faster)")
	var t0: int = vs[0].m.sim_atk.tick
	_ok(t0 >= 0 and not vs[0].m.unlocked_for(2, "reload"), "a viewer answers only for itself")

	# 10) donation cooldowns are each person's own (were nation 1's only)
	var ncc: int = nids[2]
	hs.m.form_alliance(nb, ncc)
	hs.m.form_alliance(na, ncc)
	hs.m.nations[nb].troops = 50000.0
	hs.m.nations[na].troops = 50000.0
	for k in events: (events[k] as Array).clear()
	var tb0: float = float(hs.m.nations[nb].troops)
	clients[2].send_intent({"type": "donate", "target": NetRep.swap_id(ncc, nb), "troops": 1000.0})
	hs.step(1)
	var tb1: float = float(hs.m.nations[nb].troops)
	_ok(tb1 < tb0 and hs.m.donate_cd(nb) > 0.0 and hs.m.donate_cd(na) == 0.0, "P2's donation starts P2's cooldown only (%.0f -> %.0f)" % [tb0, tb1])
	clients[2].send_intent({"type": "donate", "target": NetRep.swap_id(ncc, nb), "troops": 1000.0})
	hs.step(1)
	_ok(float(hs.m.nations[nb].troops) >= tb1 - 1.0 and _has_note(events[2], "Troop donation on cooldown"), "a second one from P2 is refused, and P2 is told")
	var ta0: float = float(hs.m.nations[na].troops)
	clients[1].send_intent({"type": "donate", "target": NetRep.swap_id(ncc, na), "troops": 1000.0})
	hs.step(1)
	_ok(float(hs.m.nations[na].troops) < ta0, "P1 can still donate")
	clients[2].send_intent({"type": "donate_gold", "target": NetRep.swap_id(ncc, nb)})
	hs.step(1)
	_ok(hs.m.donate_cd(nb, true) > 0.0 and hs.m.donate_cd(na, true) == 0.0, "gold donation cooldown is P2's own")
	hs.step(4)
	_ok(vs[1].m.donate_cd(1) > 0.0 and vs[0].m.donate_cd(1) > 0.0 and vs[2].m.donate_cd(1) == 0.0, "each viewer sees its own cooldown (P2 %.1f, P1 %.1f, P3 %.1f)" % [vs[1].m.donate_cd(1), vs[0].m.donate_cd(1), vs[2].m.donate_cd(1)])
	hs.step(int(hs.m.DONATE_CD * 10.0) + 2)
	_ok(hs.m.donate_cd(nb) == 0.0 and hs.m.donate_cd(nb, true) == 0.0, "the cooldown runs out")

	# 11) online Stars: worked out per person on the match server, 2x from their own unlocks; viewers are told the
	# server pays them (so they don't ask for solo Stars)
	host.awards_stars = true
	host._send_hello(1)
	_ok(bool(vs[0].m.net_hello.get("awards", false)), "viewers learn the server pays the Stars")
	var s1: int = hs.m.online_stars(na, 1, 1200, int(host.peak_land.get(na, 0)))
	var s3: int = hs.m.online_stars(na, 3, 1200, int(host.peak_land.get(na, 0)))
	_ok(s1 > s3 and s3 > 0 and int(host.peak_land.get(na, 0)) > 0, "first place pays more than third (%d, %d; peak %d tiles)" % [s1, s3, int(host.peak_land.get(na, 0))])
	var ul_b: Array = hs.m.nations[nb].unlocked
	var plain: int = hs.m.online_stars(nb, 2, 600, 500)
	ul_b.append("x2")
	_ok(hs.m.online_stars(nb, 2, 600, 500) == plain * 2, "2x Stars doubles an online payout (%d)" % plain)
	ul_b.erase("x2")
	hs.m.nations[nb]["conq"] = 2
	_ok(hs.m.online_stars(nb, 2, 600, 500) > plain, "conquests count for the person who made them")

	print("net public: %d failures" % fails)
	print("NET_PUBLIC_TEST %s fails=%d" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails > 0 else 0)
