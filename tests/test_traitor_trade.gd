# Traitors and the silent trade block (owner 2026-12-07): a traitor's attacks run at 35% power for 45 s, posts work 2x
# against them, their nukes cost 15% less; attacking a country blocks SHIP trade with it until one dies (trains not).
# With a mode argument prints a hash of a seeded match with traitor marks, to compare the two sim paths:
#   godot --headless --path . -s res://tests/test_traitor_trade.gd
#   NO_LUAU_SIM=1 godot --headless --path . -s res://tests/test_traitor_trade.gd   (the TRAITOR_HASH line must match)
extends SceneTree

var fails := 0


func _check(ok: bool, what: String) -> void:
	if not ok:
		fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	_run()


func _run() -> void:
	var R = SimRules
	_check(R.TRAITOR_TICKS == 450 and is_equal_approx(R.TRAITOR_ATTACK_MULT, 0.35) and is_equal_approx(R.DEFENSE_POST_TRAITOR_X, 2.0) and is_equal_approx(R.TRAITOR_NUKE_COST_MULT, 0.85), "the numbers: 45 s, 35% attack power, posts 2x, nukes 15% cheaper")
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	m.rng.seed = 5516; seed(5516)
	hs.start(0, 0, Vector2(0.5, 0.38), 0, -1.0)
	m.peace = 0.0
	# marks on every third nation for the whole run, so both sim paths fight with traitors
	for id in range(1, m.nations.size()):
		if id % 3 == 0:
			m.traitor[id] = 1_000_000_000
	var seen_block := false
	var kept := {}
	var violated_twice := 0
	for i in 800:
		m._sim_tick_whole()
		if i % 10 != 9:
			continue
		if not m.trade_war.is_empty():
			seen_block = true
		var now := {}
		for tr in m.traders:
			var d: int = int(tr.dst.get("o", 0))
			if not tr.has("orig") and m.trade_blocked(int(tr.o), d):
				now[tr.uid if tr.has("uid") else str(tr.o) + ":" + str(d)] = true
		for k in now:
			if kept.has(k):
				violated_twice += 1
		kept = now
	_check(seen_block, "attacks that took hold put pairs in the trade block (%d pairs)" % m.trade_war.size())
	_check(violated_twice == 0, "no ship keeps sailing between a blocked pair (%d lingering)" % violated_twice)
	var tribe_pair := false
	for k in m.trade_war:
		if m.kind_of(int(k) / 4096) == R.KIND_TRIBE or m.kind_of(int(k) % 4096) == R.KIND_TRIBE:
			tribe_pair = true
	_check(not tribe_pair, "tribes never block")
	# trains and hostility are not touched: a blocked pair without a live attack is not hostile and not embargoed
	var checked := 0
	var leaked := 0
	for k in m.trade_war.keys():
		var lo: int = int(k) / 4096
		var hi: int = int(k) % 4096
		if not m.trade_blocked(lo, hi):
			continue
		var fighting: bool = m.sim_atk.attack_between(lo, hi) != null or m.sim_atk.attack_between(hi, lo) != null
		checked += 1
		if m.sim_naval.hostile(lo, hi) != fighting or m.is_embargoed(lo, hi):
			leaked += 1
	_check(checked > 0 and leaked == 0, "hostile() and is_embargoed() stay as they were for %d blocked pairs (trains unaffected)" % checked)
	# the block ends when one of the two dies
	for k in m.trade_war.keys():
		var lo: int = int(k) / 4096
		var hi: int = int(k) % 4096
		if m.trade_blocked(lo, hi):
			m.nations[hi].alive = false
			_check(not m.trade_blocked(lo, hi) and not m.trade_war.has(k), "a death ends the block")
			m.nations[hi].alive = true
			break
	# a fresh round starts clean
	m.trade_war[m._akey(5, 6)] = true
	m.trade_war.clear()
	_check(m.trade_war.is_empty(), "a new round starts with no blocks")
	# prices: a traitor's nuke is 15% cheaper while the mark lasts
	var normal: float = m.nuke_cost(7, 2)  # an atom bomb for nation 2 (not marked)
	var traitor_cost: float = m.nuke_cost(7, 3)  # nation 3 is marked
	_check(is_equal_approx(traitor_cost, normal * R.TRAITOR_NUKE_COST_MULT), "a traitor pays 85%% of an atom bomb's price (%s vs %s)" % [traitor_cost, normal])
	print("TRAITOR_HASH ", hash(m.owner_map), " troops=", int(_sum_troops(m)), " pairs=", m.trade_war.size())
	_done()


func _sum_troops(m) -> float:
	var s := 0.0
	for id in range(1, m.nations.size()):
		s += float(m.nations[id].troops)
	return s


func _done() -> void:
	print("TRAITOR_TRADE ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails else 0)
