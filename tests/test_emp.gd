# EMP + Bunker (owner 2026-12-07): the pulse shuts structures for 30 s without killing anyone; Bunkers shield what they cover;
# only SAMs of level 2+ shoot it down and that slot reloads 2x as long (Rapid Reload: 0.75x of that).
#   godot --headless --path . -s res://tests/test_emp.gd         (also NO_LUAU_SIM=1; the EMP_HASH lines must match)
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _land_near(m, o: int, from: int, dist: int) -> int:
	# an owned-by-o land tile about `dist` tiles from `from`, else -1
	var W: int = m.W
	for r in range(dist, dist + 14):
		for t in [from + r, from - r, from + r * W, from - r * W]:
			if t >= 0 and t < W * m.H and m.owner_map[t] == o and not m.struct_at.has(t):
				return t
	return -1


func _run() -> void:
	var R = SimRules
	_check(R.N_EMP == 9 and R.NUKE_KIND_OF[18] == 9 and is_equal_approx(R.NUKE_COST[R.N_EMP], 1500000.0), "EMP is nuke kind 9, build id 18, 1.5M gold")
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	m.peace = 0.0
	for i in 200:
		m._sim_tick_whole()
	# the attacker is nation `a`; the victim `v` is another living nation with land
	var a := 0
	var v := 0
	for id in range(1, m.nations.size()):
		if m.nations[id].alive and m.nations[id].land > 50 and m.kind_of(id) != R.KIND_TRIBE:
			if a == 0: a = id
			elif v == 0 and not m.allied(a, id): v = id
	_check(a > 0 and v > 0, "two nations to play with (%d, %d)" % [a, v])
	var centre: int = int(m.sim_cap.caps[v].tile) if m.sim_cap != null and m.sim_cap.on and m.sim_cap.has_capital(v) else -1
	_check(centre >= 0, "victim has a capital (%d)" % centre)
	# drop structures of the victim near its capital: a SAM, a port, a defense post, a city, and a far silo
	var W: int = m.W
	var kinds := {4: 3, 1: 4, 3: 5, 0: 6, 5: 7}
	var placed := {}
	for k in kinds:
		var t := _land_near(m, v, centre, int(kinds[k]))
		if t < 0:
			continue
		m._struct_add(k, t, v)
		m.struct_at[t].bt = 0.0
		placed[k] = m.struct_at[t]
	_check(placed.size() == 5, "five structures placed (%d)" % placed.size())
	var cp: Vector2 = Vector2(centre % W + 0.5, centre / W + 0.5)
	var rad: float = R.NUKE_OUTER_FULL[R.N_EMP] / m.sim_rules.k_lin
	var land0: int = m.nations[v].land
	var troops0: float = m.nations[v].troops
	var shut: int = m.sim_ars.emp_blast(a, cp, rad)
	_check(shut == 3 and float(placed[4].bt) == R.EMP_SECS and float(placed[1].bt) == R.EMP_SECS and float(placed[5].bt) == R.EMP_SECS, "SAM, port and silo are shut for %d s (%d shut)" % [int(R.EMP_SECS), shut])
	_check(float(placed[3].bt) == 0.0 and float(placed[0].bt) == 0.0, "defense post and city are left alone")
	_check(float(m.struct_at[centre].get("bt", 0.0)) == 0.0, "the capital is left alone")
	_check(m.nations[v].land == land0 and is_equal_approx(float(m.nations[v].troops), troops0), "no land or troops lost")
	# 30 s later (300 ticks) they work again
	for i in 305:
		m._sim_tick_whole()
	_check(float(placed[4].bt) <= 0.0 and float(placed[1].bt) <= 0.0, "after 30 s the structures work again")
	# a finished Bunker covers what is near it, a Bunker still being built covers nothing
	var tb := _land_near(m, v, centre, 4)
	m._struct_add(17, tb, v)
	m.struct_at[tb].bt = 0.0
	var shut2: int = m.sim_ars.emp_blast(a, cp, rad)
	var covered := 0
	for k in [4, 1, 5]:
		if float(placed[k].bt) > 0.0: covered += 1
	_check(shut2 == 0 and covered == 0, "a working Bunker shields the structures near it (%d shut)" % shut2)
	m.struct_at[tb].bt = 5.0
	var shut3: int = m.sim_ars.emp_blast(a, cp, rad)
	_check(shut3 == 3, "a Bunker still under construction shields nobody (%d shut)" % shut3)
	for k in [4, 1, 5]:
		placed[k].bt = 0.0
	# allies and the owner's own structures are never shut by their own EMP
	var own_sam = null
	var to := _land_near(m, a, int(m.sim_cap.caps[a].tile), 3)
	if to >= 0:
		m._struct_add(4, to, a)
		m.struct_at[to].bt = 0.0
		own_sam = m.struct_at[to]
		var ta: Vector2 = Vector2(to % W + 0.5, to / W + 0.5)
		m.sim_ars.emp_blast(a, ta, rad)
		_check(float(own_sam.bt) == 0.0, "an EMP never shuts its owner's own structures")
	# SAM rules: level 1 can't shoot an EMP, level 2 can, and the slot is then busy twice as long
	var sam = placed[4]
	sam.level = 1
	m.sim_ars.fire_shot(sam, true)
	var t0: int = m.sim_ars.now()
	_check(int(sam.shots[0]) == t0 + R.RELOAD_TICKS[4], "a shot at an EMP is stamped a reload late: the slot is busy 2x as long")
	sam.shots.clear()
	m.sim_ars.fire_shot(sam, false)
	_check(int(sam.shots[0]) == t0, "a shot at anything else is stamped now (normal reload)")
	_check(m.nuke_cost(18, a) == 1500000.0, "EMP costs 1.5M gold")
	m.traitor[a] = 1_000_000_000
	_check(is_equal_approx(m.nuke_cost(18, a), 1500000.0 * R.TRAITOR_EMP_COST_MULT), "a traitor pays 80%% for an EMP (%s)" % str(m.nuke_cost(18, a)))
	_check(is_equal_approx(m.nuke_cost(7, a), 750000.0 * R.TRAITOR_NUKE_COST_MULT), "and 85%% for an atom bomb")
	m.traitor.erase(a)
	# a real flight from a silo: level 1 SAM can't stop it, the targets go dark, nothing is killed
	var ts := -1
	for t in m.W * m.H:
		if m.owner_map[t] == a and not m.struct_at.has(t):
			ts = t
			break
	_check(ts >= 0, "a spot for the attacker's silo (%d)" % ts)
	m._struct_add(5, ts, a)
	m.struct_at[ts].bt = 0.0
	m.nations[a].gold = 1e9
	for k in [4, 1, 5]:
		placed[k].bt = 0.0
		placed[k].erase("emp")
	sam.level = 1
	sam.shots.clear()
	m._struct_remove(m.struct_at[tb])  # (no Bunker around for the flights)
	m.sim_ars.luau_reset() if m.sim_ars.has_method("luau_reset") else null
	print("PH0 ", hash(m.owner_map), " ", int(m.sim_ars.now()), " ", int(_gold(m)), " rng=", m.rng.state)
	var launched: bool = m.launch_nuke(a, 18, centre)
	_check(launched, "an EMP launches from a silo at the victim's capital tile")
	var seen_shut := false
	var sam_shot := false
	for i in 1500:
		m._sim_tick_whole()
		if float(placed[4].bt) > 0.0 and placed[4].get("emp", false):
			seen_shut = true
			break
	_check(seen_shut, "the flight ends with the victim's SAM shut (level 1 SAM could not shoot it down)")
	print("PH1 ", hash(m.owner_map), " ", int(m.sim_ars.now()), " ", int(_gold(m)), " rng=", m.rng.state, " ms=", m.missiles.size())
	var emps := 0
	for ms in m.missiles:
		if int(ms.nk) == R.N_EMP: emps += 1
	_check(emps == 0, "the missile is gone (nothing else of the EMP is left in flight)")
	# a level 2 SAM does shoot it down, and its slot is then busy for 2x the reload
	for k in [4, 1, 5]:
		placed[k].bt = 0.0
		placed[k].erase("emp")
	sam.level = 2
	sam.shots.clear()
	for i in 200:
		m._sim_tick_whole()
	var launched2: bool = m.launch_nuke(a, 18, centre)
	var down := false
	var fired_at := -1
	for i in 1500:
		m._sim_tick_whole()
		if fired_at < 0 and not sam.shots.is_empty():
			fired_at = m.sim_ars.now()
		if m.missiles.is_empty():
			down = true
			break
	_check(launched2 and down and float(placed[4].bt) <= 0.0 and fired_at >= 0, "a level 2 SAM shoots the EMP down: nothing is shut")
	_check(not sam.shots.is_empty() and int(sam.shots[0]) + 2 * R.RELOAD_TICKS[4] > m.sim_ars.now() - 2, "and that slot is busy 2x as long (shot stamped %d, now %d)" % [int(sam.shots[0]), m.sim_ars.now()])
	# CUSTOM (owner 2026-12-09): a SAM that shot down any other bomb can't shoot an EMP down for 10 s after
	for k in [4, 1, 5]:
		placed[k].bt = 0.0
		placed[k].erase("emp")
	sam.level = 3
	sam.shots.clear()
	m.struct_at[ts].level = 3
	m.struct_at[ts].shots.clear()
	for i in 300:
		m._sim_tick_whole()
	var okb: bool = m.launch_nuke(a, 7, centre)
	var oke: bool = m.launch_nuke(a, 18, centre)
	_check(okb and oke, "an atom bomb and an EMP both leave a level 3 silo")
	var atom_down := -1
	var emp_end := -1
	var emp_shut := false
	var t_now := 0
	for i in 2500:
		m._sim_tick_whole()
		t_now = m.sim_ars.now()
		var has_atom := false
		var has_emp := false
		for ms in m.missiles:
			if int(ms.nk) == R.N_EMP: has_emp = true
			else: has_atom = true
		if atom_down < 0 and not has_atom: atom_down = t_now
		if float(placed[4].bt) > 0.0 and placed[4].get("emp", false): emp_shut = true
		if emp_end < 0 and not has_emp:
			emp_end = t_now
			for k in 3:
				m._sim_tick_whole()
				if float(placed[4].bt) > 0.0 and placed[4].get("emp", false): emp_shut = true
			break
	print("LOCK atom_down=", atom_down, " emp_end=", emp_end, " emp_shut=", emp_shut)
	if atom_down >= 0 and emp_end >= atom_down and emp_end - atom_down <= R.SAM_EMP_LOCK_TICKS:
		_check(emp_shut, "within 10 s of shooting down a bomb the SAM lets the EMP through (it shut the SAM)")
	else:
		_check(false, "the atom bomb was shot down first and the EMP landed within 10 s of it (atom %d, emp %d)" % [atom_down, emp_end])
	print("EMP_HASH ", hash(m.owner_map), " bt=", _bt_sum(m))
	_done()


func _gold(m) -> float:
	var g := 0.0
	for n in m.nations: g += float(n.get("gold", 0.0))
	return g


func _sams(m, a: int) -> String:
	var out := []
	for st in m.structs:
		if int(st.k) == 4 and int(st.o) != a and not m.allied(int(st.o), a):
			out.append("%d:L%d bt=%.1f" % [int(st.o), int(st.level), float(st.get("bt", 0.0))])
	return str(out)


func _bt_sum(m) -> int:
	var n := 0
	for st in m.structs:
		if float(st.get("bt", 0.0)) > 0.0: n += 1
	return n


func _done() -> void:
	print("EMP_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails else 0)
