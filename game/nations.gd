extends "res://game/map.gd"
const CapitalsC := preload("res://sim/capitals.gd")
# Nations and the RoWorld spawn phase

# ---------------- nations ----------------
func _new_nation(nm: String, col: Color, ai: bool) -> int:
	if border.size() != nations.size():
		border.clear()
		for _k in nations.size(): border.append({})
	border.append({})
	nations.append({"name": nm, "color": col, "ai": ai, "land": 0, "troops": 0.0, "gold": 0.0, "bb": Rect2i(), "alive": true, "sx": 0.0, "sy": 0.0, "regen": 0.0, "reinf_cd": 0.0, "pop": 0.0})
	return nations.size() - 1

func _find_spawn_tile(cx: int, cy: int) -> int:
	for r in range(0, 200, 3):
		for k in 40:
			var x := clampi(cx + rng.randi_range(-r, r), 0, W - 1)
			var y := clampi(cy + rng.randi_range(-r, r), 0, H - 1)
			if owner_map[y * W + x] == NEUTRAL:
				return y * W + x
	return -1

func _claim_blob(id: int, c: int, r: int) -> void:
	var cx := c % W
	var cy := c / W
	# slightly irregular blob: radius wobbles +-12% with angle
	var ph := rng.randf() * TAU; var ph2 := rng.randf() * TAU
	for y in range(cy - r - 2, cy + r + 3):
		for x in range(cx - r - 2, cx + r + 3):
			var ang := atan2(float(y - cy), float(x - cx))
			var rr := float(r) * (1.0 + 0.08 * sin(3.0 * ang + ph) + 0.04 * sin(5.0 * ang + ph2))
			if x >= 0 and y >= 0 and x < W and y < H and Vector2(x - cx, y - cy).length() <= rr + 0.3:
				var i := y * W + x
				if owner_map[i] == NEUTRAL:
					_set_owner(i, id)

func _clear_nation(id: int) -> void:
	for i in W * H:
		if owner_map[i] == id:
			_set_owner(i, NEUTRAL)

func _add_shake(amount: float) -> void:
	var sh_i := clampi(int(save.get("settings", {}).get("shake_i", 1)), 0, 2)
	var mult: float = SHAKE_MULT[sh_i]
	if mult <= 0.0: return
	var scaled := amount * mult
	shake_amp = clampf(maxf(shake_amp, scaled) + scaled * 0.22, 0.0, 7.5 * mult)

## Minimum time the "Deploying a new world" screen stays up (native map build ~0.7 s, web ~2-3 s).
const MIN_LOAD_S := 3.0

func _load_progress(v: float) -> void:
	if load_bar: load_bar.value = v * 100.0
	if client != null and _loading: client.set_loading(true, v)

## Drops everything the finished round left in the sim lists and the client layers (no map work).
var nuke_queue: Array = []  # [due_tick, kind, tile, owner]: bulk nukes waiting their 0.2 s turn (game/economy.gd)

func _clear_round_state() -> void:
	sim_cap = null
	remote_capitals.clear()
	capital_knockouts.clear(); ruins.clear(); ruin_list.clear()
	nuke_queue.clear()
	nations.clear(); nations.append({})
	bonus_acc.clear(); bonus_rate.clear()
	border.clear(); border.append({})
	attacks.clear(); boats.clear(); missiles.clear(); warships.clear(); traders.clear()
	structs.clear(); struct_at.clear(); _sv += 1
	blasts.clear(); shells.clear(); notes.clear(); cap_fx.clear(); floats.clear(); trains.clear()
	planes.clear(); beams.clear(); wshells.clear(); samshots.clear(); allies.clear()
	# everything the finished round cached (rails, paths, embargoes, fallout glow): a new world starts clean
	rail_cache.clear(); _rail_nb_cache.clear(); _rail_mst.clear(); path_cache.clear(); path_fail.clear(); embargoes.clear(); trade_war.clear()
	traitor.clear(); ally_warned.clear(); ally_ext.clear(); ally_extensions.clear()
	if fallout_glow != null: fallout_glow.reset()
	if sim_ars: sim_ars.reset()
	if sim_ws: sim_ws.reset()
	sel_ws = null; build_sel = -1
	if names != null: names.unbind()
	if ranges != null: ranges.unbind()
	if fx_layer != null: fx_layer.unbind()
	if surface != null: surface.clear()
	dirty = true

func _set_world_visible(on: bool) -> void:
	for sp in chunk_sp:
		if is_instance_valid(sp): sp.visible = on
	if gpu_map != null: gpu_map.set_visible(on)
	if fx_layer != null and fx_layer.get_parent() is CanvasLayer:
		fx_layer.get_parent().visible = on

func _start_game_ui() -> void:
	if _loading: return
	_loading = true
	if load_ov == null:
		load_ov = ColorRect.new(); (load_ov as ColorRect).color = Color(0.03, 0.05, 0.10, 0.88)
		load_ov.set_anchors_preset(Control.PRESET_FULL_RECT); load_ov.mouse_filter = Control.MOUSE_FILTER_STOP
		ui.add_child(load_ov)
		var lb := _head(load_ov, "LOADING MAP", Vector2(0, 380), 30, TEXT, 1600, HORIZONTAL_ALIGNMENT_CENTER)
		lb.set_meta("t", 1)
		load_bar = ProgressBar.new(); load_bar.position = Vector2(600, 440); load_bar.size = Vector2(400, 18)
		load_bar.show_percentage = false
		load_bar.add_theme_stylebox_override("background", _flat(Color(1, 1, 1, 0.10), 9, Color(0, 0, 0, 0), 0))
		load_bar.add_theme_stylebox_override("fill", _flat(ORANGE_Y, 9, Color(0, 0, 0, 0), 0))
		load_ov.add_child(load_bar)
	if client != null:
		# the ported busy chip shows the progress: the overlay only blocks clicks
		(load_ov as ColorRect).color = Color(0, 0, 0, 0)
		for ch in load_ov.get_children(): ch.visible = false
	load_ov.visible = true; load_ov.move_to_front(); _load_progress(0.05)
	var load_t0 := Time.get_ticks_msec()
	# the finished round must not show through while the new map builds (old territory, buildings, names).
	# The title's attract sim stops here: it ticked on through the load (state stays "menu"), and its attacks,
	# still held in Luau, kept writing owners of nations the cleared list no longer had (web debug build:
	# "Out of bounds get index" in _set_owner at every match start). Luau's lists are emptied too, as
	# _clear_world_view (game/ui_anim.gd, later in the chain) does.
	if attract_on:
		attract_on = false
		_tick_stage = 0
		tick_acc = 0.0
		_clear_round_state()
		# the attract world's queued repaints point at owners the cleared list no longer has
		_rp_clear(); _pend_paint.clear()
		drops.clear()
		if sim_atk != null: sim_atk.reset()
		if sim_rails != null: sim_rails.luau_reset()
		if luau_link != null: luau_link.reset_world(self)
		if client != null and client.ctx != null and client.ctx.state != null: client.ctx.state.reset_caches()
	elif nations.size() > 1: _clear_round_state()
	_set_world_visible(false)
	await get_tree().process_frame
	await get_tree().process_frame
	var up_id: String = UpstreamMaps.id_at(map_i)
	if UpstreamMaps.needs_fetch(up_id):
		_load_progress(0.1)
		var ok: bool = await UpstreamMaps.ensure(up_id, self)
		if not ok:
			notify("Could not download that map. Check your connection and try again.", "warn")
			_set_world_visible(true)
			load_ov.visible = false
			_loading = false
			if client != null: client.set_loading(false)
			return
	_async_gen = true
	await gen_map()
	_async_gen = false
	_set_world_visible(false)  # (gen_map may have made new chunk sprites)
	_load_progress(0.6)
	# Hold the screen for a minimum time (about the average web load) so it reads as a prep beat
	# instead of flashing by on fast machines; the bar fills smoothly through the wait.
	if DisplayServer.get_name() != "headless":
		var min_ms := int(MIN_LOAD_S * 1000.0)
		while Time.get_ticks_msec() - load_t0 < min_ms:
			var f := float(Time.get_ticks_msec() - load_t0) / float(min_ms)
			_load_progress(maxf(0.6, f * 0.98))
			await get_tree().process_frame
	_load_progress(1.0)
	await get_tree().process_frame
	_skip_gen = true
	_start_game()
	_skip_gen = false
	_set_world_visible(true)
	supply_on = false  # in-game supply-drop crates removed 2026-11-26 (owner request); the code stays dormant
	_supply_rng.seed = int(rng.seed) ^ 0x5eed  # (its own stream: the sim's rng is not touched)
	load_ov.visible = false
	_loading = false
	if client != null: client.set_loading(false)

func _start_game() -> void:
	supply_on = false; drops.clear(); _supply_next = 0
	_ema_init = false
	winner_team = 0  # (a remote viewer keeps g across matches; the end screen reads it)
	# the server starts its next match here, without _clear_round_state: the last match's capitals go now, not at
	# the next start of play (its crowns showed on the "choose your start" screen)
	sim_cap = null
	remote_capitals.clear()
	capital_knockouts.clear(); ruins.clear(); ruin_list.clear()
	ally_requests.clear(); ally_req_last.clear(); ally_replies.clear()
	if not _skip_gen: gen_map()
	_load_tile_pop()
	var gnz := FastNoiseLite.new(); gnz.seed = rng.randi(); gnz.frequency = 0.012; gnz.fractal_octaves = 2
	grow_n = gnz.get_image(W, H, false, false, true).get_data()
	nations.clear(); bonus_acc.clear(); bonus_rate.clear()
	_air_cargo_t.clear(); planes.clear(); beams.clear(); wshells.clear(); samshots.clear(); air_t = 0.0; rail_cd = 0.0; shake_amp = 0.0; shake_t = 0.0; if cam: cam.offset = Vector2.ZERO
	stats = {"peak": 0.0, "maxtroops": 0.0, "elims": 0, "conq": 0, "peak_tiles": 0}
	attacks.clear()
	boats.clear()
	structs.clear(); _sv += 1
	if sim_ars: sim_ars.reset()
	if sim_ws: sim_ws.reset()
	sel_ws = null
	struct_at.clear(); missiles.clear(); warships.clear(); traders.clear(); blasts.clear(); shells.clear(); notes.clear(); cap_fx.clear()
	trains.clear(); floats.clear(); embargoes.clear(); trade_war.clear(); embargo_all = false
	allies.clear(); traitor.clear(); ally_warned.clear(); ally_ext.clear(); ally_extensions.clear(); path_cache.clear(); rail_cache.clear(); _rail_nb_cache.clear(); _rail_mst.clear(); path_fail.clear()
	if diplo_panel: diplo_panel.visible = false
	if ally_card: ally_card.visible = false
	build_sel = -1
	set_speed(0)
	border.clear(); border.append({})
	nations.append({})  # 0 neutral placeholder
	var pc := Color(0.15, 0.55, 1.0)
	var phex := str(save.get("settings", {}).get("player_color", ""))
	if phex != "" and not attract_building: pc = Color.html(phex)  # owner request 2026-11-24: colour picked in the solo menu
	var hn: Array = net_hello.get("nations", [])
	if net_remote and not hn.is_empty():
		# remote viewer: the host's nations in this client's id order (we are nation 1); no local spawning
		for e in hn:
			var nid := _new_nation(str(e[0]), Color.html(str(e[1])), bool(e[2]))
			if bool(e[3]): nations[nid]["bot"] = true
			if bool(e[4]): nations[nid]["human"] = true
			if bool(e[5]): nations[nid]["prot"] = true
			nations[nid].alive = bool(e[6])
			if e.size() > 7: nations[nid]["cflag"] = str(e[7])
			if e.size() > 8: nations[nid]["cskin"] = str(e[8])
		shield_until.clear()
	else:
		_new_nation("You", pc, false)
		_rw_spawn_all()
		shield_until.clear()
		if bot_players > 0: add_bot_players(bot_players)
	peace = sim_rules.human_grace_ticks(diff_i) / 10.0  # RoWorld human grace (300/180/120 s)
	elapsed = 0.0
	sim_atk = SimAttacks.new(self, sim_rules)
	sim_ai = SimAI.new(self, sim_rules)
	_tick_stage = 0
	_rebuild_kind_cache()
	sim_ai.setup()
	start_tile = -1
	deploy_t = 5.0
	state = "pick"
	_fade_out(menu_panel, 0.2)
	play_dialog.visible = false
	over_panel_holder.visible = false
	if end_dlg: end_dlg.visible = false
	if note_box: notes.clear(); note_box.queue_redraw()
	if ally_card: ally_card.visible = false
	pick_panel.visible = true
	for n in hud_nodes:
		n.visible = false
	if hud: hud.show_match()

func _claim_disc(id: int, c: int, radius: float) -> void:
	var cx := c % W; var cy := c / W
	var ri := ceili(radius) + 1
	var r2 := radius * radius
	for dy in range(-ri, ri + 1):
		var y := cy + dy
		if y < 0 or y >= H: continue
		for dx in range(-ri, ri + 1):
			var x := cx + dx
			if x < 0 or x >= W: continue
			var fx := dx + 0.5; var fy := dy + 0.5
			if fx * fx + fy * fy <= r2 or (dx == 0 and dy == 0):
				var i := y * W + x
				if owner_map[i] == NEUTRAL: _set_owner(i, id)

func _spawn_note(t: int) -> void:
	_spawn_tiles.append(t)
	var cs := maxi(1, ceili(sim_rules.tribe_spawn_min_dist))
	var key := Vector2i((t % W) / cs, (t / W) / cs)
	if not _spawn_grid.has(key): _spawn_grid[key] = []
	_spawn_grid[key].append(t)

func _spawn_near(t: int) -> bool:
	var md := sim_rules.tribe_spawn_min_dist
	var cs := maxi(1, ceili(md))
	var x := t % W; var y := t / W
	for gy in range(y / cs - 1, y / cs + 2):
		for gx in range(x / cs - 1, x / cs + 2):
			for s in _spawn_grid.get(Vector2i(gx, gy), []):
				if absi(s % W - x) + absi(s / W - y) < md: return true
	return false

## CUSTOM (owner 2026-12-22): a person's start pick is refused within tribe_spawn_min_dist (Manhattan) of another nation's start (a tribe's does not count, owner 2026-12-23).
func _start_too_close(t: int, o: int) -> bool:
	var md := sim_rules.tribe_spawn_min_dist
	var x := t % W; var y := t / W
	for id in range(1, nations.size()):
		if id == o or not nations[id].alive or nations[id].get("tribe", false): continue  # (tribes never block a pick)
		var s: int = int(nations[id].get("spawn_tile", nations[id].get("start_tile", -1)))
		if s >= 0 and absi(s % W - x) + absi(s / W - y) < md: return true
	return false

func _owned_near(t: int) -> bool:
	var x := t % W
	if x > 0 and owner_map[t - 1] > 0: return true
	if x < W - 1 and owner_map[t + 1] > 0: return true
	if t >= W and owner_map[t - W] > 0: return true
	if t < W * (H - 1) and owner_map[t + W] > 0: return true
	return false

func _random_start() -> int:
	for tries in range(1, 1001):
		var c := rng.randi() % (W * H)
		if owner_map[c] != NEUTRAL or _owned_near(c): continue
		if tries <= 750 and _spawn_near(c): continue
		return c
	return -1

func _nation_spawn_land(cx: int, cy: int) -> int:
	var d := maxi(1, int(floor(sim_rules.nation_spawn_delta + 0.5)))
	for _k in 50:
		var x := rng.randi_range(cx - d, cx + d - 1)
		var y := rng.randi_range(cy - d, cy + d - 1)
		if x < 0 or y < 0 or x >= W or y >= H: continue
		var c := y * W + x
		if owner_map[c] != NEUTRAL: continue
		if _spawn_near(c): continue  # CUSTOM (owner 2026-12-22, social distancing): not within tribe_spawn_min_dist of another start
		if mtn[c] == 2 and rng.randi() % 2 == 0: continue
		return c
	return -1

func _rw_spawn_all() -> void:
	_spawn_tiles.clear(); _spawn_grid.clear()
	var R := sim_rules
	var list := []
	if nation_limit == 0:
		pass  # upstream Sim cfg.nations = false: no map nations (an online team game that isn't Humans Vs Nations)
	elif not real_nations.is_empty():
		for e in real_nations: list.append(e)
		# upstream Sim._create_nations nation_limit (Humans Vs Nations): as many nations as people, picked at random
		if nation_limit >= 0 and nation_limit < list.size():
			for i in range(list.size() - 1, 0, -1):
				var j := rng.randi_range(0, i)
				var tmp = list[i]
				list[i] = list[j]
				list[j] = tmp
			list.resize(nation_limit)
	else:
		# generated maps have no manifest: same nation count rule as before, random starts
		var base_prot := (5 + (map_i % 4) * 2) * 4
		var np := int(round(float(base_prot) * rng.randf_range(1.5, 2.0)))
		var pool := PROT_NAMES.duplicate(); pool.shuffle()
		for k in np:
			var nm: String = pool[k % pool.size()]
			list.append([nm if k < pool.size() else "New " + nm, "", -1, -1])
	nation_limit = -1
	for k in list.size():
		var e: Array = list[k]
		var hex: String = RealMaps.NATION_COLORS.get(str(e[1]), "")
		var col := Color.html(hex) if hex != "" else Color.from_hsv(fmod(float(k) * 0.61803398875, 1.0), rng.randf_range(0.62, 0.86), rng.randf_range(0.82, 0.96))
		var id := _new_nation(e[0], col, true)
		nations[id].prot = true
		nations[id].troops = R.start_troops(SimRules.KIND_NATION, diff_i)
		var t := -1
		var crowded := false
		if int(e[2]) >= 0:
			t = _nation_spawn_land(int(e[2]), int(e[3]))
			if t < 0: t = _find_spawn_tile(int(e[2]), int(e[3]))
			# CUSTOM (owner 2026-12-22, "social distancing"): a start too close to another one is not placed (the nation stays off the map, as a tribe with no room)
			if t >= 0 and _spawn_near(t): t = -1; crowded = true
		if t < 0 and not crowded: t = _random_start()
		if crowded: nations[id].alive = false
		if t >= 0:
			_claim_disc(id, t, R.spawn_radius); _spawn_note(t); nations[id].spawn_tile = t
			# (upstream Sim._create_nations: a nation keeps Rules.start_troops; the cap only bounds it)
			nations[id].troops = minf(R.start_troops(SimRules.KIND_NATION, diff_i), _spawn_cap(id, SimRules.KIND_NATION))
		nations[id]["authored_color"] = hex != ""
	_nudge_nation_colors()
	call("_mirv_land_list")  # prebuild the 2M-tile scan now (loading screen) instead of on the first MIRV split
	# Sim._create_tribes: tribe_count tribes named from Data/Tribes in a shuffled order (a second lap
	# gets " 2", " 3"...), START_TROOPS_TRIBE each, at random starts.
	var names: Array = UpstreamMaps.tribe_names()
	var nn := names.size()
	var order := PackedInt32Array()
	order.resize(nn)
	for i in nn: order[i] = i
	for i in range(nn - 1, 0, -1):
		var j := rng.randi() % (i + 1)
		var tmp := order[i]; order[i] = order[j]; order[j] = tmp
	for k in tribe_count():
		# (two draws the old random tribe greys took: kept so a seeded match plays out as before)
		rng.randf(); rng.randf()
		var tribe_name := ""
		if nn > 0:
			tribe_name = str(names[order[k % nn]])
			if k >= nn: tribe_name += " " + str(k / nn + 1)
		else:
			tribe_name = "Tribe " + str(k + 1)
		var id := _new_nation(tribe_name, TRIBE_COLOR, true)
		nations[id]["tribe"] = true  # CUSTOM (owner 2026-12-23): the start-spacing refusal counts nations only, never tribes
		nations[id].troops = R.start_troops(SimRules.KIND_TRIBE, diff_i)
		var t := _random_start()
		if t >= 0:
			_claim_disc(id, t, R.spawn_radius); _spawn_note(t); nations[id].spawn_tile = t
			nations[id].troops = minf(R.start_troops(SimRules.KIND_TRIBE, diff_i), _spawn_cap(id, SimRules.KIND_TRIBE))
		else:
			nations[id].alive = false

# Sim.TRIBE_COLOR: one flat warm grey shared by every tribe, so tribes read as neutral filler and only
# players and nations are colourful.
const TRIBE_COLOR := Color8(0xD1, 0xCD, 0xC7)

# Sim.default_tribes: Rules.DEFAULT_TRIBES (400) on a map at scale 1, scaled by the map's area
# (World 0.896 -> 321). Maps without an upstream scale (random maps) get 400.
func tribe_count() -> int:
	return _tribes_for(map_tab, map_i)

# The troop cap `id` has right after spawning (bounds the start troops, as the over-cap snap does).
func _spawn_cap(id: int, kind: int) -> float:
	return sim_rules.max_troops(kind, nations[id].land, 0, diff_i)

# Sim._create_nations colour pass (COLOR_NEAR_NATION = 70 legacy tiles): an authored flag colour stays unless a
# capital nearby is too similar (minimal nudge); a nation without one gets the human-palette colour most
# distinct from its neighbours. Several nations sharing one flag (the US states) end up distinguishable.
const COLOR_NEAR_NATION := 70.0
func _nudge_nation_colors() -> void:
	var r: float = COLOR_NEAR_NATION * sim_rules.legacy_lin
	var r2 := r * r
	for id in range(2, nations.size()):
		var t: int = int(nations[id].get("spawn_tile", -1))
		if t < 0 or not nations[id].alive: continue
		var p := Vector2(t % W, t / W)
		var refs := []
		for o in range(2, nations.size()):
			if o == id or not nations[o].alive: continue
			var to: int = int(nations[o].get("spawn_tile", -1))
			if to < 0: continue
			if p.distance_squared_to(Vector2(to % W, to / W)) <= r2: refs.append(SimColors.oklab(nations[o].color))
		if nations[id].get("authored_color", false):
			nations[id].color = SimColors.nudge(nations[id].color, refs)
		else:
			nations[id].color = SimColors.pick(SimColors.human_palette(), refs, rng)

func _place_start(t: int, o := PLAYER) -> void:
	if t < 0 or (owner_map[t] != NEUTRAL and owner_map[t] != o):
		if t >= 0: notify_to(o, "That land was just taken — pick another spot", "info")  # (upstream Sim: a pick that is gone)
		return
	_clear_nation(o)
	_claim_disc(o, t, sim_rules.spawn_radius)
	# (upstream Sim._apply_intent spawn: _start_troops_of = START_TROOPS_HUMAN; the cap bounds it)
	nations[o].troops = minf(start_troops_of(o), _spawn_cap(o, SimRules.KIND_HUMAN))
	if o == PLAYER: start_tile = t
	nations[o]["start_tile"] = t
	# Do NOT reset deploy_t when placing or switching starting location!


# ---------------- bot players and spawn shields (upstream Sim.luau / SimState.luau) ----------------
func is_bot(id: int) -> bool:
	return id > 0 and id < nations.size() and bool(nations[id].get("bot", false))

func is_novice_bot(id: int) -> bool:
	return is_bot(id) and int(nations[id].get("skill", -1)) == NOVICE_SKILL

# The AI difficulty `id` plays at (its own for bot players, else the match's).
func ai_difficulty(id: int) -> int:
	if id > 0 and id < nations.size():
		var s := int(nations[id].get("skill", -1))
		if s >= 0: return s
	return clampi(diff_i, 0, 2)

# The difficulty whose human-protection rules `id` follows (SMART_VS_PLAYERS for a smart bot player).
func human_difficulty(id: int) -> int:
	var d := ai_difficulty(id)
	if is_bot(id) and not is_novice_bot(id): return mini(d, SimRules.SMART_VS_PLAYERS)
	return d

# Troop rules `id` grows by: novice bot players use the Easy nation's cap and growth.
func troop_kind(id: int) -> int:
	return SimRules.KIND_NATION if is_novice_bot(id) else kind_of(id)

func troop_diff(id: int) -> int:
	return NOVICE_SKILL if is_novice_bot(id) else diff_i

func start_troops_of(id: int) -> float:
	if is_novice_bot(id): return sim_rules.start_troops(SimRules.KIND_NATION, NOVICE_SKILL)
	return sim_rules.start_troops(SimRules.KIND_HUMAN, diff_i)

# A solo match has no other people in it (bot players count as people).
func is_solo() -> bool:
	for id in range(2, nations.size()):
		if is_bot(id): return false
	return true

# `smart`: plays at SMART_SKILL with human troop numbers; otherwise a novice.
func add_bot_player(display_name: String, smart: bool) -> int:
	var col := Color.from_hsv(rng.randf(), rng.randf_range(0.55, 0.85), rng.randf_range(0.8, 0.95))
	var id := _new_nation(display_name, col, true)
	nations[id].bot = true
	nations[id]["cflag"] = CosmeticsRules.bot_flag()
	nations[id]["cskin"] = CosmeticsRules.bot_skin()
	nations[id].skill = SMART_SKILL if smart else NOVICE_SKILL
	nations[id].troops = start_troops_of(id)
	var t := _random_start()
	if t >= 0:
		_claim_disc(id, t, sim_rules.spawn_radius); _spawn_note(t); nations[id].spawn_tile = t
	else:
		nations[id].alive = false
	return id

# Adds `n` bot players: smart_bots of them (random picks, deterministic for the match RNG) smart.
func add_bot_players(n: int, names: Array = []) -> Array:
	var smart := {}
	var left := mini(smart_bots, n)
	for k in range(1, n + 1):
		if left > 0 and rng.randi() % (n - k + 1) < left:
			smart[k] = true; left -= 1
	if names.is_empty():
		var taken := {}
		for nn in nations: if nn is Dictionary and nn.has("name"): taken[nn.name] = true
		names = BotNames.many(n, func() -> float: return rng.randf(), taken)
	var out := []
	for k in range(1, n + 1):
		var nm: String = names[k - 1] if k - 1 < names.size() else "Player%d" % (1000 + k)
		out.append(add_bot_player(nm, smart.has(k)))
	return out

# No one may attack `id` yet (its spawn shield).
func shielded(id: int) -> bool:
	return id > 0 and sim_atk != null and int(shield_until.get(id, 0)) > sim_atk.tick

func shield_text(id: int, to := PLAYER) -> String:
	var s := maxi(1, ceili((int(shield_until.get(id, 0)) - sim_atk.tick) / 10.0))
	return "%s has a spawn shield for %d s" % [_nname_to(id, to), s]

# Start of play: every person gets a spawn shield, unless the match is solo.
func begin_shields() -> void:
	if not net_remote and sim_atk != null:  # (an online viewer is told about capitals by the host)
		sim_cap = CapitalsC.new(self)
		sim_cap.begin()
	shield_until.clear()
	if is_solo() or sim_atk == null: return
	for id in range(1, nations.size()):
		if nations[id].alive and kind_of(id) == SimRules.KIND_HUMAN:
			shield_until[id] = sim_atk.tick + SimRules.SPAWN_SHIELD_TICKS
	if shielded(PLAYER):
		notify("You have landed. Expand into free land! No one can attack you for %d s" % (SimRules.SPAWN_SHIELD_TICKS / 10), "good")
