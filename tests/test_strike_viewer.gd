# Railgun slugs and warship shells draw in single-player and on multiplayer viewers (owner reports 2026-12-02,
# "slug beams don't show", "multiplayer warship pellets are invisible"). The host never sent the Arsenal's
# munitions or the warships' shells to viewers (net/rep.gd had no list for them), and a viewer never ran
# sim/arsenal.gd launch_strike, where the railgun's flash is added. Now NetRep sends "munitions" and "wshells",
# a viewer adds a flash for each new slug, and a slug draws as upstream's munitions with a trail (a line from the
# gun to the slug in the owner's colour), its sprite and the target ring.
#   godot --headless --path . -s tests/test_strike_viewer.gd
# 1. single-player: a slug from the player's railgun is in flight with its flash; the unit layer draws its trail
#    and a transport's shell;
# 2. viewer: both through NetRep: the slug (with its ticks flown), a flash for it, the shell as a plain record
#    with its target's uid; the unit layer draws the trail and the shell; the flash fades on the viewer's clock;
#    a slug already in flight in a later packet adds no second flash.
extends SceneTree

const NetRep = preload("res://net/rep.gd")
const Motion := preload("res://client/map/viewer_motion.gd")

var fails := 0
var checks := 0
var ul: UnitLayer


func _check(ok: bool, what: String) -> void:
	checks += 1
	if not ok: fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	call_deferred("_run")


func _draw_once(m) -> bool:
	var done := [false]
	var node := Node2D.new()
	node.draw.connect(func() -> void:
		ul.g = m
		ul.draw(node)
		done[0] = true)
	root.add_child(node)
	node.queue_redraw()
	for _i in 3:
		await process_frame
	node.queue_free()
	return done[0]


func _boat(m, at: Vector2) -> Dictionary:
	var pts := PackedVector2Array([at * m.TS, (at + Vector2(6, 0)) * m.TS])
	m.boat_uid += 1
	return {"a": 3, "troops": 500.0, "pts": pts, "cum": PackedFloat32Array([0.0, 6.0 * m.TS]), "d": 0.0, "dest": 0, "sid": 0, "uid": m.boat_uid}


func _run() -> void:
	var host = load("res://sim/headless_sim.gd").new(self)
	var view = load("res://sim/headless_sim.gd").new(self)
	await host.ready_async()
	await view.ready_async()
	host.start(0, 0, Vector2(0.5, 0.38), 40, 5e12)
	view.start(0, 0, Vector2(0.5, 0.38), 40, 5e12)
	var hm = host.m
	var vm = view.m
	host.step(60)
	hm.set_speed(0)
	vm.set_speed(0)
	var W: int = hm.W
	# a player tile with enemy land 12 tiles east or west
	var from := -1
	var to := -1
	for i in range(0, hm.owner_map.size(), 3):
		if hm.owner_map[i] != hm.PLAYER: continue
		for d in [12, -12, 12 * W, -12 * W]:
			var j: int = i + d
			if j >= 0 and j < hm.owner_map.size() and hm.owner_map[j] > 1 and not hm.allied(hm.PLAYER, hm.owner_map[j]):
				from = i; to = j; break
		if from >= 0: break
	_check(from >= 0, "found a player tile 12 tiles from enemy land")
	if from < 0:
		quit(1); return
	for mm in [hm, vm]:
		mm.cam.position = Vector2(from % W + 0.5, from / W + 0.5) * mm.TS
		mm.cam.zoom = Vector2(3, 3)
		mm.cam.force_update_scroll()
	ul = UnitLayer.new(hm)

	# ---- 1. single-player
	hm._struct_add(15, from, hm.PLAYER)
	hm.struct_at[from].bt = 0.0
	hm.god_mode = true
	hm.beams.clear()
	var ok: bool = hm.fire_railgun(hm.PLAYER, to)
	hm.god_mode = false
	_check(ok, "the railgun fires a slug")
	var slugs: Array = hm.sim_ars.munitions.filter(func(x): return int(x.nk) == SimRules.N_SLUG)
	_check(slugs.size() == 1, "one slug in flight (%d)" % slugs.size())
	_check(hm.beams.size() == 1, "the railgun's flash is up")
	var bt := _boat(hm, Vector2(from % W + 0.5, from / W + 0.5) + Vector2(4, 4))
	hm.boats.append(bt)
	var shooter := {"o": 2, "pos": Vector2(from % W + 0.5, from / W + 0.5)}
	hm.sim_ws.shells.append({"shooter": shooter, "o": 2, "target": {"kind": "boat", "ref": bt}, "t1": hm.sim_atk.tick + 6,
		"dmg": 10, "from": shooter.pos, "t0": hm.sim_atk.tick})
	_check(await _draw_once(hm), "single-player: the unit layer's draw runs to its end")
	_check(ul.slugs_drawn == 1, "single-player: the slug's trail is drawn (%d)" % ul.slugs_drawn)
	_check(ul.shells_drawn == 1, "single-player: the warship shell is drawn (%d)" % ul.shells_drawn)

	# ---- 2. viewer
	var motion := Motion.new()
	vm.beams.clear()
	vm.wshells.clear()
	vm.sim_ars.munitions.clear()
	var pkt: PackedByteArray = NetRep.encode_lists(hm, 1, ["boats", "munitions", "wshells"], {})
	vm.net_remote = true
	NetRep.apply_lists(vm, pkt, motion.update)
	var vs: Array = vm.sim_ars.munitions.filter(func(x): return int(x.nk) == SimRules.N_SLUG)
	_check(vs.size() == 1 and vs[0].has("t") and vs[0].from == slugs[0].from and vs[0].to == slugs[0].to, "viewer: the slug arrives with its ticks flown")
	_check(vm.beams.size() == 1 and vm.beams[0].a == slugs[0].from, "viewer: the railgun's flash is added")
	_check(vm.wshells.size() == 1 and int(vm.wshells[0].tid) == int(bt.uid) and int(vm.wshells[0].tk) == 0, "viewer: the shell arrives with its target's uid")
	_check(await _draw_once(vm), "viewer: the unit layer's draw runs to its end")
	_check(ul.slugs_drawn == 1, "viewer: the slug's trail is drawn (%d)" % ul.slugs_drawn)
	_check(ul.shells_drawn == 1, "viewer: the warship shell is drawn (%d)" % ul.shells_drawn)
	# the same slug in the next packet: no second flash; the flash fades on the viewer's clock
	NetRep.apply_lists(vm, NetRep.encode_lists(hm, 1, ["munitions"], {}), motion.update)
	_check(vm.beams.size() == 1, "viewer: a slug already in flight adds no second flash")
	vm._tick_beams(0.7)
	_check(vm.beams.is_empty(), "viewer: the flash fades")
	vm.net_remote = false

	_check(checks == 15, "every check ran (%d of 15)" % checks)
	print("test_strike_viewer: fails=%d" % fails)
	quit(1 if fails > 0 else 0)
