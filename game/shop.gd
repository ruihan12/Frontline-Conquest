extends "res://game/end_screen.gd"
const AdminConsoleC = preload("res://net/admin_console.gd")
# Shop and arsenal (stars menu)

# The Arsenal window is client/ui/arsenal.gd (the port of UI/Arsenal.luau); `arsenal_dlg` is that
# window, so the game's own checks of it (Esc, modal) keep working.
func _open_shop() -> void:
	if client != null: client.open_arsenal()

func _close_shop() -> void:
	if client != null: client.arsenal.close()

func unlock_arsenal_item(id: String) -> bool:
	for it in ARSENAL:
		if it.id == id and not unlocked(id) and save.stars >= it.cost:
			save.stars -= it.cost
			if id == "art" or id == "air": save.stars += 5000  # upstream: Artillery and Air Strike pay +5,000 free Stars with the unlock
			save.unlocked.append(id)
			write_save()
			if progress_sync != null: progress_sync.wallet_op({"op": "buy", "id": id})  # the server checks the price
			notify("%s unlocked in Shop!" % it.name, "good")
			_refresh_arsenal()
			return true
	return false

## The server's answer to a wallet operation (net/progress_sync.gd): say when it paid less or refused.
func _on_wallet_result(r: Dictionary) -> void:
	match str(r.get("op", "")):
		"solo":
			var got := int(r.get("credited", 0))
			var asked := int(r.get("asked", 0))
			if got < asked:
				notify("Daily solo Star limit reached: +%s of %s Stars today (online matches still pay)" % [_fmt_int(got), _fmt_int(asked)], "info")
		"buy":
			if not bool(r.get("ok", false)):
				notify("The server didn't confirm that unlock: your Stars were restored", "bad")
		"crates":
			if not bool(r.get("ok", false)):
				notify("The server didn't confirm that crate payment", "bad")
	_refresh_arsenal()

func _build_arsenal() -> void:
	pass

func _refresh_arsenal() -> void:
	if client != null and client.arsenal != null: client.arsenal.refresh()

func _end_icon(cc: Control, kk: int, col: Color) -> void:
	var o := Vector2(15, 15)
	match kk:
		0:
			cc.draw_arc(o, 11, 0, TAU, 24, col, 2, true); cc.draw_line(o - Vector2(11, 0), o + Vector2(11, 0), col, 1.5)
			cc.draw_arc(o, 5, -PI / 2, PI / 2, 10, col, 1.5); cc.draw_arc(o, 5, PI / 2, PI * 1.5, 10, col, 1.5)
		1:
			cc.draw_arc(o + Vector2(0, 4), 11, PI, TAU, 16, col, 6); cc.draw_line(o + Vector2(-14, 5), o + Vector2(14, 5), col, 2.5)
		2:
			cc.draw_line(o + Vector2(-10, -10), o + Vector2(10, 10), col, 3); cc.draw_line(o + Vector2(10, -10), o + Vector2(-10, 10), col, 3)
			cc.draw_circle(o, 4, col)
		3:
			cc.draw_arc(o, 11, 0, TAU, 24, col, 2, true); cc.draw_line(o, o + Vector2(0, -7), col, 2); cc.draw_line(o, o + Vector2(5, 3), col, 2)

# ================= v9: Settings & Graphics Modal + Password-Protected Tab Console =================
func _draw_gear(c: Control, o: Vector2, r: float, col: Color) -> void:
	for m in 8:
		var a := float(m) * TAU / 8.0
		c.draw_line(o + Vector2.from_angle(a) * (r * 0.65), o + Vector2.from_angle(a) * (r * 1.08), col, 2.6)
	c.draw_circle(o, r * 0.78, col)
	c.draw_circle(o, r * 0.36, Color(0.07, 0.09, 0.16))

func _open_settings() -> void:
	# The settings are upstream's own page of the game menu (client/ui/pause_menu.gd); this port has no window of its own.
	if client != null:
		client.open_settings_page()

func _build_settings() -> void:
	pass


func _input(e: InputEvent) -> void:
	_try_unlock_web_audio(e)
	if e is InputEventKey and e.pressed and not e.echo:
		if e.keycode == KEY_ESCAPE:
			_esc_msec = Time.get_ticks_msec()
		if (e.keycode == KEY_F2 or (e.keycode == KEY_TAB and (Input.is_key_pressed(KEY_ESCAPE) or Time.get_ticks_msec() - _esc_msec < 1500))) and (state == "play" or state == "pick"):
			# the console opens with F2 (owner request 2026-11-28: an F key; F2 is one Edge and Chrome leave to the page)
			# or with Esc then Tab (owner request 2026-11-25); toggle_console checks the owner's signed token first
			toggle_console()
			get_viewport().set_input_as_handled()
		elif console_panel != null and console_panel.visible:
			if e.keycode == KEY_ESCAPE:
				toggle_console()
				get_viewport().set_input_as_handled()
			elif console_unlocked and console_in.has_focus() and e.keycode == KEY_UP and not console_hist.is_empty():
				console_hist_i = maxi(0, console_hist_i - 1)
				console_in.text = console_hist[console_hist_i]
				console_in.caret_column = console_in.text.length()
				get_viewport().set_input_as_handled()
			elif console_unlocked and console_in.has_focus() and e.keycode == KEY_DOWN and not console_hist.is_empty():
				console_hist_i = mini(console_hist.size(), console_hist_i + 1)
				console_in.text = console_hist[console_hist_i] if console_hist_i < console_hist.size() else ""
				console_in.caret_column = console_in.text.length()
				get_viewport().set_input_as_handled()
			elif console_unlocked and console_in.has_focus() and e.keycode == KEY_TAB:
				_console_complete()
				get_viewport().set_input_as_handled()
			elif console_unlocked and e.keycode in [KEY_PAGEUP, KEY_PAGEDOWN]:
				var scroll := console_log.get_v_scroll_bar()
				scroll.value += -scroll.page if e.keycode == KEY_PAGEUP else scroll.page
				get_viewport().set_input_as_handled()

## Tab: finish the word being typed (a command first, then a target).
func _console_complete() -> void:
	var text := console_in.text
	var cut := text.rfind(" ") + 1
	var word := text.substr(cut).to_lower()
	var pool: Array = (CONSOLE_SIM + ["stars", "unlock", "lock", "undo", "help", "clear", "vars"]) if cut == 0 else (CONSOLE_GROUPS + ["all", "accounts", "city", "sam", "silo", "port", "factory", "defense", "warship", "atom", "hydrogen", "mega"])
	var hits := pool.filter(func(c: String) -> bool: return c.begins_with(word))
	if word == "" or hits.is_empty():
		return
	if hits.size() == 1:
		console_in.text = text.substr(0, cut) + str(hits[0]) + " "
		console_in.caret_column = console_in.text.length()
	else:
		_clog("  ".join(hits))

## Console numbers: no NaN or infinity (they overflowed counters and labels), and a ceiling far above play.
func _cons_sane(v: float) -> float:
	if is_nan(v): return 0.0
	return clampf(v, -1.0e15, 1.0e15)

func _build_console() -> void:
	var theme := UITheme.theme()
	console_panel = Panel.new()
	console_panel.name = "TabConsole"
	console_panel.theme = theme
	console_panel.add_theme_stylebox_override("panel", UITheme.flat(UITheme.rgba(0.012, 0.016, 0.022, 0.97), 12, Color(0.18, 0.85, 0.55, 0.55), 1))
	ui.add_child(console_panel)
	console_panel.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	console_panel.offset_left = -580.0
	console_panel.offset_right = 580.0
	console_panel.offset_top = -300.0
	console_panel.offset_bottom = 300.0
	console_panel.hide()
	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	for side in ["left", "top", "right", "bottom"]:
		margin.add_theme_constant_override("margin_" + side, 16)
	console_panel.add_child(margin)
	var column := UITheme.vbox(10)
	margin.add_child(column)
	var header := UITheme.hbox(10)
	column.add_child(header)
	var title := UITheme.label("> OWNER CONSOLE", 17, 800, CONS_GREEN, 2)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	header.add_child(title)
	console_fps_lbl = UITheme.label("", 12, 600, UITheme.TEXT_2)
	console_fps_lbl.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	header.add_child(console_fps_lbl)
	var close := UITheme.button("Close", "GhostButton", "", 32)
	close.pressed.connect(toggle_console)
	header.add_child(close)
	column.add_child(UITheme.hdivider())

	var lock_center := CenterContainer.new()
	lock_center.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(lock_center)
	console_lock_box = lock_center
	var lock_card := GlassPanel.new(24, 20)
	lock_center.add_child(lock_card)
	var lock := UITheme.vbox(12)
	lock_card.add_child(lock)
	var heading := UITheme.label("CONSOLE LOCKED", 18, 800, UITheme.TEXT)
	heading.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lock.add_child(heading)
	console_lock_msg = UITheme.label("Enter the four-digit access password.", 14, 500, UITheme.TEXT_2)
	console_lock_msg.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lock.add_child(console_lock_msg)
	var unlock_row := UITheme.hbox(8)
	lock.add_child(unlock_row)
	console_pass_in = _console_field("Password", 14)
	console_pass_in.custom_minimum_size.x = 180.0
	console_pass_in.secret = true
	console_pass_in.max_length = 4
	console_pass_in.text_submitted.connect(unlock_console)
	unlock_row.add_child(console_pass_in)
	var unlock := UITheme.button("Unlock", "PrimaryButton", "", 40)
	unlock.pressed.connect(func() -> void: unlock_console(console_pass_in.text))
	unlock_row.add_child(unlock)

	var body := UITheme.vbox(8)
	body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(body)
	console_body = body
	console_body.hide()
	var tabs := UITheme.hbox(6)
	body.add_child(tabs)
	var term := UITheme.vbox(8)
	term.size_flags_vertical = Control.SIZE_EXPAND_FILL
	console_players = ConsolePlayersC.new()
	console_players.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var tab_buttons := []
	for e in [["Terminal", 0], ["Players", 1]]:
		var b := UITheme.button(e[0], "GlassButton", "", 30)
		b.toggle_mode = true
		tabs.add_child(b)
		tab_buttons.append(b)
	var show_tab := func(i: int) -> void:
		term.visible = i == 0
		console_players.visible = i == 1
		for k in tab_buttons.size():
			tab_buttons[k].set_pressed_no_signal(k == i)
		if i == 1: console_players.refresh()
		elif console_in != null and console_in.is_inside_tree(): console_in.grab_focus()
	for k in tab_buttons.size():
		var idx: int = k
		tab_buttons[k].pressed.connect(func() -> void: show_tab.call(idx))
	body.add_child(term)
	body.add_child(console_players)
	console_players.setup(self)
	var log_panel := PanelContainer.new()
	log_panel.add_theme_stylebox_override("panel", UITheme.flat(Color(0, 0, 0, 0.75), 6, Color(0.18, 0.85, 0.55, 0.25), 1, 12, 8))
	log_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	term.add_child(log_panel)
	console_log = RichTextLabel.new()
	console_log.bbcode_enabled = true
	console_log.scroll_following = true
	console_log.selection_enabled = true
	console_log.add_theme_color_override("default_color", Color(0.78, 0.93, 0.84))
	console_log.add_theme_font_override("normal_font", UITheme.font(500, 0, true))
	console_log.add_theme_font_override("bold_font", UITheme.font(800, 0, true))
	console_log.add_theme_font_size_override("normal_font_size", 14)
	console_log.add_theme_font_size_override("bold_font_size", 14)
	log_panel.add_child(console_log)
	var input_row := UITheme.hbox(8)
	term.add_child(input_row)
	var prompt := UITheme.label("$", 18, 800, CONS_GREEN)
	input_row.add_child(prompt)
	console_in = _console_field("command [target]   (Tab completes, Up repeats, help lists)", 15)
	console_in.text_submitted.connect(_submit_console)
	input_row.add_child(console_in)
	var run := UITheme.button("Run", "PrimaryButton", "", 38)
	run.pressed.connect(func() -> void: _submit_console(console_in.text))
	input_row.add_child(run)
	show_tab.call(0)
	_clog("[b]Owner console ready.[/b] Type [b]help[/b] for commands, or use the Players tab.")


func _console_field(placeholder: String, font_size: int) -> LineEdit:
	var field := LineEdit.new()
	field.placeholder_text = placeholder
	field.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	field.add_theme_font_override("font", UITheme.font(600))
	field.add_theme_font_size_override("font_size", font_size)
	field.add_theme_stylebox_override("normal", UITheme.flat(UITheme.GLASS, 8, UITheme.LINE, 1, 12, 8))
	field.add_theme_stylebox_override("focus", UITheme.flat(UITheme.CLEAR, 8, UITheme.AMBER, 1))
	return field


func _submit_console(text: String) -> void:
	if not text.strip_edges().is_empty():
		run_console_cmd(text)
		console_in.clear()
	console_in.grab_focus()


func unlock_console(code: String) -> bool:
	if code.strip_edges() == CONSOLE_PASS:
		console_unlocked = true
		console_pass_in.clear()
		console_lock_box.visible = false
		console_body.visible = true
		_clog("[color=#66e08c][b]Developer console unlocked.[/b][/color]")
		if console_panel and console_panel.visible:
			console_in.grab_focus()
		return true
	console_lock_msg.text = "Access denied — invalid password"
	console_lock_msg.add_theme_color_override("font_color", RED)
	console_pass_in.clear()
	return false

func _update_console_fps(dt: float) -> void:
	if dt > 0.0001 and dt < 1.0:
		_fps_ema_ms = lerpf(_fps_ema_ms, dt * 1000.0, 0.12)
		if dt * 1000.0 >= _fps_hitch_ms:
			_fps_hitch_ms = dt * 1000.0
		_fps_hitch_t += dt
		if _fps_hitch_t >= 1.0:
			_fps_hitch_ms = lerpf(_fps_hitch_ms, _fps_ema_ms, 0.35)
			_fps_hitch_t = 0.0
	if console_panel == null or not console_panel.visible or console_fps_lbl == null:
		return
	if state != "play" and state != "pick":
		toggle_console()
		return
	var fps_now := int(Engine.get_frames_per_second())
	if fps_now <= 0: fps_now = int(round(1000.0 / maxf(0.5, _fps_ema_ms)))
	var cap_now := Engine.max_fps
	var cap_s := "rAF" if (OS.has_feature("web") and cap_now <= 0) else str(cap_now if cap_now > 0 else "inf")
	var avg_ms := 1000.0 / maxf(1.0, float(fps_now))
	var res_i := clampi(int(save.get("settings", {}).get("res_i", 3)), 0, RES_LIST.size() - 1)
	var r_v: Vector2i = RES_LIST[res_i]
	console_fps_lbl.text = "FPS %d / %s   ·   %.1f ms   ·   hitch %.0f ms   ·   %dp" % [fps_now, cap_s, avg_ms, _fps_hitch_ms, r_v.y]
	if gov != null:
		console_fps_lbl.text += "   ·   %s" % gov.label()

var _esc_msec := -100000

func toggle_console() -> void:
	if console_panel == null: return
	# the dev console is for the owner only: a signed token from the account server (net/admin_console.gd), or the --console user arg locally
	var admin := not AdminConsoleC.saved(save.get("settings", {})).is_empty()
	var local_arg := "--console" in OS.get_cmdline_user_args()
	if not admin and not (local_arg and net_host == null and not net_remote): return
	if not console_panel.visible and state != "play" and state != "pick": return  # no console on the title / end screens
	console_panel.visible = not console_panel.visible
	if console_panel.visible:
		if admin: console_unlocked = true  # no password: the signed account token is the key
		_update_console_fps(0.0055)
		console_lock_box.visible = not console_unlocked
		console_body.visible = console_unlocked
		if console_unlocked:
			console_in.grab_focus()
		else:
			console_pass_in.grab_focus()
	else:
		console_in.release_focus()
		console_pass_in.release_focus()
		console_pass_in.clear()

func _clog(msg: String) -> void:
	if console_log:
		console_log.append_text(msg + "\n")

func _eval_expr(expr_str: String):
	var ex := Expression.new()
	if ex.parse(expr_str) != OK:
		return null
	return ex.execute([], self, false)

var _fps_ema_ms := 5.5
var _fps_hitch_ms := 0.0
var _fps_hitch_t := 0.0

## The tile a console command aims at: the mouse's (console_tile in tests).
func _cons_tile() -> int:
	return console_tile if console_tile >= 0 else _mouse_tile()

## CUSTOM (owner console): the commands that change the match. They run here for the player offline and on a player's
## own host, and on the server for the owner's nation online (net/mp_host.gd _admin_console, `online`), so this half
## never evaluates expressions or touches this PC's save. Run by console_sim; everything else is run_console_cmd's.
const CONSOLE_SIM := ["gold", "troops", "god", "inf_gold", "no_cd", "mirv", "peace", "claim", "spawn", "nuke", "nation", "kill"]
## Commands that take a target (a wildcard or #id): "gold +5000 @bots", "kill @tribes", "god *".
const CONSOLE_TARGETED := ["gold", "troops", "god", "inf_gold", "no_cd", "claim", "spawn", "nuke", "kill"]
const CONSOLE_GROUPS := ["*", "@others", "@humans", "@bots", "@ai", "@tribes", "@team"]
const CONSOLE_HEAVY_MAX := 100  # the most nations one claim / spawn / nuke command touches
const CONS_GREEN := Color(0.18, 0.85, 0.55)
const ConsolePlayersC := preload("res://client/ui/console_players.gd")
## Console bombs: build id by name (`nuke <kind> [tile]`). The MIRV splits in flight, so it isn't one of them (the MRV does too, but a console bomb detonates at once, so it lands as one MRV warhead blast).
const CONSOLE_NUKES := {"7": 7, "atom": 7, "a": 7, "8": 8, "hydrogen": 8, "h": 8, "hbomb": 8, "11": 11, "mega": 11,
	"12": 12, "mrv": 12}

## The middle of nation `o`'s land (the aim when there is no cursor), or -1.
func _cons_center(o: int) -> int:
	if o <= 0 or o >= nations.size() or nations[o].land <= 0:
		return -1
	return int(nations[o].sy / nations[o].land) * W + int(nations[o].sx / nations[o].land)

## The nations (alive, holding land) a selector means, seen from nation `o`.
func console_targets(o: int, sel: String) -> Array:
	var out := []
	if sel.begins_with("#"):
		var one := int(sel.substr(1)) if sel.substr(1).is_valid_int() else -1
		if one > 0 and one < nations.size() and nations[one].alive and int(nations[one].land) > 0:
			out.append(one)
		return out
	for id in range(1, nations.size()):
		var n: Dictionary = nations[id]
		if not n.alive or int(n.land) <= 0:
			continue
		var pick := false
		match sel:
			"*": pick = true
			"@others": pick = id != o
			"@humans": pick = kind_of(id) == SimRules.KIND_HUMAN and not is_bot(id)
			"@bots": pick = is_bot(id)
			"@ai": pick = kind_of(id) == SimRules.KIND_NATION
			"@tribes": pick = kind_of(id) == SimRules.KIND_TRIBE
			"@team": pick = id == o or same_team(o, id)
		if pick:
			out.append(id)
	return out

## One match command, with or without a target. Returns the line for the log, "" when it isn't a match command.
func console_run(o: int, words: PackedStringArray, tile: int, online := false) -> String:
	if words.is_empty() or o <= 0 or o >= nations.size():
		return ""
	var head := words[0].to_lower()
	var sel := ""
	var rest := PackedStringArray()
	for w in words:
		if sel == "" and head in CONSOLE_TARGETED and rest.size() > 0 and (w.to_lower() in CONSOLE_GROUPS or w.begins_with("#")):
			sel = w.to_lower()
		else:
			rest.append(w)
	if sel == "":
		return console_sim(o, words, tile, online)
	var ids := console_targets(o, sel)
	if ids.is_empty():
		return "No one matches %s." % sel
	var skipped := 0
	if head in ["claim", "spawn", "nuke"] and ids.size() > CONSOLE_HEAVY_MAX:
		skipped = ids.size() - CONSOLE_HEAVY_MAX
		ids = ids.slice(0, CONSOLE_HEAVY_MAX)
	var last := ""
	for id in ids:
		last = _console_kill(id) if head == "kill" else console_sim(id, rest, -1, false)
	if ids.size() == 1 and not sel in CONSOLE_GROUPS:
		return "%s: %s" % [nations[ids[0]].name, last]
	if last.begins_with("Usage:"):
		return last
	var more := (" (%d more left alone: the limit is %d)" % [skipped, CONSOLE_HEAVY_MAX]) if skipped > 0 else ""
	return "%s on %s: %d nations%s." % [" ".join(rest), sel, ids.size(), more]

## Eliminate nation `id`: its attacks and units go, its land turns neutral.
func _console_kill(id: int) -> String:
	var n: Dictionary = nations[id]
	var who := str(n.name)
	sim_atk.scale_owner(id, 0.0)
	n.troops = 0.0
	for bt in boats.duplicate():
		if bt.a == id: SimWarships.erase_ref(boats, bt)
	for ws in warships.duplicate():
		if ws.o == id: SimWarships.erase_ref(warships, ws)
	var bb: Rect2i = n.bb
	for y in range(bb.position.y, bb.end.y):
		for x in range(bb.position.x, bb.end.x):
			var i := y * W + x
			if owner_map[i] == id:
				_set_owner(i, NEUTRAL)
				_repaint(i)
	n["last_by"] = 0
	return "Eliminated %s." % who

## Runs one match command for nation `o` aiming at `tile` (-1: no cursor). Returns the line for the console log, or ""
## when `words` isn't one of CONSOLE_SIM.
func console_sim(o: int, words: PackedStringArray, tile: int, online := false) -> String:
	if words.is_empty() or o <= 0 or o >= nations.size():
		return ""
	var head := words[0].to_lower()
	if not head in CONSOLE_SIM:
		return ""
	if tile < 0 or tile >= W * H:
		tile = _cons_center(o)
	var n = nations[o]
	match head:
		"gold", "troops":
			var arg := words[2] if words.size() >= 3 and words[1] == "=" else (words[1] if words.size() >= 2 else "")
			if not arg.lstrip("+-").is_valid_float():
				return "Usage: %s <value> or %s +<value>" % [head, head]
			var v := _cons_sane(float(arg))
			n[head] = maxf(0.0, (float(n[head]) + v) if arg.begins_with("+") else v)
			return "%s %s -> %s" % [_cons_who(o, online), head, _fmt(float(n[head]))]
		"god", "inf_gold", "no_cd":
			var on := not con_on(o, head)
			if online or o != PLAYER:
				var c: Dictionary = n.get("con", {})
				c[head] = on
				if c.values().has(true): n["con"] = c
				else: n.erase("con")
			elif head == "god": god_mode = on
			elif head == "inf_gold": inf_gold = on
			else: no_cd = on
			if on and head != "no_cd":
				n.gold = maxf(float(n.gold), 999e6)
				if head == "god": n.troops = maxf(float(n.troops), troop_cap(o))
			return "%s = %s" % ["god_mode" if head == "god" else head, "on" if on else "off"]
		"mirv":
			mirv_enabled = not mirv_enabled
			return "MIRV %s (for everyone in this match)" % ("on" if mirv_enabled else "off")
		"peace":
			if words.size() < 2 or not words[1].is_valid_float():
				return "Usage: peace <seconds>"
			var secs := clampf(float(words[1]), 0.0, 86400.0)
			peace = elapsed + secs
			return "Peace timer -> %.0f s" % secs
		"claim":
			var rad := clampi(int(words[1]) if words.size() >= 2 and words[1].is_valid_int() else 15, 1, 120)
			if tile < 0:
				return "Nothing to aim at: point at the map."
			var before: int = n.land
			_claim_blob(o, tile, rad)
			return "Claimed radius %d at tile %d (%+d tiles)." % [rad, tile, int(n.land) - before]
		"spawn":
			return _console_spawn(o, words, tile)
		"nuke":
			return _console_nuke(o, words, tile)
		"nation":
			return _console_nation(words, online)
		"kill":
			return "Usage: kill <target>: %s or #id" % ", ".join(CONSOLE_GROUPS)
	return ""

func _cons_who(o: int, online: bool) -> String:
	return "Your" if o == PLAYER or online else "%s's" % _nname(o)

## `spawn <building|warship|boat|trade> [level|troops]`: a finished building on owned land near the aim (the land's
## owner gets it), a warship on the water near it, a trade ship from your port, or a transport with free troops to it.
func _console_spawn(o: int, parts: PackedStringArray, t: int) -> String:
	if parts.size() < 2:
		return "Usage: spawn <city|port|factory|defense|sam|silo|artillery|airfield|railgun|warship|boat|trade> [level]"
	var q := parts[1].to_lower()
	var lvl_i := 2
	if parts.size() >= 3 and not parts[2].is_valid_int():
		q += " " + parts[2].to_lower()  # a two-word name: "missile silo 3"
		lvl_i = 3
	var lv_arg := parts[lvl_i] if parts.size() > lvl_i and parts[lvl_i].is_valid_int() else ""
	var lvl := clampi(int(lv_arg) if lv_arg != "" else 1, 1, SimRules.LEVEL_CAP)  # CUSTOM: level cap 999 (per-level rolls past SimRules.LEVEL_ROLLS are one draw)
	var ship_kind := ""
	if q in ["warship", "wars", "ws", "6"]:
		ship_kind = "warship"
	elif q in ["boat", "transport", "ship"]:
		ship_kind = "boat"
	elif q in ["trade", "trader", "cargo", "trade ship"]:
		ship_kind = "trade"
	var k := int(q) if q.is_valid_int() else -1
	if k < 0 and ship_kind == "":
		k = SpawnSnap.kind_index(build_data, q)  # any word of the name: "silo" -> Missile Silo
	if k == 6:
		ship_kind = "warship"
	if ship_kind == "" and not k in LAND_STRUCTS:
		return "Unknown spawn kind %s. Try city, port, factory, defense, sam, silo, artillery, airfield, railgun, warship, boat, trade." % q
	if t < 0:
		return "Nothing to aim at: point at the map."
	if ship_kind == "warship":
		var wt := SpawnSnap.water_near(owner_map, W, H, t, 64)
		if wt < 0:
			return "No water near the cursor to spawn a warship."
		var pos := Vector2(wt % W + 0.5, wt / W + 0.5)
		var ws := {"o": o, "pos": pos, "home": wt, "hp": 1000.0, "vet": 0, "kills": 0, "tgt": pos, "cd": 0.0}
		if sim_ws: sim_ws.init_ship(ws)
		ws["patrol"] = pos
		warships.append(ws)
		return "Spawned a Warship on water at tile %d." % wt
	if ship_kind == "trade":
		return _console_trade(o, t)
	if ship_kind == "boat":
		var nb = nations[o]
		var extra := float(lv_arg) if lv_arg != "" else maxf(1000.0, troop_cap(o) * 0.1)
		extra = _cons_sane(extra)
		var share := clampf(extra / maxf(1.0, float(nb.troops) + extra), 0.0, 1.0)
		nb.troops = float(nb.troops) + extra
		var nb0 := boats.size()
		if not launch_boat(o, t, share) or boats.size() == nb0:
			nb.troops = maxf(0.0, float(nb.troops) - extra)
			return "No transport: aim at land across water that isn't yours or an ally's."
		return "Launched a transport with %s free troops to tile %d." % [_fmt(extra), t]
	var prefer := o
	if owner_map[t] > 0:
		prefer = owner_map[t]
	var occ := {}
	for tile in struct_at:
		occ[tile] = true
	var land := SpawnSnap.owned_land_near(owner_map, occ, W, H, t, prefer, 64)
	if land < 0:
		return "No owned land near the cursor to spawn a %s." % str(build_data[k][1])
	var bo: int = owner_map[land]
	_struct_add(k, land, bo)
	struct_at[land].level = lvl
	struct_at[land].bt = 0.0
	_sv += 1
	var lvtxt := _fmt_hud(float(lvl)) if lvl >= 1000 else str(lvl)
	return "Spawned %s Lv%s at tile %d for %s." % [build_data[k][1], lvtxt, land, nations[bo].name]

## A trade ship from nation o's port nearest the aim (or its coast) to the nearest port of someone it trades with.
func _console_trade(o: int, t: int) -> String:
	var a := {}
	var bd := INF
	var b := {}
	var bd2 := INF
	for st in structs:
		if st.k != 1 or float(st.get("bt", 0.0)) > 0.0:
			continue
		var d := Vector2(st.tile % W - t % W, st.tile / W - t / W).length_squared()
		if st.o == o and d < bd:
			a = st; bd = d
		elif st.o != o and st.o > 0 and nations[st.o].alive and not is_embargoed(o, st.o) and d < bd2:
			b = st; bd2 = d
	if a.is_empty():
		a = _pick_trade_endpoint(o)
	if a.is_empty() or b.is_empty():
		return "No trade route: it needs your port (or coast) and another nation's port."
	var n0 := traders.size()
	if not _spawn_trade_ship_pair(a, b, true) or traders.size() == n0:
		return "No water route between your port and %s's port." % nations[b.o].name
	return "Spawned a trade ship to %s's port." % nations[b.o].name

## `nuke <atom|hydrogen|mega|mrv> [tile]`: the bomb's blast at once at the aim (no silo, no flight, no SAMs).
func _console_nuke(o: int, parts: PackedStringArray, t: int) -> String:
	var q := parts[1].to_lower() if parts.size() >= 2 else ""
	if not CONSOLE_NUKES.has(q):
		return "Usage: nuke <atom|hydrogen|mega|mrv> [tile]"
	if parts.size() >= 3 and parts[2].is_valid_int():
		t = int(parts[2])
	if t < 0 or t >= W * H:
		return "Nothing to aim at: point at the map."
	var k: int = CONSOLE_NUKES[q]
	var nk: int = SimRules.NUKE_KIND_OF[k]
	var r := nuke_outer(k, nk)
	if nk == SimRules.N_MRV:  # the MRV is a bus: a console one lands as a single warhead's blast
		nk = SimRules.N_WARHEAD
		r = sim_rules.mrv_warhead()
	var victim: int = owner_map[t]
	detonate(o, Vector2(t % W + 0.5, t / W + 0.5), r, 1.0, nk)
	_viewer_event({"type": "nuke_hit", "actor": o, "target": victim, "kind": k, "nk": nk, "tile": t, "radius": r})
	if o == PLAYER:
		sfx("hydrogen_hit" if k in [8, 11] else "atom_hit")
	_sv += 1
	return "%s detonated at tile %d (radius %.0f)." % [build_data[k][1], t, r]

## `nation <id|name> <gold|troops|alive|prot> <value>` (+value adds gold or troops). Offline any other field takes an
## expression too.
func _console_nation(parts: PackedStringArray, online: bool) -> String:
	if parts.size() < 4:
		return "Usage: nation <id|name> <gold|troops|alive|prot> <value>"
	var q := parts[1].to_lower()
	var prop := parts[2].to_lower()
	var val_s := parts[3]
	var nid := int(q) if q.is_valid_int() else -1
	if nid < 0:
		for id in range(1, nations.size()):
			if str(nations[id].name).to_lower().find(q) >= 0:
				nid = id
				break
	if nid <= 0 or nid >= nations.size():
		return "No nation %s." % q
	var nn = nations[nid]
	if prop in ["gold", "troops"]:
		if not val_s.lstrip("+-").is_valid_float():
			return "Usage: nation <id|name> %s <value>" % prop
		var v := _cons_sane(float(val_s))
		nn[prop] = maxf(0.0, (float(nn[prop]) + v) if val_s.begins_with("+") else v)
	elif prop in ["alive", "prot"]:
		nn[prop] = val_s.to_lower() in ["true", "1", "yes", "on"]
	elif online:
		return "Online: nation <id|name> gold|troops|alive|prot <value>"
	else:
		nn[prop] = _eval_expr(val_s)
	var shown = nn[prop]
	return "Nation #%d (%s) %s -> %s" % [nid, nn.name, prop, _fmt(float(shown)) if prop in ["gold", "troops"] else str(shown)]

## Stars and Arsenal unlocks: this PC's save, and a signed-in owner's account wallet too (the server's copy would put
## the old numbers back otherwise; server/accounts wallet op "admin", owner accounts only).
func _cons_wallet() -> void:
	write_save()
	_refresh_arsenal()
	_update_hud()
	if progress_sync == null or not progress_sync.active():
		_clog("[color=#ffb347]Not signed in: this changed only this browser, not the server.[/color]")
		return
	if not progress_sync.wallet_changed.is_connected(_cons_wallet_saved):
		progress_sync.wallet_changed.connect(_cons_wallet_saved)
		progress_sync.admin_failed.connect(_cons_wallet_failed)
	if not progress_sync.wallet_op({"op": "admin", "stars": int(save.stars), "unlocked": save.unlocked.duplicate()}):
		_clog("[color=#ffb347]Not sent: too many changes are still waiting for the server.[/color]")

func _cons_wallet_saved(result: Dictionary) -> void:
	if str(result.get("op", "")) == "admin":
		_clog("[color=#7dff9b]Server saved: %s Stars.[/color]" % _fmt_int(int(result.get("stars", 0))))

func _cons_wallet_failed(status: int) -> void:
	var why: String = {0: "no answer, will retry", 401: "sign in again", 403: "this account is not an admin", 429: "too fast, will retry"}.get(status, "error %d" % status)
	_clog("[color=#ffb347]Server did not save it: %s.[/color]" % why)

## "stars +500 *", "unlock all @others", "lock all *": every saved account (only * and @others make sense there).
func _cons_accounts_command(head: String, parts: PackedStringArray) -> void:
	var sel := parts[parts.size() - 1].to_lower()
	if not sel in ["*", "@others"]:
		_clog("Saved accounts take * (everyone) or @others."); return
	var body := {"target": "all" if sel == "*" else "others"}
	var arg := parts[1].to_lower()
	if head == "stars":
		if not arg.lstrip("+-").is_valid_float():
			_clog("Usage: stars <value|+value|-value> *"); return
		body["stars"] = int(_cons_sane(float(arg)))
		body["add"] = arg.begins_with("+") or arg.begins_with("-")
	elif arg != "all":
		_clog("Usage: %s all *" % head); return
	else:
		body["unlock"] = "all" if head == "unlock" else "none"
	_cons_accounts(body)

var _cons_pending := {}  # an account edit waiting for "yes"

## First pass: ask the server how many accounts it would change, then wait for "yes" (an undo runs at once).
func _cons_accounts(body: Dictionary) -> void:
	_cons_pending = {}
	if progress_sync == null or not progress_sync.active():
		_cons_say("Not signed in: saved accounts live on the server."); return
	if body.has("undo"):
		if str(body.undo) == "":
			_cons_say("Nothing to undo."); return
		_cons_accounts_send(body); return
	var r: Dictionary = await progress_sync.admin_wallets(body.merged({"dry": true}))
	if not r.get("ok", false):
		_cons_say("The server refused: %s." % _cons_status(int(r.get("status", 0)))); return
	_cons_pending = body
	_cons_say("This changes the saved wallets of %d accounts. Type yes (or press Confirm) to do it." % int(r.data.get("accounts", 0)))

func _cons_accounts_confirm() -> void:
	if _cons_pending.is_empty():
		_cons_say("Nothing is waiting for a yes."); return
	var body := _cons_pending
	_cons_pending = {}
	_cons_accounts_send(body)

func _cons_accounts_send(body: Dictionary) -> void:
	var undoing := body.has("undo")
	var r: Dictionary = await progress_sync.admin_wallets(body)
	if not r.get("ok", false):
		_cons_say("The server did not do it: %s." % _cons_status(int(r.get("status", 0)))); return
	save["admin_last_bulk"] = "" if undoing else str(r.get("op_id", ""))
	write_save()
	_refresh_arsenal()
	_update_hud()
	_cons_say("%s %d accounts.%s" % ["Put back" if undoing else "Changed", int(r.data.get("accounts", 0)), "" if undoing else " 'undo accounts' reverses it (7 days)."])

func _cons_say(text: String) -> void:
	_clog(text)
	if console_players != null:
		console_players.say(text)

func _cons_status(status: int) -> String:
	return {0: "no answer", 401: "sign in again", 403: "this account is not an admin", 404: "the account server is older than this game", 429: "too fast"}.get(status, "error %d" % status)

func run_console_cmd(raw: String) -> void:
	var cmd := raw.strip_edges()
	if cmd == CONSOLE_PASS:
		unlock_console(cmd)
		return
	if cmd.begins_with("/"): cmd = cmd.substr(1).strip_edges()
	if cmd == "": return
	console_hist.append(cmd)
	console_hist_i = console_hist.size()
	_clog("[color=#2ed98c]$ %s[/color]" % cmd)
	var parts := cmd.split(" ", false)
	var head := parts[0].to_lower() if parts.size() > 0 else ""
	var online := net_remote and net_client != null
	# ---- this PC's own: the same offline and online
	if head in ["help", "?"]:
		_clog("[b]Commands (no leading slash needed):[/b]")
		_clog("  [b]gold <val|+val>[/b] · [b]troops <val|+val>[/b] · [b]god[/b] · [b]inf_gold[/b] · [b]no_cd[/b] · [b]mirv[/b] · [b]peace <sec>[/b]")
		_clog("  [b]claim <radius>[/b] · [b]spawn <building|warship|boat|trade> [level][/b] (buildings snap to owned land near the cursor, ships to water) · [b]nuke <atom|hydrogen|mega|mrv> [tile][/b]")
		_clog("  [b]nation <id_or_name> <gold|troops|alive|prot> <val>[/b] · [b]stars <val|+val>[/b] · [b]unlock all[/b] | [b]lock all[/b] | [b]unlock <id>[/b]")
		_clog("  [b]kill <target>[/b] · targets: [b]*[/b] everyone, [b]@others @humans @bots @ai @tribes @team[/b], [b]#id[/b] · e.g. [b]gold +5000 @bots[/b]")
		_clog("  Saved accounts: [b]stars <v|+v> *[/b] · [b]unlock all *[/b] · [b]lock all @others[/b] · then [b]yes[/b] · [b]undo accounts[/b]")
		_clog("  [b]vars[/b] · [b]leaderboard[/b] · [b]clear[/b]" + ("" if online else " · [b]speed <mult>[/b] · [b]win[/b] · [b]lose[/b]"))
		if online:
			_clog("  Online the server runs the match commands on your nation (aim with the cursor).")
		else:
			_clog("  [b]Any assignment or GDScript expression:[/b] e.g. [b]boat_speed = 6.0[/b], [b]NUKE_R[7] = 27[/b], [b]nations[1].gold = 9e8[/b]")
		return
	if head == "clear":
		console_log.clear(); return
	if head == "vars":
		var pg: float = nations[PLAYER].gold if nations.size() > PLAYER else 0.0
		var pt: float = nations[PLAYER].troops if nations.size() > PLAYER else 0.0
		_clog("[b]Live Editable Variables:[/b]")
		_clog("  gold = %s  |  troops = %s / %s  |  save.stars = %d" % [_fmt(pg), _fmt(pt), _fmt(troop_cap(PLAYER) if nations.size() > PLAYER else 0.0), save.stars])
		_clog("  sim_speed = %.2fx (raw %.2f)  |  peace = %.1fs  |  boat_speed = %.2f" % [sim_speed / SPEED_BASE, sim_speed, maxf(0.0, peace - elapsed), boat_speed])
		_clog("  NUKE_R = %s  |  mirv_enabled = %s" % [str(NUKE_R), str(mirv_enabled)])
		_clog("  god_mode = %s  |  inf_gold = %s  |  no_cd = %s  |  traders = %d  |  trains = %d" % [str(god_mode), str(inf_gold), str(no_cd), traders.size(), trains.size()])
		return
	if head == "leaderboard":
		if client != null and client.board != null:
			client.board.toggle()
		elif hud_nodes.size() > 2:
			hud_nodes[2].visible = not hud_nodes[2].visible
		_clog("Toggled the leaderboard."); return
	if head == "yes":
		_cons_accounts_confirm(); return
	if head == "undo" and parts.size() >= 2 and parts[1].to_lower() == "accounts":
		_cons_accounts({"undo": str(save.get("admin_last_bulk", ""))}); return
	if head in ["stars", "unlock", "lock"] and parts.size() >= 3 and (parts[parts.size() - 1] == "*" or parts[parts.size() - 1].begins_with("@")):
		_cons_accounts_command(head, parts); return
	if head == "stars" or head == "save.stars":
		var arg := parts[2] if parts.size() >= 3 and parts[1] == "=" else (parts[1] if parts.size() >= 2 else "")
		if not arg.lstrip("+-").is_valid_float():
			_clog("Usage: stars <value> or stars +<value>"); return
		var sv := int(_cons_sane(float(arg)))
		save.stars = maxi(0, (int(save.stars) + sv) if arg.begins_with("+") else sv)
		_cons_wallet()
		_clog("Stars -> [b]%s[/b]" % _fmt_int(save.stars)); return
	if head == "unlock" and parts.size() >= 2:
		var target_u := parts[1].to_lower()
		var ids := []
		for it in ARSENAL:
			ids.append(str(it.id))
		if target_u == "all":
			for id in ids:
				if not (id in save.unlocked): save.unlocked.append(id)
			_cons_wallet()
			_clog("Unlocked all %d Arsenal items." % ids.size())
		elif target_u in ids:
			if not (target_u in save.unlocked): save.unlocked.append(target_u)
			_cons_wallet()
			_clog("Unlocked [b]%s[/b]" % target_u)
		else:
			_clog("No Arsenal item %s. Items: %s" % [target_u, ", ".join(ids)])
		return
	if head == "lock" and parts.size() >= 2 and parts[1].to_lower() == "all":
		save.unlocked = []
		_cons_wallet()
		_clog("Locked all Arsenal items."); return
	# ---- online: the match commands go to the server, which checks the signed token and answers in this log
	if online:
		if not head in CONSOLE_SIM:
			_clog("[b]%s[/b] doesn't work in an online match. Type help." % head); return
		var tk := AdminConsoleC.saved(save.get("settings", {}))
		if tk.is_empty():
			_clog("Not allowed."); return
		net_client.send_intent({"type": "console", "cmd": cmd.substr(0, 120), "payload": str(tk.payload), "sig": str(tk.sig), "tile": _cons_tile()})
		return
	if net_host != null and head in ["speed", "win", "lose"]:
		_clog("[b]%s[/b] doesn't work in an online match." % head); return
	# ---- the match commands, here
	var out := console_run(PLAYER, parts, _cons_tile())
	if out != "":
		_clog(out)
		if head == "mirv": _refresh_arsenal()
		overlay.queue_redraw()
		_update_hud(); return
	if head == "win":
		_game_over(true); _clog("Triggered VICTORY."); return
	if head == "lose":
		_game_over(false); _clog("Triggered DEFEAT."); return
	if head == "speed":
		if parts.size() < 2 or not parts[1].is_valid_float():
			_clog("Usage: speed <multiplier>"); return
		var val := _cons_sane(float(parts[1]))
		sim_speed = maxf(0.05, val * SPEED_BASE)
		_clog("Simulation speed -> [b]%.2fx[/b]" % val); _update_hud(); return
	# Universal assignment handler: e.g. boat_speed = 6.0, NUKE_R[7] = 27, nations[1].gold = 9e8
	if "=" in cmd and not ("==" in cmd) and not ("!=" in cmd) and not ("<=" in cmd) and not (">=" in cmd):
		var eq := cmd.find("=")
		var lhs := cmd.substr(0, eq).strip_edges()
		var rhs := cmd.substr(eq + 1).strip_edges()
		var val = _eval_expr(rhs)
		if val == null and rhs.is_valid_float(): val = float(rhs)
		if "[" in lhs and lhs.ends_with("]"):
			var b0 := lhs.find("[")
			var cname := lhs.substr(0, b0).strip_edges()
			var kexpr := lhs.substr(b0 + 1, lhs.length() - b0 - 2).strip_edges()
			var target_c = get(cname) if cname != "nuke_r" else NUKE_R
			var key_v = _eval_expr(kexpr)
			if target_c != null and key_v != null:
				target_c[key_v] = val
				_clog("%s[%s] = [b]%s[/b]" % [cname, str(key_v), str(val)]); _update_hud(); return
		if "." in lhs:
			var dot := lhs.rfind(".")
			var obj_e := lhs.substr(0, dot).strip_edges()
			var field := lhs.substr(dot + 1).strip_edges()
			var obj = _eval_expr(obj_e)
			if obj != null:
				obj[field] = val
				_clog("%s.%s = [b]%s[/b]" % [obj_e, field, str(val)]); _update_hud(); return
		if not lhs.is_valid_identifier() or get(lhs) == null and not (lhs in _prop_names()):
			_clog("Unknown variable [b]%s[/b]." % lhs); return
		set(lhs, val)
		_clog("%s = [b]%s[/b]" % [lhs, str(get(lhs))]); _update_hud(); return
	# Fallback: evaluate any GDScript expression or method call on self
	var ex := Expression.new()
	if ex.parse(cmd) != OK:
		_clog("Unknown command [b]%s[/b]. Type help." % head); return
	var res = ex.execute([], self, false)
	if ex.has_execute_failed():
		_clog("Unknown command [b]%s[/b]. Type help." % head); return
	_clog("=> [b]%s[/b]" % str(res))
	_update_hud()

## This node's script variable names (the assignment handler only sets one that exists).
func _prop_names() -> Array:
	var out := []
	for pr in get_property_list():
		out.append(str(pr.name))
	return out
