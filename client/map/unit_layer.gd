# Port of src/client/Map/UnitLayer.luau: units on the map.
#   * sprites from the unit atlas (13 x 13 px cells, UNIT_SIZE = 13 full-size tiles wide so they scale
#     with the map, at least MIN_PX device px, never rotated, snapped to whole device pixels): light
#     pixels in the owner's territory colour, dark pixels in its border colour (HSV value - 0.16);
#   * every sprite (ships included) from the current atlas (assets/rw/map_sprites/units_one.png, both of
#     its colours in one tint);
#   * a transport leaves a wake: the way sailed so far along its route, one full-size tile wide
#     (at least TRAIL_MIN_PX) in the owner's territory colour at alpha 0.588, gone with the ship;
#   * a train is the engine, TRAIN_CARRIAGES carriages and a tail engine, TRAIN_SPACING full-size
#     tiles apart along the rails behind it, the cars only from CARS_MIN_ZOOM on;
#   * shells, air strikes and slugs (the Arsenal's munitions) and SAM missiles are small sprites
#     flying straight to their target;
#   * a selected warship wears a white ring two sprites wide.
# (nukes: draw_nukes, called from game/planes_fx.gd)
# (The sim here moves ships, trains and warships itself: main.gd's lists. This layer draws them; the
# bomb missiles keep the game's own contrail drawing in game/planes_fx.gd.)
class_name UnitLayer
extends RefCounted

const UNIT_SIZE := 13.0
const MIN_PX := 5.0
const TRAIL_ALPHA := 0.588
const TRAIL_MIN_PX := 1.5
const TRAIN_CARRIAGES := 5
const TRAIN_SPACING := 2.0
const CARS_MIN_ZOOM := 3.0
const DEVICE_RATIO := 2.0
const CELL := 13.0
const COL_TRANSPORT := 0
const COL_TRADE := 1
const COL_WARSHIP := 2
const COL_SAM := 6
const COL_ATOM := 3
const COL_HYDROGEN := 4
const COL_MIRV := 5
const COL_WARHEAD := 8
const COL_EMP := 12  # OpenFront's hydrogen sprite with a bolt on it (owner 2026-12-09)
const TRAIL_STEP := 2.0
const TRAIL_WIDTH := 0.9
## Map/TrailBudget.luau: the most dots one trail has; MIRV warheads keep their target rings only while at
## most RING_MAX munitions fly (its shared 800-dot budget is not used here, see draw_nukes)
const TRAIL_MAX := 160
const TRAIL_RING_MAX := 24
## CUSTOM: points all the nuke trails of a frame keep before each is thinned (draw_nukes)
const TRAIL_POINTS := 60000
const MEGA_SCALE := 1.5
## OpenFront's A bomb sprite is 9 px in its cell (ours was 7) and its hydrogen 13 (ours 11): drawn smaller so the nukes keep their old sizes (owner 2026-12-09, "nuke sizes should be similar")
const ATOM_SCALE := 7.0 / 9.0
const EMP_SCALE := 11.0 / 13.0
const COL_SHELL := 7
const COL_TRAIN := 9
const COL_CARRIAGE := 10
## munition scale: a railgun slug 1.2, a shell 0.75 (NUKE_SCALE)
const SHELL_SCALE := 0.75
const SLUG_SCALE := 1.2

var g  # main.gd
var _old: Texture2D
var _one: Texture2D
## draw_nukes: [steps, trail points in map tiles, last trail_points call that used it] per flight, keyed by
## its from, to and kind
var _trail_cache := {}
var _trail_frame := 0
## The last frame's slug trails and warship / defense post shell sprites drawn (tests/test_strike_viewer.gd)
var slugs_drawn := 0
var shells_drawn := 0
var sams_drawn := 0  # SAM missiles drawn last frame (tests)


func _init(main) -> void:
	g = main
	_old = g._tex("units_old.png", 4)
	_one = g._tex("rw/map_sprites/units_one.png", 4)


static func border_of(c: Color) -> Color:
	return Color.from_hsv(c.h, c.s, maxf(0.0, c.v - 0.16), c.a)


## Sprite size in device px for the current zoom.
func sprite_px() -> float:
	return g._ship_px()


## One sprite centred at screen point `p` (snapped to whole device pixels), size `px` (screen px).
func sprite(ci: CanvasItem, col: int, owner_col: Color, p: Vector2, px: float, ship := false) -> void:
	var ds: float = g.hud._device_scale() if g.hud and g.hud.has_method("_device_scale") else 1.0
	var c := Vector2(roundf(p.x * ds), roundf(p.y * ds)) / ds
	var dst := Rect2(c - Vector2(px, px) * 0.5, Vector2(px, px))
	# upstream: ships use the current atlas like every other unit (Sprites.units_one, one tint)
	if _one != null:
		ci.draw_texture_rect_region(_one, dst, Rect2(col * CELL * 4.0, 0, CELL * 4.0, CELL * 4.0), owner_col)


func _owner_col(o: int) -> Color:
	return g.nations[o].color if o > 0 and o < g.nations.size() else g.GOLD_C


func _on_screen(p: Vector2, margin: float, vp: Vector2) -> bool:
	return p.x >= -margin and p.y >= -margin and p.x <= vp.x + margin and p.y <= vp.y + margin


## An online viewer's warship and defense post shells (main.wshells, from net/rep.gd "wshells"): from the shooter to
## the target ship where the viewer draws it now (upstream UnitLayer.luau 650-667: the target unit; where it was when
## the host sent the shell if this viewer doesn't hold it), as the shell sprite at SHELL_SCALE.
func _draw_viewer_shells(ci: CanvasItem, px: float, vp: Vector2) -> void:
	var shells: Array = g.wshells
	if shells.is_empty():
		return
	var boats := {}
	var ships := {}
	for bt in g.boats:
		if bt.has("uid"): boats[int(bt.uid)] = bt
	for ws in g.warships:
		if ws.has("uid"): ships[int(ws.uid)] = ws
	for sh in shells:
		var span: float = maxf(1.0, float(sh.t1) - float(sh.t0))
		var f: float = clampf(float(ViewerMotion.sample(sh, "t")) / span, 0.0, 1.0)
		var tp: Vector2 = sh.get("tp", sh.from)
		if int(sh.get("tk", 0)) == 0:
			var bt = boats.get(int(sh.get("tid", -1)))
			if bt != null and bt.has("pts") and bt.has("cum"):
				tp = (_draw_boat_pos(bt)[0] as Vector2) / g.TS
		else:
			var ws = ships.get(int(sh.get("tid", -1)))
			if ws != null and ws.has("pos"):
				tp = ViewerMotion.sample(ws, "pos")
		var q: Vector2 = g._screen_of((sh.from as Vector2).lerp(tp, f) * g.TS)
		if _on_screen(q, px, vp):
			sprite(ci, COL_SHELL, _owner_col(int(sh.o)), q, px * SHELL_SCALE)
			shells_drawn += 1


## The wake's line in screen px: the route's points sailed past so far, then the ship at `cur`.
## (route `cum` is a PackedFloat32Array everywhere: sim, economy, shop and the net records keep that type)
func wake_line(bt: Dictionary, cur: Vector2) -> PackedVector2Array:
	var pts: PackedVector2Array = bt.pts
	var cum: PackedFloat32Array = bt.cum
	var d: float = bt.d
	var line := PackedVector2Array()
	if pts.is_empty():
		return line
	line.append(g._screen_of(pts[0]))
	var m := 1
	while m < pts.size() and m < cum.size() and cum[m] < d:
		line.append(g._screen_of(pts[m]))
		m += 1
	line.append(cur)
	return line


## The wake: the route sailed so far, `w` px thick. True if it has a line (on screen or not).
func _wake(ci: CanvasItem, bt: Dictionary, cur: Vector2, w: float, col: Color, vp: Vector2) -> bool:
	var line := wake_line(bt, cur)
	if line.size() < 2:
		return false
	# (off screen altogether: nothing to draw)
	var lo := line[0]
	var hi := line[0]
	for p in line:
		lo = Vector2(minf(lo.x, p.x), minf(lo.y, p.y))
		hi = Vector2(maxf(hi.x, p.x), maxf(hi.y, p.y))
	if hi.x < -w or hi.y < -w or lo.x > vp.x + w or lo.y > vp.y + w:
		return true
	ci.draw_polyline(line, Color(col.r, col.g, col.b, TRAIL_ALPHA), w, false)
	return true


const ViewerMotion := preload("res://client/map/viewer_motion.gd")


func _draw_boat_pos(boat: Dictionary) -> Array:
	if not g.net_remote:
		# transports and trade ships move once per sim tick (tick-deterministic sim): draw them part way
		# into the next tick's move so they glide instead of stepping 10 times a second
		var cum: PackedFloat32Array = boat.cum
		var step: float = 0.1 * g.sim_rules.ship_tiles_per_s() * g.boat_speed * g.TS
		var vd := minf(float(boat.d) + g.sub_tick() * step, cum[cum.size() - 1])
		if vd == float(boat.d):
			return g._boat_pos(boat)
		var lv := boat.duplicate(false)
		lv.d = vd
		return g._boat_pos(lv)
	if not boat.has("_draw_previous"):
		return g._boat_pos(boat)
	var visual := boat.duplicate(false)
	visual.d = ViewerMotion.sample(boat, "d")
	return g._boat_pos(visual)


## CUSTOM (owner 2026-12-23, "do warships have a kill effect in upstream"): MapView._on_unit_removed pops the map effect
## where a destroyed unit was (Defs.DEL_DESTROYED). Seen from the drawing side, so it also works for a viewer and for the
## Luau sim: a warship that is gone is destroyed; a transport that is gone well short of the end of its route was sunk
## (one that vanished at the end of its route landed).
var _seen_ships := {}  # uid (transports negative) -> [where it was last frame, in map tiles, whether it was far from its end]


func _pop_lost_ships() -> void:
	var now := {}
	for ws in g.warships:
		var u := int(ws.get("uid", 0))
		if u > 0:
			now[u] = [ws.pos, true]
	for bt in g.boats:
		var u := int(bt.get("uid", 0))
		if u > 0 and bt.has("cum") and not bt.get("air", false):
			var cum: PackedFloat32Array = bt.cum
			var far: bool = cum.size() > 0 and float(bt.d) < cum[cum.size() - 1] - maxf(8.0 * g.TS, 3.0 * g.sim_rules.ship_tiles_per_s() * 0.1 * g.boat_speed * g.TS)
			var bp: Array = g._boat_pos(bt)
			now[-u] = [bp[0] / float(g.TS), far]
	if g.fx_layer != null and g.state == "play":
		for u in _seen_ships:
			if not now.has(u) and bool(_seen_ships[u][1]):
				var at: Vector2 = _seen_ships[u][0]
				g.fx_layer.pop(int(floor(at.y)) * g.W + int(floor(at.x)))
	_seen_ships = now


## Returns the number of transport wakes it laid out (tests/test_boat_wakes.gd).
func draw(ci: CanvasItem) -> int:
	_pop_lost_ships()
	var vp: Vector2 = g.get_viewport_rect().size
	var px: float = sprite_px()
	var k: float = maxf(0.01, float(g.sim_rules.k_lin))
	var ppt: float = g.cam.zoom.x * g.TS / k
	var wake_w := maxf(TRAIL_MIN_PX, ppt)
	var wakes := 0
	# transports: wake under the sprite
	for bt in g.boats:
		var bp: Array = _draw_boat_pos(bt)
		var col: Color = _owner_col(int(bt.a))
		var p0: Vector2 = g._screen_of(bp[0])
		if bt.get("air", false):
			g._plane_glyph(p0, g._sdir(bt, bp[1]), col, 1.0, false)
			continue
		if _wake(ci, bt, p0, wake_w, col, vp):
			wakes += 1
		if _on_screen(p0, px, vp):
			sprite(ci, COL_TRANSPORT, col, p0, px, true)
	# trains: cars back to front, the engine on top
	var cars_shown := ppt * DEVICE_RATIO >= CARS_MIN_ZOOM
	for tr in g.trains:
		if not g._has_rail_link_view(tr.src, tr.dst):
			continue
		var f: float = clampf((tr.t + g.sub_tick()) / maxf(0.01, tr.dur), 0.0, 1.0)
		var rp: Array = g._rail_pos(tr.src, tr.dst, f)
		var col: Color = _owner_col(int(tr.o))
		if cars_shown:
			var tot: float = maxf(4.0, float(rp[2]))
			var step := TRAIN_SPACING / k
			for j in range(TRAIN_CARRIAGES + 1, 0, -1):
				var fj := clampf(f - float(j) * step / tot, 0.0, 1.0)
				var rj: Array = g._rail_pos(tr.src, tr.dst, fj)
				var cp: Vector2 = g._screen_of(rj[0] * g.TS)
				if _on_screen(cp, px, vp):
					sprite(ci, COL_TRAIN if j > TRAIN_CARRIAGES else COL_CARRIAGE, col, cp, px)
		var ep: Vector2 = g._screen_of(rp[0] * g.TS)
		if _on_screen(ep, px, vp):
			sprite(ci, COL_TRAIN, col, ep, px)
	# trade ships
	for tr in g.traders:
		var bp: Array = _draw_boat_pos(tr)
		var p0: Vector2 = g._screen_of(bp[0])
		if not _on_screen(p0, maxf(px, 40.0), vp):
			continue
		var ocol: Color = _owner_col(int(tr.o)) if tr.o > 0 and tr.o < g.nations.size() else g.GOLD_C
		if tr.get("air", false):
			var rd: Vector2 = bp[1] if bp[1] != Vector2.ZERO else Vector2.RIGHT
			g._plane_glyph(p0, g._sdir(tr, rd), ocol, 0.85, true)
			continue
		sprite(ci, COL_TRADE, ocol, p0, px, true)
	# warships (smoothed toward their sim position), the selected one ringed
	for ws in g.warships:
		var dp: Vector2 = ws.get("dp", ws.pos)
		var mv: Vector2 = ws.pos - dp
		if g.net_remote:
			dp = ViewerMotion.sample(ws, "pos")
		else:
			dp = ws.pos if g._q() == 0 or mv.length() > 6.0 else dp + mv * clampf(1.0 - exp(-8.0 * g.get_process_delta_time()), 0.0, 1.0)
			ws["dp"] = dp
		var p: Vector2 = g._screen_of(dp * g.TS)
		var col: Color = _owner_col(int(ws.o))
		if g.sel_ws != null and is_same(g.sel_ws, ws):
			ci.draw_arc(p, px, 0, TAU, 32, Color(1, 1, 1, 0.9), 2.0, true)
			if ws.tgt.distance_to(ws.pos) > 1.5:
				var tp: Vector2 = g._screen_of(ws.tgt * g.TS)
				ci.draw_arc(tp, 6.0, 0, TAU, 20, Color(1, 1, 1, 0.8), 1.6, true)
				ci.draw_circle(tp, 2.0, Color(1, 1, 1, 0.8))
		if not _on_screen(p, px, vp):
			continue
		# no veterancy dots over the hull (owner request 2026-12-02; upstream UnitLayer draws none, the unit card shows it)
		sprite(ci, COL_WARSHIP, col, p, px, true)
	_draw_munitions(ci, px, vp)
	return wakes



## Upstream's nukes (UnitLayer.luau 566-660): the curve flown so far as a solid trail (a line through points
## every TRAIL_STEP full-size tiles, TRAIL_WIDTH tiles thick, at least 2 px, in the owner's colour), the bomb's
## sprite at its head and, for every kind but the MIRV bus, the blast ring on the target, pulsing (red when it
## falls on the local player); warheads lose their rings while many fly (TrailBudget.RING_MAX).
## CUSTOM (owner report 2026-12-02, "nuke trails dont draw when there is too many of them"): every munition in
## flight keeps its whole trail. Upstream shares TrailBudget.BUDGET (800) dots among them, so from 6 long
## flights on the trails shrank to their newest dots and past 800 none drew (each dot was a Roblox GUI object).
## Here a trail's points are kept in map space per flight (_trail_cache, each point computed once) and drawn
## as one polyline under the camera transform, so a frame costs one draw command per trail and no per-point
## script work; past TRAIL_POINTS points in all, every trail is thinned evenly (it keeps its whole length).
## Positions come from the flight fraction (sim ticks + the tick in progress) on the map, then the camera.
func draw_nukes(ci: CanvasItem) -> int:
	var vp: Vector2 = g.get_viewport_rect().size
	var px: float = sprite_px()
	var k: float = maxf(0.01, float(g.sim_rules.k_lin))
	var ppt: float = g.cam.zoom.x * g.TS
	var thick := maxf(2.0, roundf(ppt / k * TRAIL_WIDTH))
	var pulse := 0.2 + 0.3 * (0.5 + 0.5 * sin(FrameClock.now() * 6.0))
	var ds: float = g.hud._device_scale() if g.hud and g.hud.has_method("_device_scale") else 1.0
	var missiles: Array = g.missiles
	var n_ms: int = missiles.size()
	var rings_for_warheads: bool = n_ms <= TRAIL_RING_MAX
	var fracs := nuke_fracs(missiles)
	var heads := PackedVector2Array()
	var trails := trail_points(missiles, fracs, heads)
	var cols := PackedColorArray()
	cols.resize(n_ms)
	for idx in n_ms:
		cols[idx] = _nuke_col(missiles[idx])
	# map tiles -> screen: the trails are drawn in map space, so their width is in tiles too
	var xf: Transform2D = g.get_canvas_transform() * Transform2D(0.0, Vector2(g.TS, g.TS), 0.0, Vector2.ZERO)
	var lw: float = thick / maxf(0.0001, xf.x.length())
	ci.draw_set_transform_matrix(xf)
	for idx in n_ms:
		var pts: PackedVector2Array = trails[idx]
		pts.append(heads[idx])
		if pts.size() >= 2:
			var c: Color = cols[idx]
			c.a = TRAIL_ALPHA
			ci.draw_polyline(pts, c, lw, false)
	ci.draw_set_transform_matrix(Transform2D.IDENTITY)
	var me: int = g.PLAYER
	var om: PackedInt32Array = g.owner_map
	var W: int = g.W
	var drawn := 0
	for idx in n_ms:
		var ms: Dictionary = missiles[idx]
		var nk := int(ms.get("nk", SimRules.N_ATOM))
		var col_i := COL_ATOM
		match nk:
			SimRules.N_HYDROGEN: col_i = COL_HYDROGEN
			SimRules.N_MEGA: col_i = COL_ATOM  # the A bomb's sprite, 1.5x (MEGA_SCALE; owner 2026-12-09)
			SimRules.N_EMP: col_i = COL_EMP
			SimRules.N_MIRV, SimRules.N_MRV: col_i = COL_MIRV
			SimRules.N_WARHEAD: col_i = COL_WARHEAD
		var c: Color = cols[idx]
		var head: Vector2 = xf * heads[idx]
		var spx: float = px
		match nk:
			SimRules.N_ATOM: spx *= ATOM_SCALE
			SimRules.N_MEGA: spx *= ATOM_SCALE * MEGA_SCALE
			SimRules.N_EMP: spx *= EMP_SCALE
			SimRules.N_MRV: spx *= MEGA_SCALE  # CUSTOM (owner 2026-12-23): the MRV bus is the big pellet, 1.5x the MIRV bus
		if head.x >= -spx and head.y >= -spx and head.x <= vp.x + spx and head.y <= vp.y + spx and _one != null:
			var hc := Vector2(roundf(head.x * ds), roundf(head.y * ds)) / ds
			ci.draw_texture_rect_region(_one, Rect2(hc - Vector2(spx, spx) * 0.5, Vector2(spx, spx)), Rect2(col_i * CELL * 4.0, 0, CELL * 4.0, CELL * 4.0), c)
			drawn += 1
		# CUSTOM (owner 2026-12-22): no cap on target rings, every warhead keeps its own (upstream TrailBudget.RING_MAX dropped them above 24 in flight)
		if nk == SimRules.N_MIRV:  # (the MRV bus keeps its ring: the whole footprint its warheads land in)
			continue
		var to: Vector2 = ms.to
		var tgt: Vector2 = xf * to
		var rad := maxf(4.0, float(ms.r) * ppt)
		if tgt.x < -rad or tgt.y < -rad or tgt.x > vp.x + rad or tgt.y > vp.y + rad:
			continue
		var tile: int = int(to.y) * W + int(to.x)
		var mine: bool = me > 0 and tile >= 0 and tile < om.size() and om[tile] == me
		var rc := Color(1, 0.16, 0.12) if mine else c
		ci.draw_circle(tgt, rad, Color(rc.r, rc.g, rc.b, 0.15))
		ci.draw_arc(tgt, rad, 0.0, TAU, 64, Color(rc.r, rc.g, rc.b, 1.0 - pulse), 2.0, true)
	return drawn


## Each munition's flight fraction for drawing (game/nukes.gd missile_frac; a remote viewer: ViewerMotion).
func nuke_fracs(missiles: Array) -> PackedFloat64Array:
	var n: int = missiles.size()
	var out := PackedFloat64Array()
	out.resize(n)
	if g.net_remote:
		for idx in n:
			var ms: Dictionary = missiles[idx]
			out[idx] = clampf(float(ViewerMotion.sample(ms, "t")) / maxf(0.001, float(ms.dur)), 0.0, 1.0)
		return out
	var tick: float = float(g.sim_atk.tick) + g.sub_tick_counted()  # (a begun tick is already in sim_atk.tick)
	for idx in n:
		var ms: Dictionary = missiles[idx]
		var lt = ms.get("lt")
		if lt == null:
			out[idx] = g.missile_frac(ms)
		else:
			out[idx] = clampf((tick - float(lt)) / maxf(1.0, float(ms.ft)), 0.0, 1.0)
	return out


func _nuke_col(ms: Dictionary) -> Color:
	return _owner_col(int(ms.o)) if ms.o > 0 and ms.o < g.nations.size() else Color(1, 0.4, 0.3)


## For each munition in `missiles` (same order, `fracs` their flight fractions): its trail so far in map tiles, the points every
## TRAIL_STEP full-size tiles from the launch up to the newest one behind the head (the head itself is not
## in it). Every trail has its whole length; past TRAIL_POINTS points in all, each keeps every n-th point
## (n the same for all, its newest point always) so the frame's work stays bounded. `heads` gets each
## munition's head (map tiles) at its fraction.
func trail_points(missiles: Array, fracs: PackedFloat64Array, heads := PackedVector2Array()) -> Array:
	var k: float = maxf(0.01, float(g.sim_rules.k_lin))
	var nm: int = missiles.size()
	_trail_frame += 1
	var out := []
	out.resize(nm)
	heads.resize(nm)
	var total := 0
	for idx in nm:
		var ms: Dictionary = missiles[idx]
		var arc = ms.get("arc")
		if arc == null:
			arc = g._missile_arc(ms)
		var f: float = fracs[idx]
		heads[idx] = SimRules.nuke_arc_at(arc, f)
		# (the arc follows from, to and kind: flights that share them share a trail)
		var fr: Vector2 = ms.from
		var to: Vector2 = ms.to
		var key := Vector4(fr.x + 100000.0 * float(ms.get("nk", SimRules.N_ATOM)), fr.y, to.x, to.y)
		var e = _trail_cache.get(key)
		if e == null:
			e = [clampi(int(floor((fr.distance_to(to) * 1.4 + 1.0) * k / TRAIL_STEP)), 2, TRAIL_MAX), PackedVector2Array(), 0]
			_trail_cache[key] = e
		e[2] = _trail_frame
		var steps: int = e[0]
		var n := int(floor(float(steps) * f)) + 1
		var pts: PackedVector2Array = e[1]
		if pts.size() < n:
			for i in range(pts.size(), n):
				pts.append(SimRules.nuke_arc_at(arc, float(i) / float(steps)))
			e[1] = pts
		out[idx] = pts if pts.size() == n else pts.slice(0, n)
		total += n
	# flights that left: dropped once they are more than a few
	if _trail_cache.size() > nm + 32:
		var keep := {}
		for key in _trail_cache:
			if _trail_cache[key][2] == _trail_frame:
				keep[key] = _trail_cache[key]
		_trail_cache = keep
	if total <= TRAIL_POINTS:
		return out
	var stride: int = ceili(float(total) / float(TRAIL_POINTS))
	for idx in nm:
		var pts: PackedVector2Array = out[idx]
		var n: int = pts.size()
		var thin := PackedVector2Array()
		var i := 0
		while i < n - 1:
			thin.append(pts[i])
			i += stride
		thin.append(pts[n - 1])
		out[idx] = thin
	return out


## Shells, air strikes, slugs and SAM missiles: sprites flying straight to their target. A slug is drawn as
## upstream's nukes that aren't NUKE_PLAIN (UnitLayer.luau 566-643): the straight way flown so far as a solid trail
## (the owner's colour at TRAIL_ALPHA, TRAIL_WIDTH full-size tiles, at least 2 px), the shell sprite at
## SLUG_SCALE on its head and the blast ring on its target, pulsing (red when it falls on the local player).
## Online viewers get the munitions from the host (net/rep.gd "munitions") and move them by ViewerMotion.
func _draw_munitions(ci: CanvasItem, px: float, vp: Vector2) -> void:
	if g.sim_ars == null:
		return
	var tf: float = float(g.sim_atk.tick) + g.sub_tick_counted()
	var remote: bool = g.net_remote
	var ppt: float = g.cam.zoom.x * g.TS
	var thick := maxf(2.0, roundf(ppt / maxf(0.01, float(g.sim_rules.k_lin)) * TRAIL_WIDTH))
	var pulse := 0.2 + 0.3 * (0.5 + 0.5 * sin(FrameClock.now() * 6.0))
	slugs_drawn = 0
	shells_drawn = 0
	for m in g.sim_ars.munitions:
		var span: float = maxf(1.0, float(m.t1 - m.t0))
		var f: float
		if remote and m.has("t"):
			f = clampf(float(ViewerMotion.sample(m, "t")) / span, 0.0, 1.0)
		else:
			f = clampf((tf - float(m.t0)) / span, 0.0, 1.0)
		var a: Vector2 = m.from
		var b: Vector2 = m.to
		var p: Vector2 = g._screen_of(a.lerp(b, f) * g.TS)
		var col: Color = _owner_col(int(m.o)) if m.o > 0 and m.o < g.nations.size() else Color(1, 0.6, 0.3)
		match int(m.nk):
			SimRules.N_SHELL:
				if _on_screen(p, px, vp):
					sprite(ci, COL_SHELL, col, p, px * SHELL_SCALE)
			SimRules.N_AIRSTRIKE:
				ci.draw_arc(g._screen_of(b * g.TS), g.sim_rules.strike_radius(SimRules.N_AIRSTRIKE) * g.TS * g.cam.zoom.x, 0, TAU, 40, Color(col.r, col.g, col.b, 0.6), 1.6, true)
				if _on_screen(p, px, vp):
					sprite(ci, COL_SAM, col, p, px)
			SimRules.N_SLUG:
				var p0: Vector2 = g._screen_of(a * g.TS)
				if _on_screen((p0 + p) * 0.5, (p0 - p).length() * 0.5 + thick, vp):
					ci.draw_line(p0, p, Color(col.r, col.g, col.b, TRAIL_ALPHA), thick)
					slugs_drawn += 1
				if _on_screen(p, px, vp):
					sprite(ci, COL_SHELL, col, p, px * SLUG_SCALE)
				var tgt: Vector2 = g._screen_of(b * g.TS)
				var rad := maxf(4.0, g.sim_rules.strike_radius(SimRules.N_SLUG) * ppt)
				if _on_screen(tgt, rad, vp):
					var tile: int = int(m.get("tile", int(b.y) * g.W + int(b.x)))
					var mine: bool = g.PLAYER > 0 and tile >= 0 and tile < g.owner_map.size() and g.owner_map[tile] == g.PLAYER
					var rc := Color(1, 0.16, 0.12) if mine else col
					ci.draw_circle(tgt, rad, Color(rc.r, rc.g, rc.b, 0.15))
					ci.draw_arc(tgt, rad, 0.0, TAU, 64, Color(rc.r, rc.g, rc.b, 1.0 - pulse), 2.0, true)
	sams_drawn = 0
	if remote:
		for sm in g.samshots:
			var fr: float = clampf(float(ViewerMotion.sample(sm, "t")) / maxf(1.0, float(sm.t1) - float(sm.t0)), 0.0, 1.0)
			var qs: Vector2 = g._screen_of((sm.from as Vector2).lerp(sm.to, fr) * g.TS)
			if _on_screen(qs, px, vp):
				sprite(ci, COL_SAM, _owner_col(int(sm.o)), qs, px)
				sams_drawn += 1
	for sm in g.sim_ars.sam_shots:
		var ms = sm.ms
		var f2: float = clampf((tf - float(sm.t0)) / maxf(1.0, float(sm.t1 - sm.t0)), 0.0, 1.0)
		var to_w: Vector2 = g._missile_world_pos(ms, clampf(int(sm.k) * SimArsenal.DT_TICK / maxf(0.001, float(ms.dur)), 0.0, 1.0)) if ms != null else sm.from * g.TS
		var fw: Vector2 = sm.from * g.TS
		var q1: Vector2 = g._screen_of(fw.lerp(to_w, f2))
		if _on_screen(q1, px, vp):
			sprite(ci, COL_SAM, _owner_col(int(sm.o)), q1, px)
			sams_drawn += 1
	# warship (and defense post) shells in flight: from the shooter to where the target is now
	if remote:
		_draw_viewer_shells(ci, px, vp)
	elif g.sim_ws != null:
		for sh in g.sim_ws.shells:
			if not (sh.has("from") and sh.has("target")):
				continue
			var t1: float = float(sh.t1)
			var f3: float = clampf((tf - float(sh.get("t0", t1 - 3.0))) / maxf(1.0, t1 - float(sh.get("t0", t1 - 3.0))), 0.0, 1.0)
			var tgp: Vector2 = g.sim_ws.unit_pos(sh.target)
			var q2: Vector2 = g._screen_of((sh.from as Vector2).lerp(tgp, f3) * g.TS)
			if _on_screen(q2, px, vp):
				var c3: Color = _owner_col(int(sh.o)) if int(sh.o) > 0 and int(sh.o) < g.nations.size() else Color(1, 0.6, 0.3)
				sprite(ci, COL_SHELL, c3, q2, px * SHELL_SCALE)
				shells_drawn += 1
