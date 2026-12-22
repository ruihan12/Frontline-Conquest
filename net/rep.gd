# Replication codec (multiplayer phase 1). The host records every owner change in main.net_dirty
# (map.gd _set_owner, only while main.net_rec is on) and sends them as runs; a client replays them through
# its own _set_owner, so land counts, borders and structures' ownership stay derived exactly as in the sim.
# A snapshot is the same thing for every owned tile. Nation scalars (troops, gold, alive) ride along.
# Per-client id remap: the receiving player is always nation 1 (PLAYER is a const used about 500 times),
# so ids 1 and `my` are swapped in everything sent to that client and in every intent it sends back.
class_name NetRep
extends RefCounted


## CUSTOM (owner 2026-12-07, desync detector): a cheap check of the ownership map. SAMPLE_N tiles picked by `salt`
## (the tick, so each second looks at other tiles), their owners seen from receiver `my` (the host swaps ids 1 and
## `my`, a viewer uses 1), folded into 32 bits. The host sends it on every 10th tick; a viewer that computes another
## value asks for a snapshot (C_RESYNC).
const SAMPLE_N := 4096
static func sample_hash(owner_map: PackedInt32Array, salt: int, my: int) -> int:
	var n := owner_map.size()
	if n == 0:
		return 0
	var h := 5381
	var step := 7919 if n > 7919 else 1
	for i in SAMPLE_N:
		var t: int = (i * step + salt * 131) % n
		var o: int = owner_map[t]
		if o > 0:
			o = swap_id(o, my)
		h = ((h * 33) ^ (o + 3) ^ (t & 0xff)) & 0xFFFFFFFF
	return h


static func swap_id(id: int, my: int) -> int:
	if my <= 1 or id <= 0:
		return id
	if id == 1:
		return my
	if id == my:
		return 1
	return id


static func _put_varint(b: PackedByteArray, v: int) -> void:
	while v >= 0x80:
		b.append((v & 0x7f) | 0x80)
		v >>= 7
	b.append(v)


static func _get_varint(b: PackedByteArray, pos: Array) -> int:
	var v := 0
	var sh := 0
	var p: int = pos[0]
	while true:
		var c: int = b[p]
		p += 1
		v |= (c & 0x7f) << sh
		if c < 0x80:
			break
		sh += 7
	pos[0] = p
	return v


## Owner changes since the last call, as a compressed packet for the client whose own nation is `my`.
## Takes (and clears) main.net_dirty; tiles that changed twice are sent once with their final owner.
static func encode_changes(main, my := 1) -> PackedByteArray:
	var tiles: PackedInt32Array = main.net_dirty
	main.net_dirty = PackedInt32Array()
	return encode_tiles(main, tiles, my)


## Every owned tile (a full snapshot of territory).
static func encode_snapshot(main, my := 1) -> PackedByteArray:
	var tiles := PackedInt32Array()
	var om: PackedInt32Array = main.owner_map
	for i in om.size():
		if om[i] > 0:
			tiles.append(i)
	return encode_tiles(main, tiles, my)


static func encode_tiles(main, tiles: PackedInt32Array, my := 1) -> PackedByteArray:
	var om: PackedInt32Array = main.owner_map
	var seen := {}
	var uniq := PackedInt32Array()
	for t in tiles:
		if not seen.has(t):
			seen[t] = true
			uniq.append(t)
	uniq.sort()
	var raw := PackedByteArray()
	_put_varint(raw, uniq.size())
	var prev := 0
	for t in uniq:
		_put_varint(raw, t - prev)
		prev = t
		var o: int = om[t]
		# owner: 0 neutral, water stays -1 on both sides so only land owners travel; map to o + 1 for a varint
		_put_varint(raw, 0 if o <= 0 else swap_id(o, my))
	return raw.compress(FileAccess.COMPRESSION_DEFLATE)


## Replays a packet into `main` (a remote client). Returns the number of tiles applied.
static func apply_tiles(main, packet: PackedByteArray) -> int:
	if packet.is_empty():
		return 0
	# the uncompressed size is not stored: inflate with a generous bound (4 bytes per tile varint pair at most 8)
	var raw := packet.decompress_dynamic(64 * 1024 * 1024, FileAccess.COMPRESSION_DEFLATE)
	var pos := [0]
	var n := _get_varint(raw, pos)
	var t := 0
	for _k in n:
		t += _get_varint(raw, pos)
		var o := _get_varint(raw, pos)
		main._set_owner(t, o)
	return n


## Nation scalars for the client whose nation is `my`: [{id, troops, gold, alive, bonus_rate, reinf_cd, don_cd, don_gcd, killer}] (bonus_rate: the
## averaged trade ship and train gold the gold rate label adds, which only the host's sim counts; reinf_cd: seconds
## until Reinforcements are ready again, which the HUD button counts down; don_cd / don_gcd: seconds until the next
## troop / gold donation, which the radial menu shows; killer: a fallen nation's last_by, 0 while alive, added
## 2026-12-02 for the online ELIMINATED screen; an older peer ignores it / sends none).
static func encode_nations(main, my := 1, only := -1) -> PackedByteArray:
	var out := []
	for id in (range(1, main.nations.size()) if only < 0 else [only]):
		var nn: Dictionary = main.nations[id]
		var alive := bool(nn.get("alive", true))
		# a fallen nation's army reads 0, as upstream Sim._eliminate (o_troops = 0); the port's sim keeps the number
		var troops := float(nn.get("troops", 0.0)) if alive or int(nn.get("land", 0)) > 0 else 0.0
		out.append([swap_id(id, my), troops, float(nn.get("gold", 0.0)), alive, float(main.bonus_rate.get(id, 0.0)), float(nn.get("reinf_cd", 0.0)), float(nn.get("don_cd", 0.0)), float(nn.get("don_gcd", 0.0)),
			0 if alive else swap_id(int(nn.get("last_by", 0)), my)])
	return var_to_bytes(out).compress(FileAccess.COMPRESSION_DEFLATE)


static func apply_nations(main, packet: PackedByteArray) -> void:
	var raw := packet.decompress_dynamic(16 * 1024 * 1024, FileAccess.COMPRESSION_DEFLATE)
	var arr: Array = bytes_to_var(raw)
	for e in arr:
		var id: int = e[0]
		if id < main.nations.size():
			var nn: Dictionary = main.nations[id]
			nn.troops = e[1]
			nn.gold = e[2]
			# a nation we took the last tile of falls: count it for the result's "Nations eliminated" (the host's
			# sim counts it in economy.gd; a viewer runs no sim). upstream UIAdvisor.on_owner_eliminated
			if bool(nn.get("alive", true)) and not bool(e[3]) and id != 1 and e.size() > 8 and int(e[8]) == 1 \
					and main.net_remote and main.state == "play":
				main.stats.elims = int(main.stats.get("elims", 0)) + 1
			nn.alive = e[3]
			if e.size() > 4:
				if float(e[4]) > 0.0: main.bonus_rate[id] = float(e[4])
				else: main.bonus_rate.erase(id)
			if e.size() > 5:
				nn["reinf_cd"] = float(e[5])
			if e.size() > 7:
				nn["don_cd"] = float(e[6])
				nn["don_gcd"] = float(e[7])
			if e.size() > 8 and int(e[8]) > 0:
				nn["last_by"] = int(e[8])  # who took the last tile (the ELIMINATED screen's "Conquered by")


# ---- entity lists (structures, boats, trade ships, warships, missiles) ----
# Plain dictionaries, so the whole list travels as one var blob (versioned by the sender: structs only when
# main._sv changes, the moving lists every tick for now). `own` names the keys holding nation ids (swapped per client).
# attacks are not here yet: their frontier arrays are large and the client only needs the display fields.
const LISTS := {
	"structs": {"own": ["o"]},
	"boats": {"own": ["a"]},
	"traders": {"own": ["o"]},
	"warships": {"own": ["o"]},
	"missiles": {"own": ["o", "tgt_o"]},
	"planes": {"own": ["o"]},
	"attacks": {"own": ["a", "t"], "keep": ["a", "t", "troops", "aid", "started", "sent", "last", "retreat_at", "tgt"]},  # light: no front/history
	# the Arsenal's shells, air strikes and slugs in flight (main.munitions = sim_ars.munitions); "t" is added on the way
	# out: the ticks it has flown, so the viewer moves it smoothly between packets (ViewerMotion) without the host's tick
	"munitions": {"own": ["o", "victim"], "keep": ["uid", "nk", "o", "from", "to", "tile", "t0", "t1", "victim"]},
	# warship and defense post shells in flight (main.sim_ws.shells, made plain by _wshell_records: the sim's hold
	# the shooter and target dicts); a viewer keeps them in main.wshells and finds the target by kind and uid
	"wshells": {"own": ["o"]},
	# SAM missiles in flight (upstream Ev.SAM_LAUNCH goes to every client): plain records {o, from, to, t0, t1, hit}
	# made by _samshot_records from the host's sim_ars.sam_shots; a viewer keeps them in main.samshots, draws each
	# from the SAM to the intercept point and plays the burst where "hit" first shows (upstream BOOM radius 0)
	"samshots": {"own": ["o"]},
	# CUSTOM (owner 2026-12-22): the ruins a fallen nation left, [{tile, k, level}], drawn as grey plates; sent with "structs" (when _sv changes)
	"ruinlist": {"own": []},
}


## The sim-side list a LISTS entry is read from (the host) and written to (a viewer).
static func list_of(main, name: String) -> Array:
	match name:
		"munitions":
			return main.sim_ars.munitions if main.sim_ars != null else []
		"wshells":
			if main.net_remote or main.sim_ws == null:
				return main.wshells
			return _wshell_records(main)
		"samshots":
			if main.net_remote or main.sim_ars == null:
				return main.samshots
			return _samshot_records(main)
		"ruinlist":
			if main.net_remote:
				return main.ruin_list
			var rr := []
			for t in main.ruins:
				rr.append({"tile": int(t), "k": int(main.ruins[t][0]), "level": int(main.ruins[t][1])})
			return rr
	return main.get(name)


## The host's SAM shots as plain records: {o (the SAM's owner), from (the SAM, map tiles), to (where the missile
## is met: its arc at the planned tick, as the unit layer draws it), t0, t1 (fire and intercept ticks), hit (the
## missile went down to this shot)}. "to" is worked out once per shot.
static func _samshot_records(main) -> Array:
	var out := []
	for s in main.sim_ars.sam_shots:
		var ms = s.get("ms")
		if not s.has("_to"):
			s["_to"] = s.from if ms == null else main._missile_world_pos(ms, clampf(int(s.k) * SimArsenal.DT_TICK
				/ maxf(0.001, float(ms.dur)), 0.0, 1.0)) / main.TS
		var hit: bool = ms != null and bool(ms.get("shot_down", false)) and int(ms.get("sam_hit", -1)) == int(s.t1)
		out.append({"o": int(s.o), "from": s.from, "to": s._to, "t0": int(s.t0), "t1": int(s.t1), "hit": hit})
	return out


## The host's shells as plain records: {o, from, t0, t1, tk (0 a transport, 1 a warship), tid (its uid), tp (where it
## is now, map tiles)}. Shells at a trade ship or a target without a uid are left out (none are fired at them).
static func _wshell_records(main) -> Array:
	var out := []
	for sh in main.sim_ws.shells:
		if not (sh is Dictionary and sh.has("from") and sh.has("target")):
			continue
		var tg = sh.target
		if not (tg is Dictionary) or not (tg.get("ref") is Dictionary):
			continue
		var tk := 0 if tg.kind == "boat" else (1 if tg.kind == "ws" else -1)
		if tk < 0 or not tg.ref.has("uid"):
			continue
		var t1 := int(sh.t1)
		out.append({"o": int(sh.o), "from": sh.from, "t0": int(sh.get("t0", t1 - 3)), "t1": t1, "tk": tk,
			"tid": int(tg.ref.uid), "tp": main.sim_ws.unit_pos(tg)})
	return out


## Ships on a fixed route (transports, trade ships): the route (pts, cum) travels once per ship and receiver; after
## that only these fields do (ROUTE_LITE), as {uid, ..., "_l": true}. Trade ships have no uid in the sim, so the host
## stamps a net id ("nuid") on its own record the first time one is sent. Their port records (src, dst) never travel.
const ROUTED := ["boats", "traders"]
const ROUTE_LITE := ["uid", "d", "a", "o", "troops"]
const ROUTE_NEVER := ["src", "dst"]
static var _nuid := 0


## `sent` (optional, one per receiver, kept by the caller): {list name: {uid: true}} of the routed ships this
## receiver already holds; pass {} again (or clear it) to make every route travel again (a fresh snapshot).
static func encode_lists(main, my := 1, names := [], sent := {}, mine := -1) -> PackedByteArray:
	var out := {}
	for name in LISTS:
		if not names.is_empty() and not names.has(name):
			continue
		if name == "ruinlist" and main.ruins.is_empty():
			continue  # (never sent empty: an older viewer errors on a list it does not know; a ruin whose land was taken is hidden by the structure standing on it)
		var own: Array = LISTS[name].own
		var arr := []
		var routed: bool = ROUTED.has(name)
		var had: Dictionary = sent.get(name, {}) if routed else {}
		var now_has := {}
		for e in list_of(main, name):
			if mine >= 0 and name == "attacks" and int(e.a) != mine and int(e.t) != mine:
				continue  # per-tick own packet: only the attacks this player is in
			var d: Dictionary
			if routed:
				if not e.has("uid") and not e.has("nuid"):
					_nuid += 1
					e["nuid"] = _nuid
				var uid := int(e.get("uid", e.get("nuid", 0)))
				now_has[uid] = true
				if had.has(uid):
					d = {"_l": true}
					for kk in ROUTE_LITE:
						if e.has(kk): d[kk] = e[kk]
				else:
					d = e.duplicate(false)
					for kk in ROUTE_NEVER: d.erase(kk)
					d.erase("nuid")
				d["uid"] = uid
			else:
				d = e.duplicate(false)
			if LISTS[name].has("keep"):
				var lite := {}
				for kk in LISTS[name].keep:
					if d.has(kk): lite[kk] = d[kk]
				d = lite
			for k in own:
				if d.has(k):
					d[k] = swap_id(int(d[k]), my)
			if name == "munitions" or name == "wshells" or name == "samshots":
				d["t"] = float(int(main.sim_atk.tick) - int(d.get("t0", 0)))
			arr.append(d)
		out[name] = arr
		if routed:
			sent[name] = now_has
	return var_to_bytes(out).compress(FileAccess.COMPRESSION_DEFLATE)


## Test helper: does this lists packet carry the named list?
static func decode_lists_has(packet: PackedByteArray, name: String) -> bool:
	var got: Dictionary = bytes_to_var(packet.decompress_dynamic(64 * 1024 * 1024, FileAccess.COMPRESSION_DEFLATE))
	return got.has(name)


static func apply_lists(main, packet: PackedByteArray, draw_sample := Callable(), partial := false) -> void:
	var raw := packet.decompress_dynamic(64 * 1024 * 1024, FileAccess.COMPRESSION_DEFLATE)
	var got: Dictionary = bytes_to_var(raw)
	for name in got:
		var dst: Array = list_of(main, name)
		if name == "attacks":
			_apply_attacks(main, got[name], partial)
			continue
		var incoming: Array = got[name]
		if ROUTED.has(name):
			incoming = _merge_routes(dst, incoming)
		if name == "munitions":
			_new_slug_beams(main, dst, incoming)
		elif name == "samshots":
			_new_sam_bursts(main, dst, incoming)
		if draw_sample.is_valid():
			draw_sample.call(name, dst, incoming)
		dst.clear()
		dst.append_array(incoming)
	if got.has("structs"):
		main.struct_at.clear()
		for st in main.structs:
			main.struct_at[int(st.tile)] = st
		main._sv += 1


## A viewer's railgun flash (main.beams, game/strikes.gd draws and ages it): the host adds one where it fires a slug
## (sim/arsenal.gd launch_strike), which never runs here, so each slug that is new in this packet and fresh (fired
## within the last 6 ticks, not one already in flight when a snapshot came) gets its flash from the gun to the target.
static func _new_slug_beams(main, old: Array, incoming: Array) -> void:
	var seen := {}
	for m in old:
		if m is Dictionary: seen[_mun_key(m)] = true
	for m in incoming:
		if not (m is Dictionary) or int(m.get("nk", -1)) != SimRules.N_SLUG:
			continue
		if seen.has(_mun_key(m)) or float(m.get("t", 0.0)) > 6.0:
			continue
		main.beams.append({"a": m.from, "b": m.to, "t": 0.0})


## A viewer's intercept burst (the host's sim/arsenal.gd sam_resolve / _sam_hit_fx: a pop ring and the "sam" burst,
## upstream's BOOM radius 0 that every client draws): once per shot, the first packet where its "hit" shows.
static var sam_bursts := 0  # (tests: how many bursts viewers have played)


static func _new_sam_bursts(main, old: Array, incoming: Array) -> void:
	var seen := {}
	for s in old:
		if s is Dictionary and bool(s.get("hit", false)): seen[_sam_key(s)] = true
	for s in incoming:
		if not (s is Dictionary) or not bool(s.get("hit", false)) or seen.has(_sam_key(s)):
			continue
		sam_bursts += 1
		var ip: Vector2 = s.get("to", Vector2.ZERO)
		if main.fx_layer != null:
			main.fx_layer.pop(int(floor(ip.y)) * main.W + int(floor(ip.x)), Color(1, 0.85, 0.5))
			main.fx_layer.burst("sam", ip.x, ip.y)


static func _sam_key(s: Dictionary) -> Array:
	return [s.get("o"), s.get("from"), s.get("t0"), s.get("t1")]


static func _mun_key(m: Dictionary) -> Array:
	return [m.get("uid"), m.get("o"), m.get("nk"), m.get("t0"), m.get("from"), m.get("to")]


## Routed ships sent as {uid, d, ..., _l}: the rest (route, cum, ...) comes from the record this viewer already holds.
## A light record whose ship this viewer never got is dropped (it can't be drawn without its route).
static func _merge_routes(old: Array, incoming: Array) -> Array:
	var by_uid := {}
	for e in old:
		if e.has("uid"): by_uid[int(e.uid)] = e
	var out := []
	for e in incoming:
		if not e.has("_l"):
			out.append(e)
			continue
		var prev = by_uid.get(int(e.get("uid", -1)))
		if prev == null:
			continue
		var full: Dictionary = {}
		for k in prev:
			if not str(k).begins_with("_draw"):
				full[k] = prev[k]
		for k in e:
			if k != "_l": full[k] = e[k]
		out.append(full)
	return out


## A viewer's attack list: updated in place by attack id so the label springs keep moving smoothly.
## partial: `incoming` is only the attacks the viewer (nation 1) is in (the per-tick S_MINE packet); other rows stay.
## Rows with aid < 0 are the client's own predictions (MPClient), kept until it drops them.
static func _apply_attacks(main, incoming: Array, partial := false) -> void:
	var have := {}
	for a in main.attacks:
		have[int(a.aid)] = a
	var out := []
	for e in incoming:
		var cur = have.get(int(e.aid))
		if cur == null:
			cur = {"front": {}, "hk": PackedInt64Array(), "ht": PackedInt32Array(), "head": -1, "chew": 0.0, "frozen_from": 0,
				"counter": false, "vel": Vector2.ZERO, "pend": 0.0, "shown": float(e.troops)}
			cur.disp = e.tgt
		for k in e:
			cur[k] = e[k]
		out.append(cur)
	for a in main.attacks:
		if int(a.aid) < 0 or (partial and int(a.a) != 1 and int(a.t) != 1):
			out.append(a)
	main.attacks.clear()
	main.attacks.append_array(out)


## Per-tick packet for one player: their own nation's numbers and the attacks they are in (a few hundred bytes).
## `ack`: the number (C_INTENT "seq") of the last order the server took from this player, applied or refused, so the
## numbers in this packet already include it (-1: none yet). An older viewer reads only the first two entries.
static func encode_mine(main, my: int, ack := -1) -> PackedByteArray:
	return var_to_bytes([encode_nations(main, my, my), encode_lists(main, my, ["attacks"], {}, my), ack])


## Returns the packet's acknowledged order number, -1 when it has none (an older server).
static func apply_mine(main, packet: PackedByteArray, draw_sample := Callable()) -> int:
	var p: Array = bytes_to_var(packet)
	apply_nations(main, p[0])
	apply_lists(main, p[1], draw_sample, true)
	return int(p[2]) if p.size() > 2 and (p[2] is int) else -1


## Structure timers (owner report 2026-12-02, "frozem": silo and SAM bars froze online). The structs list only travels
## when main._sv changes (a build, upgrade, capture or loss), but a structure's construction countdown (bt), its
## reload stamps (shots) and its hp change every tick on the host without a bump, and viewers never run the sim: a new
## building stayed grey with its bar stuck where the last list left it, and a silo's launches never showed a reload.
## Each tick the host sends the structures whose (bt, hp, shot count, last shot) changed since the last tick, as one flat
## float list [tile, bt, hp, n, n stamps, ...]; `sent` (kept by the caller, shared by all peers) maps tile -> Vector4.
## Empty bytes: nothing changed. Tiles are map tiles, the same in every viewer's id space.
static func encode_struct_timers(main, sent: Dictionary) -> PackedByteArray:
	var out := PackedFloat64Array()
	var now := {}
	for st in main.structs:
		var tile := int(st.tile)
		var bt := float(st.get("bt", 0.0))
		var hp := float(st.get("hp", -1))
		var shots: Array = st.get("shots", [])
		var n := shots.size()
		var sig := Vector4(bt, hp, n, float(shots[n - 1]) if n > 0 else -1.0)
		now[tile] = sig
		var was = sent.get(tile)
		if was != null and was == sig:
			continue
		if was == null and bt <= 0.0 and n == 0:
			continue  # (a structure the lists already show at rest: nothing for the bar)
		out.append(tile); out.append(bt); out.append(hp); out.append(n)
		for t in shots: out.append(float(t))
	sent.clear()
	sent.merge(now)
	if out.is_empty():
		return PackedByteArray()
	return out.to_byte_array().compress(FileAccess.COMPRESSION_DEFLATE)


## A viewer: writes the timers into the structures it holds (by tile) and refreshes the reload fields (cd, cmax) the
## HUD's "reloading (Ns)" texts read. Tiles it has no structure on are skipped (the next structs list brings them).
static func apply_struct_timers(main, packet: PackedByteArray) -> void:
	var v := packet.decompress_dynamic(16 * 1024 * 1024, FileAccess.COMPRESSION_DEFLATE).to_float64_array()
	var q := 0
	while q + 4 <= v.size():
		var tile := int(v[q])
		var bt: float = v[q + 1]
		var hp: float = v[q + 2]
		var n := int(v[q + 3])
		q += 4
		var shots: Array = []
		for c in n:
			shots.append(int(v[q + c]))
		q += n
		var st = main.struct_at.get(tile)
		if not (st is Dictionary):
			continue
		st["bt"] = bt
		if hp >= 0.0:
			st["hp"] = int(hp)
		st["shots"] = shots
		if main.sim_ars != null and int(st.k) in SimRules.SLOT_KINDS and bt <= 0.0:
			main.sim_ars._refresh_cd(st)


## Fallout (the host's sim sets it; viewers never run the sim): tiles + flag, so viewers draw and price it like the host.
## `fresh` (a delta, not the snapshot) also starts the glow.
static func encode_fallout(main, tiles: PackedInt32Array) -> PackedByteArray:
	var seen := {}
	var uniq := PackedInt32Array()
	for t in tiles:
		if not seen.has(t):
			seen[t] = true
			uniq.append(t)
	uniq.sort()
	var raw := PackedByteArray()
	_put_varint(raw, uniq.size())
	var prev := 0
	for t in uniq:
		_put_varint(raw, t - prev)
		prev = t
		_put_varint(raw, 1 if main.fallout[t] == 1 else 0)
	return raw.compress(FileAccess.COMPRESSION_DEFLATE)


static func snapshot_fallout(main) -> PackedByteArray:
	var all := PackedInt32Array()
	for t in main.fallout_list:
		if main.fallout[t] == 1:
			all.append(int(t))
	return encode_fallout(main, all)


## Before a full snapshot: drop the viewer's own fallout (after a resume it may hold tiles the host has cleared since,
## which snapshot_fallout does not list), so the snapshot's S_FALLOUT is the whole picture.
static func clear_fallout(main) -> void:
	if main.fallout_list.is_empty():
		return
	var ts: Array = main.fallout_list.keys()
	main.fallout_list.clear()
	for t in ts:
		var i: int = int(t)
		if i >= 0 and i < main.fallout.size():
			main.fallout[i] = 0
			main.fallout_hot.erase(i)
			if i < main.fallout_t.size(): main.fallout_t[i] = 0.0
			main._repaint(i)


static func apply_fallout(main, packet: PackedByteArray, fresh := true) -> void:
	if packet.is_empty():
		return
	var raw := packet.decompress_dynamic(64 * 1024 * 1024, FileAccess.COMPRESSION_DEFLATE)
	var pos := [0]
	var n := _get_varint(raw, pos)
	var t := 0
	for _k in n:
		t += _get_varint(raw, pos)
		var v := _get_varint(raw, pos)
		if t < 0 or t >= main.fallout.size():
			continue
		main.fallout[t] = v
		if v == 1:
			main.fallout_list[t] = true
			if fresh:
				main.fallout_t[t] = 60.0
				main.fallout_hot[t] = true
				if main.fallout_glow != null: main.fallout_glow.on_fallout(t)
		else:
			main.fallout_list.erase(t)
		main._repaint(t)
