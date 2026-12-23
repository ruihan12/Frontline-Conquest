# Capitals (owner rules, 2026-12-03; every match). Every person, bot player and AI nation (not tribes) gets a free
# level 1 city, its capital, on the spot it started on.
#  - Losing the capital tile knocks the nation out at once: its land goes neutral, its gold goes to whoever did it.
#  - (No first-minute protection since 2026-12-22.)
#  - The first nuke whose blast covers a capital is absorbed: the tile and 5 tiles around it stay as they were. The
#    next one knocks the nation out (a MIRV's warheads count one by one). The shield taking a blast also gives 25 s in which
#    nukes do nothing to it (IMMUNE_TICKS, owner 2026-12-08); only a blast after that knocks it out.
#  - Artillery, air strikes and railguns cannot damage a level 1 capital city; above level 1 they knock it down a level at a time
#    (owner 2026-12-09), never below level 1.
#  - From 10 minutes on, the last nation (or team) still holding a capital wins; if the last ones fall in the same
#    tick, the one with the most land wins.
# GDScript only: it runs once per tick on the finished map, so the Luau attack and strike code needs no change.
extends RefCounted

const PROTECT_TICKS := 0        # CUSTOM (owner 2026-12-22, "remove the 1 min capital time"): was 600, a minute with no capture and no capital move
const WIN_TICKS := 6000         # 10 minutes
const SAFE_RADIUS := 5
const IMMUNE_TICKS := 250       # owner 2026-12-08 ("Capitals should have a 25s nuke immune time"): after the shield takes a blast, 25 s in which blasts do nothing

var g
var on := false
var start := 0                  # sim tick play began
var caps := {}                  # owner id -> {tile, shield, level, st}
var by_tile := {}               # capital tile -> owner id
var fallen := {}                # owner id -> true
var winner := 0                 # last capital standing (0 = not decided)
var _holders := 0               # how many were ever given a capital
var _hit := {}                  # owner id -> nuking owner: shield already gone, falls at the next tick


func _init(main) -> void:
	g = main


func begin() -> void:
	if OS.has_environment("NO_CAPITALS"): return  # tests of other things only (like NO_LUAU_SIM)
	on = true
	start = g.sim_atk.tick
	caps.clear(); by_tile.clear(); fallen.clear(); _hit.clear(); _zones.clear(); _absorbed.clear()
	winner = 0
	_holders = 0
	_assign()


## CUSTOM (owner 2026-12-18, "make it that you can move your capital onto another city for 5M"): move the capital to one of
## the nation's own finished cities. Returns "" when done, else why not (nothing is paid then). The old capital stays a plain
## city; the shield state, a spent shield included, moves with the capital, so this is no way out of a nuke.
const MOVE_COST := 5000000.0
const MOVE_COOLDOWN_TICKS := 600  # one minute


func move_capital(id: int, tile: int) -> String:
	if not on or not caps.has(id) or fallen.has(id) or not g.nations[id].alive:
		return "You have no capital"
	var cap: Dictionary = caps[id]
	if protected_now():
		return "Wait for the first minute to end"
	if _hit.has(id) or not cap.shield or _immune(id):
		return "Your capital's shield is spent"
	var now: int = g.sim_atk.tick
	if now < int(cap.get("moved_at", -MOVE_COOLDOWN_TICKS)) + MOVE_COOLDOWN_TICKS:
		return "Wait a moment before moving the capital again"
	var st = g.struct_at.get(tile)
	if st == null or int(st.o) != id or int(st.k) != 0:
		return "Pick one of your own cities"
	if int(tile) == int(cap.tile):
		return "That is already your capital"
	if float(st.get("bt", 0.0)) > 0.0:
		return "That city is still being built"
	if float(g.nations[id].gold) < MOVE_COST:
		return "Not enough gold"
	g.nations[id].gold = float(g.nations[id].gold) - MOVE_COST
	by_tile.erase(cap.tile)
	cap.tile = tile
	cap.st = st
	cap.level = int(st.level)
	cap["moved_at"] = now
	by_tile[tile] = id
	g.notify_to(id, "Your capital moved", "info")
	return ""


func has_capital(id: int) -> bool:
	return caps.has(id)


func is_capital_struct(st) -> bool:
	var id: int = by_tile.get(int(st.tile), 0)
	return id > 0 and is_same(caps[id].st, st)


## The capital's 25 s after its shield was spent: blasts on it do nothing (the tile and its zone are put back).
func _immune(id: int) -> bool:
	return caps.has(id) and g.sim_atk.tick < int(caps[id].get("immune_until", 0))


func protected_now() -> bool:
	return g.sim_atk.tick - start < PROTECT_TICKS


## Nations that should have a capital and hold land but have none yet (all of them at the start).
func _assign() -> void:
	for id in range(1, g.nations.size()):
		if caps.has(id) or fallen.has(id) or not g.nations[id].alive or int(g.nations[id].land) <= 0:
			continue
		if g.kind_of(id) == SimRules.KIND_TRIBE:
			continue
		var t := _spot(id)
		if t < 0:
			continue
		var st = g.struct_at.get(t)
		if st == null:
			g._struct_add(0, t, id)
			st = g.struct_at[t]
		st.k = 0
		st.bt = 0.0
		caps[id] = {"tile": t, "shield": true, "level": int(st.level), "st": st}
		by_tile[t] = id
		_holders += 1


## The chosen start tile if the nation still holds it, else its own tile nearest the middle of its land.
func _spot(id: int) -> int:
	var n: Dictionary = g.nations[id]
	var t := int(n.get("start_tile", -1))
	if t >= 0 and t < g.owner_map.size() and g.owner_map[t] == id:
		return t
	var W: int = g.W
	var cx := int(float(n.sx) / maxf(1.0, float(n.land)))
	var cy := int(float(n.sy) / maxf(1.0, float(n.land)))
	var bb: Rect2i = n.bb
	var best := -1
	var bd := 1 << 60
	for y in range(bb.position.y, bb.end.y):
		for x in range(bb.position.x, bb.end.x):
			var i := y * W + x
			var d := (x - cx) * (x - cx) + (y - cy) * (y - cy)
			if d < bd and g.owner_map[i] == id:
				bd = d; best = i
	return best


# ---------------- nukes ----------------
# Both sims report every detonation to on_blast (GDScript: game/nukes.gd detonate; Luau: sim/arsenal.gd
# _detonate_fx, after its blasts are applied). A shielded zone is saved before the bombs land and put back once all
# of that tick's blasts are done, so the two sims stay identical.
var in_missiles := false
var _zones := {}      # owner id -> saved tiles of a zone a bomb is about to reach
var _absorbed := {}   # owner id -> true: its shield took a blast, put the zone back


## Before the missile tick: save the zones that a bomb landing this tick covers.
func before_missiles() -> void:
	in_missiles = true
	if not on:
		return
	var t: int = g.sim_atk.tick
	for ms in g.missiles:
		if ms.has("lt") and not bool(ms.get("mirv_bus", false)) and t >= int(ms.lt) + g.due_k(ms):
			before_blast(ms.to, float(ms.r))


func after_missiles() -> void:
	in_missiles = false
	flush()


func before_blast(c: Vector2, r: float) -> void:
	if not on:
		return
	for id in caps:
		if (caps[id].shield or _immune(id)) and not _zones.has(id) and _covers(c, r, caps[id].tile):
			var tiles := []
			for tt in _disk(caps[id].tile, SAFE_RADIUS):
				tiles.append([tt, g.owner_map[tt], int(g.fallout[tt]), g.struct_at.get(tt)])
			_zones[id] = tiles


func on_blast(c: Vector2, r: float, by: int) -> void:
	if not on:
		return
	for id in caps:
		var cap: Dictionary = caps[id]
		if not _covers(c, r, cap.tile):
			continue
		if cap.shield:
			cap.shield = false
			cap["immune_until"] = g.sim_atk.tick + IMMUNE_TICKS
			_absorbed[id] = true
			g.notify_to(id, "Capital shield spent. Nukes can't hurt it for %d s, then one more blast knocks you out." % (IMMUNE_TICKS / 10), "bad")
		elif _immune(id):
			_absorbed[id] = true  # (the zone is put back like the shield's)
		else:
			_hit[id] = by


func _covers(c: Vector2, r: float, tile: int) -> bool:
	var dx := tile % int(g.W) - int(c.x)
	var dy := tile / int(g.W) - int(c.y)
	return float(dx * dx + dy * dy) <= r * r


## Puts back the zones whose shield was used.
func flush() -> void:
	for id in _absorbed:
		for e in _zones.get(id, []):
			var t: int = e[0]
			if g.owner_map[t] != e[1]:
				g._set_owner(t, e[1])
			if e[2] == 0 and g.fallout[t] == 1:
				g.fallout[t] = 0
				g.fallout_list.erase(t)
				g.fallout_t[t] = 0.0  # (FIX 2026-12-23: PackedFloat32Array.erase(t) removed the first heat value equal to the tile number, shifting the glow array)
				g.fallout_hot.erase(t)
				if g.net_rec: g.net_fdirty.append(t)
				if g.luau_frec: g.luau_fdirty.append(t); g.luau_fdirty.append(0)
			if e[3] != null and not g.struct_at.has(t):
				_put_back(e[3])
			g._repaint(t)
	_absorbed.clear()
	_zones.clear()


func _disk(center: int, r: int) -> PackedInt32Array:
	var out := PackedInt32Array()
	var W: int = g.W
	var H: int = g.H
	for dy in range(-r, r + 1):
		for dx in range(-r, r + 1):
			var x := center % W + dx
			var y := center / W + dy
			if dx * dx + dy * dy <= r * r and x >= 0 and y >= 0 and x < W and y < H:
				out.append(y * W + x)
	return out


func _put_back(st) -> void:
	g.structs.append(st)
	g.struct_at[st.tile] = st
	g._sv += 1
	g._own_sv[st.o] = g._own_sv.get(st.o, 0) + 1
	if st.k in g.RAIL_KINDS:
		g._rail_sv += 1


# ---------------- once per tick, before the economy (which turns "no land" into eliminated and pays the gold) ----------------
func tick() -> void:
	if not on:
		return
	var falling := {}  # id -> who did it
	for id in caps.keys():
		var cap: Dictionary = caps[id]
		var t: int = cap.tile
		if not g.nations[id].alive:
			_drop(id)
			continue
		if _hit.has(id):
			falling[id] = _hit[id]
			continue
		var ow: int = g.owner_map[t]
		if ow != id:
			if protected_now():
				g._set_owner(t, id)
			elif ow > 0:
				falling[id] = ow
				continue
			else:
				g._set_owner(t, id)  # (neutral without a nuke on it: strikes and the like cannot take a capital)
		_repair(cap, id)
	_hit.clear()
	if not falling.is_empty():
		_fall(falling)
	if g.sim_atk.tick % 10 == 0:
		_assign()
	_check_winner()


## The capital city survives conventional weapons at level 1 (owner 2026-12-09): above level 1 they knock it down a level at a
## time (SimArsenal.damage_struct), and at level 1 it is put back at full health, never destroyed.
func _repair(cap: Dictionary, id: int) -> void:
	var st = cap.st
	if not is_same(g.struct_at.get(cap.tile), st):
		if g.struct_at.has(cap.tile):
			g._struct_remove(g.struct_at[cap.tile])
		st.o = id
		_put_back(st)
	cap.level = int(st.level)
	var full: int = g.sim_ars.struct_hp_full(st)
	if int(st.level) <= 1 and int(st.get("hp", full)) < full:
		st.hp = full


func _drop(id: int) -> void:
	by_tile.erase(caps[id].tile)
	caps.erase(id)
	fallen[id] = true


func _fall(falling: Dictionary) -> void:
	# the last capitals falling together: the nation with the most land stays, and wins (after 10 minutes)
	if falling.size() == caps.size() and falling.size() > 1 and g.sim_atk.tick - start >= WIN_TICKS:
		var best := 0
		for id in falling:
			if best == 0 or int(g.nations[id].land) > int(g.nations[best].land):
				best = id
		falling.erase(best)
		winner = best
	for id in falling:
		var by: int = falling[id]
		_drop(id)
		_wipe(id, by)


## Knocked out: attacks and units gone, every tile neutral; last_by tells the economy who gets the gold.
func _wipe(id: int, by: int) -> void:
	var n: Dictionary = g.nations[id]
	g.sim_atk.scale_owner(id, 0.0)
	n.troops = 0.0
	# attacks aimed at it end too, their troops go home: their target is gone, and they went on 'attacking' it (owner report
	# 2026-12-08, "After the capital gets taken the attackers keep attacking")
	# CUSTOM (owner 2026-12-22, "after you conquer a country the attack should keep going until neutral land is conquered"): the
	# attacker's troops in flight are not sent home but go on into the neutral land the fallen nation leaves (started below, once its tiles are neutral)
	var carry: Array = []
	for a in g.attacks.duplicate():
		if int(a.t) == id and not a.get("dead", false):
			var at: int = int(a.a)
			var tr: float = maxf(float(a.troops), 0.0) + maxf(float(a.get("pend", 0.0)), 0.0)
			a.pend = 0.0
			g.sim_atk.end_attack(a, false)
			if g.nations[at].alive and at != id: carry.append([at, tr])
	for bt in g.boats.duplicate():
		if bt.a == id: SimWarships.erase_ref(g.boats, bt)
	for ws in g.warships.duplicate():
		if ws.o == id: SimWarships.erase_ref(g.warships, ws)
	var W: int = g.W
	var bb: Rect2i = n.bb
	for y in range(bb.position.y, bb.end.y):
		for x in range(bb.position.x, bb.end.x):
			var i := y * W + x
			if g.owner_map[i] == id:
				# CUSTOM (owner 2026-12-22, "the structures shouldn't automatically be yours, they can be claimed by anyone"; it was
				# 2026-12-18: they went to the conqueror): the land turns neutral and its structures are left as ruins, which whoever
				# takes the tile gets back as a finished structure of the same level (game/map.gd _set_owner)
				if not g.struct_at.is_empty() and g.struct_at.has(i):
					var rs = g.struct_at[i]
					if not is_capital_struct(rs): g.ruins[i] = [int(rs.k), int(rs.get("level", 1))]
				g._set_owner(i, g.NEUTRAL)
				g._repaint(i)
	for c in carry:
		g.sim_atk.start(int(c[0]), 0, float(c[1]))  # (troops already off the attacker's books: end_attack(a, false) kept them; it takes them back when no front exists)
	n["last_by"] = by if by != id else 0
	g.capital_knockouts[id] = true
	g.notify_to(id, "Your capital fell. You are out.", "bad")
	if by > 0 and by != id:
		g.notify_to(by, "You knocked out %s. Their capital fell." % g._nname_to(id, by), "good")


func _check_winner() -> void:
	if winner != 0 or _holders < 2 or g.sim_atk.tick - start < WIN_TICKS or caps.is_empty():
		return
	var sides := {}
	for id in caps:
		var team := int(g.nations[id].get("team", 0))
		sides[team if team > 0 else -id] = true
	if sides.size() != 1:
		return
	for id in caps:  # a team: its member with the most land
		if winner == 0 or int(g.nations[id].land) > int(g.nations[winner].land):
			winner = id
