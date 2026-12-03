# The incoming-nuke banner online (owner 2026-12-03 "Fix", the banner's MIRV arrival time; the fix itself is 2dd36f1,
# tests/test_nuke_banner.gd covers solo). A host nation fires a MIRV at Alice, who only watches: her banner counts to
# the same impact_tick the host works out (split + the aim warhead's flight, not the bus's own aim time), and after
# the split to the earliest warhead's real landing tick, as on the host. Client side only: the missile rows travel
# whole (net/rep.gd LISTS), so the viewer has lt, ft, nk and the arc.
#   godot --headless --path . -s res://tests/test_net_nuke_banner.gd
extends SceneTree
const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
var _client = null
var fails := 0
func _ok(c: bool, w: String) -> void:
	if not c: fails += 1
	print(("  ok   " if c else "  FAIL ") + w)
func ha_on(_ha, pkt: PackedByteArray) -> void:
	if _client != null: _client.on_message(pkt)
func _secs(text: String) -> int:
	var i := text.find("in ")
	return -1 if i < 0 else int(text.substr(i + 3).to_int())
func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async()
	var host := Host.new(hs.m, func(_p: int, pkt: PackedByteArray) -> void: ha_on(ha, pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	_client = Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	_client.join("Alice")
	var m = hs.m
	var ta: int = m._find_spawn_tile(m.W / 2, m.H / 2)
	_client.send_intent({"type": "spawn", "tile": ta})
	m.state = "play"; m.deploy_t = 0.0; m.peace = 0.0
	m.begin_shields()
	hs.step(60)
	var alice: int = m.owner_map[ta]
	_ok(alice == 1, "Alice holds her spawn (host id %d)" % alice)
	# farthest bot with land, gets a silo and fires a MIRV at Alice
	var bot := -1; var best := 0.0
	for id in range(2, m.nations.size()):
		if id == alice or not m.nations[id].alive or m.nations[id].land < 100: continue
		var c: int = m._pt_center(id)
		if c < 0: continue
		var d := Vector2(c % m.W, c / m.W).distance_to(Vector2(ta % m.W, ta / m.W))
		if d > best and d < m.W * 0.45: best = d; bot = id
	_ok(bot > 0, "bot %d %.0f tiles away" % [bot, best])
	m.nations[bot].gold = 1e13
	var st: int = m._pt_free_land_near(bot, m._pt_center(bot), 30)
	m._struct_add(5, st, bot)
	m.struct_at[st].bt = 0.0
	for s in m.structs.duplicate():
		if s.k == 4: m._struct_remove(s)
	m.no_cd = true
	m.icbm_mode = false
	var n0: int = m.missiles.size()
	_ok(m.launch_nuke(bot, 9, ta) and m.missiles.size() == n0 + 1, "bot launched a MIRV at Alice")
	var bus = m.missiles[n0]
	var hstate := RWGameState.new(m)
	var host_est: int = int(hstate.nukes()[int(bus.cuid)].impact_tick)
	hs.step(2)
	var vstate := RWGameState.new(ha.m)
	vstate.local_owner = 1
	var ctx := UICtx.new(); ctx.state = vstate
	var banner := AlertBanner.new(ctx); root.add_child(banner)
	var vb = null
	for u in vstate.nukes():
		var n = vstate.nukes()[u]
		if int(n.kind) == SimRules.N_MIRV: vb = n
	_ok(vb != null, "viewer lists the MIRV bus")
	if vb == null: quit(1); return
	_ok(int(vb.impact_tick) == host_est, "viewer impact_tick %d == host %d (bus old %d)" % [int(vb.impact_tick), host_est, int(bus.lt) + int(bus.ft)])
	_ok(banner.track(int(vb.uid))[0], "viewer banner tracks it")
	banner._refresh()
	print("  viewer text: ", banner._detail.text, " render_tick ", ctx.render_tick(), " host tick ", m.sim_atk.tick)
	var want := maxi(0, int(ceil((host_est - ctx.render_tick()) / Defs.TICK_RATE)))
	_ok(_secs(banner._detail.text) == want, "viewer shows %ds (want %d)" % [_secs(banner._detail.text), want])
	var g := 0
	while m.missiles.has(bus) and g < 2000: hs.step(1); g += 1
	hs.step(1)
	var first := 1 << 30
	for w in m.missiles:
		if int(w.get("nk", 0)) == SimRules.N_WARHEAD: first = mini(first, int(w.lt) + int(w.ft))
	var vfirst := 1 << 30; var cnt := 0
	for u in vstate.nukes():
		var n = vstate.nukes()[u]
		if int(n.kind) == SimRules.N_WARHEAD: vfirst = mini(vfirst, int(n.impact_tick)); cnt += 1
	_ok(cnt > 0 and vfirst == first, "after split viewer earliest warhead %d == host %d (%d warheads), est was %d" % [vfirst, first, cnt, host_est])
	banner.resolve(int(vb.uid))
	for u in vstate.nukes(): banner.track(int(u))
	banner._refresh()
	print("  viewer text after split: ", banner._detail.text)
	_ok(_secs(banner._detail.text) == maxi(0, int(ceil((first - ctx.render_tick()) / Defs.TICK_RATE))), "viewer banner counts to the earliest warhead")
	print("NET_NUKE_BANNER_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	for h in [hs, ha]:
		h.m.queue_free()
	quit(fails)
