# Transport wakes draw in single-player and on multiplayer viewers (owner report 2026-12-02, "Fix boat wakes").
# client/map/unit_layer.gd typed a ship's route `cum` as PackedFloat64Array, but every route is built as a
# PackedFloat32Array (sim, economy, shop) and keeps that type through the net records, so the typed assignment
# failed: no wake, and the rest of the unit layer's frame (trains, trade ships, warships, munitions) was cut off.
#   godot --headless --path . -s tests/test_boat_wakes.gd
# 1. single-player: a transport part way along its route has a wake from its launch to the ship, and the whole
#    unit layer draw runs to its end;
# 2. multiplayer viewer: the same transport sent through NetRep (full record, then the light per-tick record)
#    keeps its route type, has the same wake, and the draw runs to its end.
extends SceneTree

var fails := 0
var checks := 0
var m
var ul: UnitLayer
var drawn = null


func _check(ok: bool, what: String) -> void:
	checks += 1
	if not ok: fails += 1
	print(("  ok   " if ok else "  FAIL ") + what)


func _initialize() -> void:
	call_deferred("_run")


## A transport of nation 1 on a straight route of `n` legs from the screen centre, `frac` of the way along.
func _boat(n: int, frac: float) -> Dictionary:
	var c: Vector2 = m.cam.position if m.cam else Vector2(m.W, m.H) * 0.5 * m.TS
	var pts := PackedVector2Array()
	for i in n + 1:
		pts.append(c + Vector2(float(i) * 2.0 * m.TS, 0.0))
	var cum := PackedFloat32Array([0.0])
	for i in range(1, pts.size()): cum.append(cum[i - 1] + pts[i].distance_to(pts[i - 1]))
	m.boat_uid += 1
	return {"a": 1, "troops": 500.0, "pts": pts, "cum": cum, "d": cum[cum.size() - 1] * frac, "dest": 0, "sid": 0, "uid": m.boat_uid}


## One real frame of the unit layer: the number of wakes it laid out (null if its draw broke off).
func _draw_once():
	drawn = null
	var node := Node2D.new()
	node.draw.connect(func() -> void:
		drawn = ul.draw(node))
	root.add_child(node)
	node.queue_redraw()
	for _i in 3:
		await process_frame
	node.queue_free()
	return drawn


func _wake_ok(bt: Dictionary, what: String) -> void:
	var bp: Array = ul._draw_boat_pos(bt)
	var cur: Vector2 = m._screen_of(bp[0])
	var line: PackedVector2Array = ul.wake_line(bt, cur)
	_check(line.size() >= 3, "%s: the wake has the launch, the legs sailed and the ship (%d points)" % [what, line.size()])
	_check(line.size() >= 2 and line[0].distance_to(m._screen_of((bt.pts as PackedVector2Array)[0])) < 0.01, "%s: the wake starts at the launch" % what)
	_check(line.size() >= 2 and line[line.size() - 1] == cur, "%s: the wake ends at the ship" % what)


func _run() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	m = hs.m
	hs.start(0, 0, Vector2(0.30, 0.38), 40, 5e12)
	hs.step(3)
	m.set_speed(0)
	ul = UnitLayer.new(m)

	# ---- 1. single-player
	m.boats.clear()
	m.boats.append(_boat(6, 0.5))
	_check(m.boats[0].cum is PackedFloat32Array, "routes are built as PackedFloat32Array")
	_wake_ok(m.boats[0], "single-player")
	_check(str(await _draw_once()) == "1", "single-player: the unit layer's draw runs to its end with one wake")

	# ---- 2. multiplayer viewer: the record through the net codec, then the light record
	var sent := {}
	var pkt: PackedByteArray = NetRep.encode_lists(m, 1, ["boats"], sent)
	NetRep.apply_lists(m, pkt)
	_check(m.boats.size() == 1 and m.boats[0].cum is PackedFloat32Array, "viewer: the route arrives as PackedFloat32Array")
	m.net_remote = true
	_wake_ok(m.boats[0], "viewer")
	_check(str(await _draw_once()) == "1", "viewer: the unit layer's draw runs to its end with one wake")
	m.net_remote = false
	pkt = NetRep.encode_lists(m, 1, ["boats"], sent)
	NetRep.apply_lists(m, pkt)
	_check(m.boats.size() == 1 and m.boats[0].cum is PackedFloat32Array, "viewer, light record: the route kept from the full one")
	m.net_remote = true
	_wake_ok(m.boats[0], "viewer, light record")
	_check(str(await _draw_once()) == "1", "viewer, light record: the draw runs to its end with one wake")
	m.net_remote = false

	# a check that broke off on a script error never printed: count them
	_check(checks == 15, "every check ran (%d of 15)" % checks)
	print("test_boat_wakes: fails=%d" % fails)
	quit(1 if fails > 0 else 0)
