# The surface of src/client/UI/BorderTracker.luau the UI reads (what the local owner borders and
# can reach), answered from this port's game instead of a tracked border set.
class_name RWBorders
extends RefCounted

var st: RWGameState


func _init(state: RWGameState) -> void:
	st = state


## BorderTracker.has_coast: one of our border tiles touches a water body.
func has_coast() -> bool:
	return not _my_bodies().is_empty()


var _bodies := {}
var _bodies_key := -1
var _bodies_msec := -100000


## Water bodies our coast touches (BorderTracker._refresh's _bodies: coast_body of each coastal tile
## of ours). This port's border sets skip water neighbours, so the coast is read from the game's
## coast list instead. Like upstream it is refreshed at most every 400 ms (at once when we gain or
## lose our first tile).
func _my_bodies() -> Dictionary:
	var g = st.g
	var me: int = st.local_owner
	var land: int = int(g.nations[me].land) if me > 0 and me < g.nations.size() else 0
	var key: int = me * 1048576 + mini(land, 1)
	var now := Time.get_ticks_msec()
	if key == _bodies_key and now - _bodies_msec < 400:
		return _bodies
	_bodies_key = key
	_bodies_msec = now
	_bodies.clear()
	if land <= 0 or g.sim_naval == null:
		return _bodies
	var nv = g.sim_naval
	var om: PackedInt32Array = g.owner_map
	if nv.body.size() != om.size():
		return _bodies
	var cl: PackedInt32Array = nv.coast_list
	for i: int in cl:
		if om[i] == me:
			var b: int = nv.coast_body(i)
			if b > 0:
				_bodies[b] = true
	return _bodies


## The local owner shares a land border with `id` (0: claimable unclaimed land that is not fallout,
## as BorderTracker._note counts it).
func borders_owner(id: int) -> bool:
	if id == 0:
		return touches_neutral()
	return st.borders_owner(st.local_owner, id)


func touches_neutral() -> bool:
	var g = st.g
	var me: int = st.local_owner
	if me <= 0 or me >= g.border.size():
		return false
	var w: int = g.W
	var n: int = g.owner_map.size()
	var om: PackedInt32Array = g.owner_map
	var fo = g.fallout
	for t: int in g.border[me]:
		var x := t % w
		for k in 4:
			var q := -1
			if k == 0 and x > 0: q = t - 1
			elif k == 1 and x < w - 1: q = t + 1
			elif k == 2 and t >= w: q = t - w
			elif k == 3 and t + w < n: q = t + w
			if q >= 0 and om[q] == 0 and (q >= fo.size() or fo[q] == 0):
				return true
	return false


## The local owner's border touches unclaimed land that has fallout (touches_neutral's scan, the other
## half). CUSTOM (owner, 2026-11-29; upstream bug): ui_rules.gd asks it when a big fallout zone is
## clicked, since touches_neutral (upstream BorderTracker._touches_neutral) skips fallout.
func touches_fallout() -> bool:
	var g = st.g
	var me: int = st.local_owner
	if me <= 0 or me >= g.border.size():
		return false
	var w: int = g.W
	var n: int = g.owner_map.size()
	var om: PackedInt32Array = g.owner_map
	var fo: PackedByteArray = g.fallout
	for t: int in g.border[me]:
		var x := t % w
		for k in 4:
			var q := -1
			if k == 0 and x > 0: q = t - 1
			elif k == 1 and x < w - 1: q = t + 1
			elif k == 2 and t >= w: q = t - w
			elif k == 3 and t + w < n: q = t + w
			if q >= 0 and q < fo.size() and om[q] == 0 and fo[q] != 0:
				return true
	return false


## BorderTracker.region_touches_me: flood-fills the clicked owner's region from `tile` (bounded by
## `budget` tiles) to see whether it touches us by land. 1 = touches, 0 = region fully explored
## without contact, -1 = budget exhausted (the caller then asks borders_owner).
func region_touches_me(tile: int, budget: int = 3000) -> int:
	var g = st.g
	var me: int = st.local_owner
	var om: PackedInt32Array = g.owner_map
	var n: int = om.size()
	if me <= 0 or tile < 0 or tile >= n:
		return 0
	var w: int = g.W
	var target: int = maxi(om[tile], 0)
	var seen := {tile: true}
	var queue := PackedInt32Array([tile])
	var head := 0
	while head < queue.size():
		if head >= budget:
			return -1
		var i: int = queue[head]
		head += 1
		var x := i % w
		for k in 4:
			var q := -1
			if k == 0 and x > 0: q = i - 1
			elif k == 1 and x < w - 1: q = i + 1
			elif k == 2 and i >= w: q = i - w
			elif k == 3 and i + w < n: q = i + w
			if q < 0:
				continue
			var o: int = om[q]
			if o == me:
				return 1
			# contestable land of the clicked owner (water / icecap are negative in owner_map)
			if o >= 0 and o == target and not seen.has(q):
				seen[q] = true
				queue.append(q)
	return 0


## CUSTOM (owner 2026-12-02, "sometimes the same-country-island-send-transport thing works sometime it
## doesn't"): region_touches_me for a nation's tile, for the boat to an island of a land neighbour
## (ui_rules.gd _primary). region_touches_me gives up after 3000 tiles (-1) and the caller then took a
## land attack, so an island where they hold more than 3000 tiles (Peru's or Saudi Arabia's in a seeded
## World match) never got its boat. This search has no such small cap. Two searches over their land take
## a step each in turn: one from `tile`, heading for the nearest of their tiles along our frontier (best
## first, so a tile of the land we border finds it in about as many steps as it is far), and one breadth
## first from all their frontier tiles. 1 = they meet or `tile`'s side touches us; 0 = either side runs
## out first (`tile` is not on the land along our frontier); -1 = `budget` steps without an answer (the
## caller keeps the land attack). Answers are kept for 0.5 s for every tile the `tile` side reached, so
## moving the mouse over the same island costs one search.
const DEEP_BUDGET := 200000
const DEEP_KEEP_MSEC := 500

var _mark := PackedByteArray()        # 1: reached from the clicked tile, 2: from our frontier
var _marked := PackedInt32Array()     # tiles to clear in _mark after a search
var _rt := PackedByteArray()          # kept answers: 1 touches, 2 doesn't (0: unknown)
var _rt_tiles := PackedInt32Array()   # tiles with a kept answer
var _rt_key := ""
var _rt_msec := -100000


func nation_region_touches_me(tile: int, budget: int = DEEP_BUDGET) -> int:
	var g = st.g
	var me: int = st.local_owner
	var om: PackedInt32Array = g.owner_map
	var n: int = om.size()
	if me <= 0 or tile < 0 or tile >= n:
		return 0
	var target: int = om[tile]
	if target <= 0 or target == me:
		return region_touches_me(tile)
	var now := Time.get_ticks_msec()
	var key := "%d:%d:%d" % [n, me, target]
	if key != _rt_key or now - _rt_msec >= DEEP_KEEP_MSEC or _rt.size() != n:
		if _rt.size() != n:
			_rt = PackedByteArray()
			_rt.resize(n)
		else:
			for i: int in _rt_tiles:
				_rt[i] = 0
		_rt_tiles = PackedInt32Array()
		_rt_key = key
		_rt_msec = now
	if _rt[tile] != 0:
		return 1 if _rt[tile] == 1 else 0
	if _mark.size() != n:
		_mark = PackedByteArray()
		_mark.resize(n)
	var w: int = g.W
	var cx := tile % w
	@warning_ignore("integer_division")
	var cy := tile / w
	# their tiles along our frontier, and the one nearest `tile` (the goal of the best-first side)
	var qb := PackedInt32Array()
	var goal := -1
	var goal_d := 1 << 62
	if me < g.border.size():
		for b in g.border[me].keys():
			var bt: int = int(b)
			var bx := bt % w
			for k in 4:
				var q := -1
				if k == 0 and bx > 0: q = bt - 1
				elif k == 1 and bx < w - 1: q = bt + 1
				elif k == 2 and bt >= w: q = bt - w
				elif k == 3 and bt + w < n: q = bt + w
				if q >= 0 and om[q] == target and _mark[q] == 0:
					_mark[q] = 2
					_marked.append(q)
					qb.append(q)
					var dx := q % w - cx
					@warning_ignore("integer_division")
					var dy := q / w - cy
					var dd := dx * dx + dy * dy
					if dd < goal_d:
						goal_d = dd
						goal = q
	var res := -1
	var qa := PackedInt32Array([tile])  # every tile the `tile` side reached
	if qb.is_empty():
		res = 0
	elif _mark[tile] == 2:
		res = 1
	else:
		_mark[tile] = 1
		_marked.append(tile)
	var gx := goal % w if goal >= 0 else cx
	@warning_ignore("integer_division")
	var gy := goal / w if goal >= 0 else cy
	# the `tile` side's open tiles by Manhattan distance to the goal
	var buckets: Array[Array] = []
	buckets.resize(w + int(g.H) + 2)
	for bi in buckets.size():
		buckets[bi] = []
	var d0 := absi(cx - gx) + absi(cy - gy)
	buckets[d0].append(tile)
	var lo := d0
	var open_a := 1
	var hb := 0
	var steps := 0
	while res < 0:
		if open_a <= 0 or hb >= qb.size():
			res = 0
			break
		if steps >= budget:
			break
		steps += 1
		# a step from the clicked tile: the open tile nearest the goal
		while buckets[lo].is_empty():
			lo += 1
		var i: int = buckets[lo].pop_back()
		open_a -= 1
		var x := i % w
		for k in 4:
			var q := -1
			if k == 0 and x > 0: q = i - 1
			elif k == 1 and x < w - 1: q = i + 1
			elif k == 2 and i >= w: q = i - w
			elif k == 3 and i + w < n: q = i + w
			if q < 0:
				continue
			var o: int = om[q]
			if o == me:
				res = 1
				break
			if o == target:
				var mk: int = _mark[q]
				if mk == 2:
					res = 1
					break
				if mk == 0:
					_mark[q] = 1
					_marked.append(q)
					qa.append(q)
					@warning_ignore("integer_division")
					var dq := absi(q % w - gx) + absi(q / w - gy)
					buckets[dq].append(q)
					open_a += 1
					if dq < lo:
						lo = dq
		if res >= 0:
			break
		# a step from our frontier
		var j: int = qb[hb]
		hb += 1
		var jx := j % w
		for k in 4:
			var q := -1
			if k == 0 and jx > 0: q = j - 1
			elif k == 1 and jx < w - 1: q = j + 1
			elif k == 2 and j >= w: q = j - w
			elif k == 3 and j + w < n: q = j + w
			if q < 0 or om[q] != target:
				continue
			var mk2: int = _mark[q]
			if mk2 == 1:
				res = 1
				break
			if mk2 == 0:
				_mark[q] = 2
				_marked.append(q)
				qb.append(q)
	for i: int in _marked:
		_mark[i] = 0
	_marked = PackedInt32Array()
	if res >= 0:
		var v := 1 if res == 1 else 2
		for i: int in qa:
			if _rt[i] == 0:
				_rt[i] = v
				_rt_tiles.append(i)
	return res


## BorderTracker.can_reach_by_sea: `tile` is coastal land on a water body one of our coasts touches.
func can_reach_by_sea(tile: int) -> bool:
	var g = st.g
	if tile < 0 or tile >= g.owner_map.size() or g.sim_naval == null:
		return false
	if not st.map.is_coastal(tile):
		return false
	return _my_bodies().has(int(g.sim_naval.coast_body(tile)))


var _nb_cache: Array[int] = []
var _nb_tick := -1.0


## The local owner's border tiles (the game tracks them per nation).
func border() -> Array:
	var g = st.g
	var me: int = st.local_owner
	if me <= 0 or me >= g.border.size():
		return []
	return g.border[me].keys()


## Owners that share a land border with the local owner, nearest the start of the border first.
## Recomputed at most twice a second.
func neighbour_ids() -> Array[int]:
	var g = st.g
	var now := float(Time.get_ticks_msec())
	if _nb_tick >= 0.0 and now - _nb_tick < 500.0:
		return _nb_cache
	_nb_tick = now
	var out: Array[int] = []
	var me: int = st.local_owner
	var w: int = g.W
	var n: int = g.owner_map.size()
	for t: int in border():
		for d: int in [1, -1, w, -w]:
			var q := t + d
			if q < 0 or q >= n:
				continue
			var o: int = g.owner_map[q]
			if o > 0 and o != me and not out.has(o):
				out.append(o)
	_nb_cache = out
	return out
