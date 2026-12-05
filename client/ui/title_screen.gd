# Port of src/client/UI/TitleScreen.luau (scripts/ui/title_screen.gd, UITitleScreen): the solo parts.
# Backdrop shades over the map, the head (emblem, gradient wordmark, tag line), the bottom dock
# (greeting, PLAY SOLO, how to play), the PLAY SOLO panel (map, difficulty, START), the credits
# line and the Arsenal button, with the entrance animation and the wordmark's shine sweep.
# (GradientText, at the top of the Luau file, is client/ui/gradient_text.gd.)
#
# Public matches (2026-12-01, owner requests "add the upstream multiplayer GUI", then "replace the multiplayer
# panel with this" with a screenshot of RoWorld's live dock): the "PUBLIC MATCHES" rule and upstream's Quick Play
# cards, one per kind of public match the server offers (PUBLIC MATCH, WORLD, TEAM GAME; net/mp_node.gd
# offered_kinds), fed by the party hub's list (net/party_net_model.gd lobbies) and net/quick_play.gd; before a
# list arrives the first card shows the server's status (Connecting… / Offline, RETRY). The queue card is the
# waiting room (client/ui/waiting_room.gd): a join opens the match's map at once here.
# Port's own (owner request 2026-12-02, "make multiplayer have ranked and casual and team game modes based on the
# roworld gui"; upstream has no ranked play): a Casual / Ranked switch under the rule, shown when the server offers
# ranked rooms (S_LOBBIES ranked_kinds, net/mp_node.gd FRONTLINE_RANKED=pick). Casual shows upstream's cards
# (PUBLIC MATCH, WORLD, TEAM GAME); Ranked shows the same cards for rated rooms (RANKED MATCH, RANKED TEAM GAME):
# accounts only, Elo, 1x speed. Signed out, a RANKED card says "Log in to play ranked" and opens the Account window.
# Not ported: the shop, starter-pack and General buttons (no purchases), Roblox teleports.
# Port's own: the Account button, left of the help button (logins; upstream has Roblox accounts).
# Port's own: the name and the compass emblem, the tag line, the BOT PLAYERS row of the PLAY SOLO
# panel, and the wordmark's width (the name is longer than "ROWORLD").
class_name TitleScreen
extends Control

signal play_solo(difficulty: int)
signal pick_map
signal show_help
signal open_arsenal
signal open_crates
signal open_account
signal open_multiplayer
## (mode) Quick Play: a seat in the soonest public match of that kind ("ffa" | "team")
signal join_public(mode: String)
## Quick Play: leave the line
signal leave_line
## RETRY on the first card (the server was unreachable)
signal retry_server

const NAME := "FRONTLINE CONQUEST"
const TAG := "CONQUER THE WORLD"
## The wordmark is at most this share of the screen's width (upstream 0.35 for "ROWORLD").
const WORD_MAX_W := 0.62
const CREDITS := "A port of RoWorld  ·  © OpenFront and Contributors  ·  Music by Rodrigo Flores  ·  GNU AGPL v3, no warranty: See Help & Credits"
const CREDITS_SHORT := "© OpenFront and Contributors  ·  Music: Rodrigo Flores  ·  GNU AGPL v3"
const DIFFS := ["Relaxed", "Standard", "Brutal"]
const DIFF_BLURB := [
	"Gentle AI: slower growth and a long early peace.",
	"A fair fight: nations respect a short early peace.",
	"Aggressive AI that grows fast and hunts you early.",
]
## (port) how many bot players join the match; 0 keeps it solo
const BOT_OPTS := [0, 4, 9, 19, 29]
const BOT_BLURB := "Bot players look and play like people: 2 play smart, the rest are novices. Bot matches also give players a 30 s spawn shield. Capital tiles have a separate 60 s capture protection."
const INK := Color(0.01, 0.015, 0.05)
## A lobby card goes when its countdown here reaches this (the server closes joins at MPHost.JOIN_CLOSE_SECS = 6 s;
## the card's whole seconds round up).
const JOIN_CLOSE_S := 5
## World's own kind of public match (upstream TitleScreen.WORLD_MAP): its card always shows World.
const WORLD_MAP := "world"
const SHAPES := "res://assets/rw/ui_shapes/"

var ctx: UICtx
var g
var difficulty := 1
var _sweep_t := -1.0
var _accum := 0.0
var _hide_tween: Tween = null
var _show_tween: Tween = null
var _slide_tween: Tween = null
var _chips: Array[Button] = []
var _bot_chips: Array[Button] = []
var _vignette: TextureRect
var _bottom_shade: TextureRect
var _top_shade: TextureRect
var _fade: ColorRect
var _head: VBoxContainer
var _emblem: Control
var _glow: TextureRect
var _word: GradientText
var _word_target_spacing := 0
var _tag_row: HBoxContainer
var _tag_l: Control
var _tag_r: Control
var _tag: Label
var _commander_card = preload("res://client/ui/top_commander_card.gd").new()
var _dock: GlassPanel
var _dock_v: VBoxContainer
var _greet: Label
var _solo: Button
var _help: Button
var _account_btn: Button
var _map_btn: Button
var _diff_row: HBoxContainer
var _diff_caption: Label
var _diff_desc: Label
const PLAYER_COLORS: Array[String] = ["#268cff", "#e53935", "#43a047", "#fdd835", "#8e24aa", "#fb8c00", "#00acc1", "#ec407a", "#7cb342", "#6d4c41", "#26c6da", "#ff7043"]
var _color_btns: Array[Button] = []
var _solo_panel: GlassPanel
var _solo_v: VBoxContainer
var _solo_open := false
var _start: Button
var _credits: Label
var _arsenal_btn: ArsenalButton
var _crates_btn: CrateButton
var party: PartyPanel
## public matches: the "PUBLIC MATCHES" rule, the cards ({btn, title, dot, status, pill, pill_l, icon, thumb, mode,
## lobby}) and their row
var _dock_div: HBoxContainer
## port's own: the Casual / Ranked switch above the cards (ranked_view: the Ranked side; save.settings.mp_ranked)
var _mode_row: HBoxContainer
var _mode_chips: Array[Button] = []
var ranked_view := false
var _cards: Array = []
var _cards_box: BoxContainer
var _cards_compact := -1
## the hub (net/party_net_model.gd) and Quick Play (net/quick_play.gd), bound by the HUD; null offline
var hub = null
var quick = null
var _dot_t := 0.0
var _tight := false
var _building := false
var _shown := false


static func _image_node(path: String, color: Color) -> TextureRect:
	var r := TextureRect.new()
	r.texture = load(path)
	r.modulate = color
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	r.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	r.stretch_mode = TextureRect.STRETCH_SCALE
	return r


## A vertical alpha ramp of one colour; keys are [offset 0..1 top to bottom, alpha].
static func _vgrad_node(c: Color, keys: Array) -> TextureRect:
	var gr := Gradient.new()
	var offs := PackedFloat32Array()
	var cols := PackedColorArray()
	for k in keys:
		offs.append(float(k[0]))
		cols.append(Color(c.r, c.g, c.b, float(k[1])))
	gr.offsets = offs
	gr.colors = cols
	var tex := GradientTexture2D.new()
	tex.gradient = gr
	tex.width = 4
	tex.height = 128
	tex.fill_from = Vector2(0, 0)
	tex.fill_to = Vector2(0, 1)
	var r := TextureRect.new()
	r.texture = tex
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	r.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	r.stretch_mode = TextureRect.STRETCH_SCALE
	return r


## An amber rule fading away from the tag text.
static func _tag_line(flip: bool) -> Control:
	var gr := Gradient.new()
	var a := Color(UITheme.AMBER, 0.85)
	var z := Color(UITheme.AMBER, 0.0)
	gr.offsets = PackedFloat32Array([0.0, 1.0])
	gr.colors = PackedColorArray([a, z] if flip else [z, a])
	var tex := GradientTexture2D.new()
	tex.gradient = gr
	tex.width = 64
	tex.height = 2
	var r := TextureRect.new()
	r.texture = tex
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	r.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	r.stretch_mode = TextureRect.STRETCH_SCALE
	r.custom_minimum_size = Vector2(72, 2)
	r.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	return r


func _init(c: UICtx, main) -> void:
	ctx = c
	g = main
	name = "TitleScreen"
	theme = UITheme.theme()
	difficulty = clampi(int(g.diff_i), 0, 2)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_build_backdrop()
	_build_head()
	_build_dock()
	_build_solo_menu()
	_credits = UITheme.label(CREDITS, 11, 500, UITheme.c(UITheme.TEXT_3, 0.85), 1)
	_credits.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_credits.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_credits)
	_arsenal_btn = ArsenalButton.new(c)
	_arsenal_btn.pressed.connect(func() -> void: open_arsenal.emit())
	add_child(_arsenal_btn)
	_crates_btn = CrateButton.new(c)
	_crates_btn.pressed.connect(func() -> void: open_crates.emit())
	add_child(_crates_btn)
	party = PartyPanel.new(c)
	add_child(party)
	add_child(_commander_card)
	visibility_changed.connect(_on_visibility)
	apply_layout()


## The game shows the title by `visible` alone (and fades it out when a match starts).
func _on_visibility() -> void:
	if is_visible_in_tree() and not _shown:
		_shown = true
		on_show()
	elif not visible:
		_shown = false
		close_solo_menu(true)


func _build_backdrop() -> void:
	_vignette = _image_node(SHAPES + "title_vignette.png", INK)
	_vignette.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_vignette)
	# readable dock at the bottom, deeper sky behind the wordmark at the top
	_bottom_shade = _vgrad_node(INK, [[0, 0.0], [1, 0.8]])
	_bottom_shade.anchor_left = 0.0
	_bottom_shade.anchor_top = 0.5
	_bottom_shade.anchor_right = 1.0
	_bottom_shade.anchor_bottom = 1.0
	add_child(_bottom_shade)
	_top_shade = _vgrad_node(Color(0.005, 0.01, 0.035), [[0, 0.92], [0.55, 0.6], [1, 0.0]])
	_top_shade.anchor_left = 0.0
	_top_shade.anchor_top = 0.0
	_top_shade.anchor_right = 1.0
	_top_shade.anchor_bottom = 0.5
	add_child(_top_shade)
	_fade = ColorRect.new()
	_fade.color = UITheme.rgba(0.005, 0.008, 0.03, 0.72)
	_fade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_fade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_fade.modulate.a = 0.0
	add_child(_fade)


## (port) the compass badge this port has always worn, in place of RoWorld's app icon.
func _draw_emblem() -> void:
	var c := _emblem
	var s := c.size.x
	var k := s / 80.0
	c.draw_style_box(UITheme.flat(Color(0.10, 0.16, 0.32), 20.0 * k, Color(1, 1, 1, 0.25), 2), Rect2(Vector2.ZERO, c.size))
	var o := c.size * 0.5
	c.draw_arc(o, 26.0 * k, 0, TAU, 40, UITheme.AMBER, 3.0 * k, true)
	for i in 4:
		var d := Vector2.from_angle(i * PI / 2)
		var nn := Vector2(-d.y, d.x)
		c.draw_colored_polygon(PackedVector2Array([o + d * 30.0 * k, o + nn * 6.0 * k, o - nn * 6.0 * k]), Color.WHITE if i % 2 == 0 else Color(0.55, 0.75, 1.0))
	c.draw_circle(o, 5.0 * k, Color(0.95, 0.35, 0.3), true, -1.0, true)


func _build_head() -> void:
	_head = UITheme.vbox(0)
	_head.alignment = BoxContainer.ALIGNMENT_CENTER
	_head.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_head)
	_emblem = Control.new()
	_emblem.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_emblem.custom_minimum_size = Vector2(64, 64)
	_emblem.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	_emblem.draw.connect(_draw_emblem)
	_head.add_child(_emblem)
	# soft light behind the wordmark
	_glow = _image_node(SHAPES + "title_glow.png", Color.WHITE)
	add_child(_glow)
	move_child(_glow, 3)
	var word := GradientText.new(NAME, 120, 900)
	word.spacing = 14
	word.shadow = {"color": Color(0.0, 0.02, 0.08), "alpha": 0.55, "offset_y": 6, "outline": 14}
	word.set_colors(Color(1, 1, 1), Color(1.0, 0.8, 0.52))
	word.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	_word = word
	_head.add_child(word)
	_tag_row = UITheme.hbox(16)
	_tag_row.alignment = BoxContainer.ALIGNMENT_CENTER
	_tag_row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_tag_l = _tag_line(false)
	_tag_r = _tag_line(true)
	_tag = UITheme.label(TAG, 15, 600, Color(0.86, 0.89, 0.97), 6)
	_tag_row.add_child(_tag_l)
	_tag_row.add_child(_tag)
	_tag_row.add_child(_tag_r)
	_head.add_child(_tag_row)


func _build_dock() -> void:
	_dock = GlassPanel.new(20.0, 18.0, 18, true, 28)
	add_child(_dock)
	var v := UITheme.vbox(12)
	_dock_v = v
	_dock.add_child(v)
	_greet = UITheme.label("", 13, 500, UITheme.TEXT_2)
	_greet.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(_greet)
	var row := UITheme.hbox(10)
	v.add_child(row)
	_solo = UITheme.button("PLAY SOLO", "PrimaryButton", "play", 58.0)
	_solo.add_theme_constant_override("icon_max_width", 18)
	_solo.add_theme_font_size_override("font_size", 19)
	_solo.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_solo.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_solo.pressed.connect(open_solo_menu)
	row.add_child(_solo)
	# port's own: Account, left of help (owner 2026-12-02, "Left to help")
	_account_btn = UITheme.button("Account", "GlassButton", "", 42)
	_account_btn.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_account_btn.pressed.connect(func() -> void: open_account.emit())
	row.add_child(_account_btn)
	_help = UITheme.button("", "GlassButton", "help", 62.0)
	_help.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_help.tooltip_text = "How to play"
	_help.pressed.connect(func() -> void: show_help.emit())
	row.add_child(_help)
	# desktop: "PUBLIC MATCHES" between two rules, above the lobby cards
	var sec := UITheme.hbox(10)
	var l1 := UITheme.hdivider()
	l1.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	l1.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	sec.add_child(l1)
	var cap := UITheme.caption("Public matches", 11, UITheme.CYAN)
	cap.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	sec.add_child(cap)
	var l2 := UITheme.hdivider()
	l2.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	l2.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	sec.add_child(l2)
	_dock_div = sec
	v.add_child(sec)
	# port's own: Casual / Ranked (the same chips as the PLAY SOLO panel's difficulty row)
	ranked_view = bool(ctx.setting("mp_ranked", false))
	_mode_row = UITheme.hbox(8)
	_mode_row.visible = false
	for i in 2:
		var chip := UITheme.button("Ranked" if i == 1 else "Casual", "ChipButton", "", 32.0)
		chip.toggle_mode = true
		chip.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		chip.set_pressed_no_signal((i == 1) == ranked_view)
		chip.pressed.connect(func() -> void: set_ranked_view(i == 1))
		_mode_chips.append(chip)
		_mode_row.add_child(chip)
	v.add_child(_mode_row)
	# public-match cards (Quick Play): one per kind; before the list arrives the first card shows the server status
	for i in 3:
		_cards.append(_lobby_card(i))
	_cards_box = VBoxContainer.new()
	v.add_child(_cards_box)
	_reflow_cards(false)
	# (the port's own Multiplayer window, ranked / host / join an address, had a button here until 2026-12-01:
	# owner request "replace the multiplayer panel with this", upstream's dock; client/ui/lobby.gd stays unused.
	# Host on this PC and join by address are in the party panel since 2026-12-02: client/ui/party_panel.gd)

	# (these three live in the PLAY SOLO panel)
	var mb := UITheme.button("", "GlassButton", "globe", 42.0)
	mb.alignment = HORIZONTAL_ALIGNMENT_LEFT
	mb.add_theme_font_size_override("font_size", 14)
	mb.pressed.connect(func() -> void: pick_map.emit())
	_map_btn = mb
	set_map_name(UIMaps.name_of(g))
	var dr := UITheme.hbox(8)
	_diff_row = dr
	_diff_caption = UITheme.caption("Difficulty")
	_diff_caption.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_diff_caption.custom_minimum_size = Vector2(84, 0)
	dr.add_child(_diff_caption)
	for i in 3:
		var chip := UITheme.button(DIFFS[i], "ChipButton", "", 34.0)
		chip.toggle_mode = true
		chip.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		chip.set_pressed_no_signal(i == difficulty)
		chip.pressed.connect(func() -> void:
			difficulty = i
			g.diff_i = i
			for j in _chips.size():
				_chips[j].set_pressed_no_signal(j == i)
			ctx.set_setting("difficulty", i)
			_refresh_diff())
		_chips.append(chip)
		dr.add_child(chip)
	_diff_desc = UITheme.label("", 12, 500, UITheme.TEXT_2)
	_diff_desc.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_diff_desc.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_diff_desc.custom_minimum_size = Vector2(360, 0)
	_refresh_diff()


func set_map_name(n: String) -> void:
	_map_btn.text = "Map:  " + n


## One public-match card: map thumbnail, title, status line with a dot, and a JOIN pill (upstream _lobby_card).
func _lobby_card(index: int) -> Dictionary:
	var btn := UITheme.button("", "PublicButton" if index == 0 else "GlassButton", "", 62.0)
	btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var card := {"btn": btn, "lobby": null, "mode": ""}
	btn.pressed.connect(func() -> void: _on_card(card, index))
	var mm := MarginContainer.new()
	mm.mouse_filter = Control.MOUSE_FILTER_IGNORE
	mm.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mm.add_theme_constant_override("margin_left", 10)
	mm.add_theme_constant_override("margin_right", 12)
	btn.add_child(mm)
	var mh := UITheme.hbox(12)
	mm.add_child(mh)
	# map thumbnail (the users icon until a map is known)
	var th := TextureRect.new()
	th.custom_minimum_size = Vector2(58, 40)
	th.mouse_filter = Control.MOUSE_FILTER_IGNORE
	th.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	th.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	th.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	th.visible = false
	card.thumb = th
	mh.add_child(th)
	var uic := UITheme.icon_rect("users", 22.0, UITheme.CYAN)
	uic.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	card.icon = uic
	mh.add_child(uic)
	var mv := UITheme.vbox(1)
	mv.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	mv.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var title := UITheme.label("PUBLIC MATCH", 15, 800, UITheme.TEXT, 2)
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	title.clip_text = true
	card.title = title
	mv.add_child(title)
	var sr := UITheme.hbox(6)
	var dot := UITheme.swatch(UITheme.TEXT_3, 7.0, 4.0)
	dot.add_theme_stylebox_override("panel", UITheme.flat(UITheme.TEXT_3, 4))
	card.dot = dot
	sr.add_child(dot)
	var st := UITheme.label("Connecting…", 12, 500, UITheme.TEXT_2)
	st.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	st.clip_text = true
	st.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	st.custom_minimum_size = Vector2(60, 0)
	card.status = st
	sr.add_child(st)
	mv.add_child(sr)
	mh.add_child(mv)
	var pill := PanelContainer.new()
	pill.mouse_filter = Control.MOUSE_FILTER_IGNORE
	pill.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	pill.add_theme_stylebox_override("panel", UITheme.flat(UITheme.c(UITheme.CYAN, 0.16), 999, UITheme.c(UITheme.CYAN, 0.55), 1, 10.0, 3.0))
	var pl := UITheme.label("JOIN", 11, 800, UITheme.CYAN, 1)
	pl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	pill.add_child(pl)
	card.pill = pill
	card.pill_l = pl
	card.pill_c = UITheme.CYAN
	mh.add_child(pill)
	card.content = mh
	btn.visible = index == 0
	return card


## The Casual / Ranked switch (port's own): which cards the dock shows.
func set_ranked_view(on: bool) -> void:
	for j in _mode_chips.size():
		_mode_chips[j].set_pressed_no_signal((j == 1) == on)
	if on == ranked_view:
		return
	ranked_view = on
	ctx.set_setting("mp_ranked", on)
	refresh_mp()


## Signed in with an account (not a guest): ranked rooms take only accounts (net/api.gd signed_in).
func signed_in() -> bool:
	var st: Dictionary = g.save.get("settings", {}) if g != null and g.get("save") is Dictionary else {}
	return not str(st.get("session_token", "")).is_empty() and not bool(st.get("guest_session", false))


func _on_card(card: Dictionary, index: int) -> void:
	var mode := str(card.get("mode", ""))
	if mode != "":
		# Quick Play: the kind of match, not a lobby
		if QuickPlay.is_ranked(mode) and not signed_in():
			open_account.emit()  # (ranked takes accounts only: log in first)
			return
		if quick == null:
			return
		var pub: Dictionary = quick.st
		if str(pub.state) == "line" and str(pub.get("mode", "")) == mode:
			leave_line.emit()
		elif str(pub.state) == "idle":
			join_public.emit(mode)
	elif index == 0:
		retry_server.emit()


## Desktop: the cards stacked under the rule; phones: side by side (upstream's "grid2" dock).
func _reflow_cards(compact: bool) -> void:
	var want := 1 if compact else 0
	if want == _cards_compact:
		return
	_cards_compact = want
	var parent := _cards_box.get_parent()
	var at := _cards_box.get_index()
	for c: Dictionary in _cards:
		var b: Button = c.btn
		if b.get_parent() != null:
			b.get_parent().remove_child(b)
	parent.remove_child(_cards_box)
	_cards_box.queue_free()
	_cards_box = UITheme.hbox(8) if compact else UITheme.vbox(10)
	parent.add_child(_cards_box)
	parent.move_child(_cards_box, at)
	for c: Dictionary in _cards:
		_cards_box.add_child(c.btn)
		(c.btn as Button).size_flags_horizontal = Control.SIZE_EXPAND_FILL


func _pill_color(card: Dictionary, col: Color) -> void:
	if card.get("pill_c") == col:
		return
	card.pill_c = col
	(card.pill as PanelContainer).add_theme_stylebox_override("panel", UITheme.flat(UITheme.c(col, 0.14), 999, UITheme.c(col, 0.5), 1, 10.0, 3.0))
	(card.pill_l as Label).add_theme_color_override("font_color", col)


## The cards from the hub's list (upstream _refresh_mp / _refresh_lobby_cards).
func refresh_mp() -> void:
	if hub != null and hub.lobbies is Array:
		_refresh_lobby_cards()
		return
	# no lobby list (yet): the first card shows the server status
	_mode_row.visible = false
	for i in range(1, _cards.size()):
		(_cards[i].btn as Button).visible = false
	var c: Dictionary = _cards[0]
	(c.btn as Button).visible = true
	(c.thumb as Control).visible = false
	(c.icon as Control).visible = true
	c.lobby = null
	c.mode = ""
	var status := "offline" if hub == null else str(hub.hub_status())
	var dot := UITheme.TEXT_3
	var text := ""
	var join := "JOIN"
	var clickable := true
	# RETRY while connecting or offline; greyed out for a few seconds after a press (rate limit)
	var wait: float = hub.retry_wait() if hub != null and hub.has_method("retry_wait") else 0.0
	if status == "connecting":
		dot = UITheme.AMBER
		text = "Connecting…" if ctx.compact else "Connecting to server…"
		join = "RETRY"
		clickable = wait <= 0.0
	elif status != "connected":
		text = "Offline" if ctx.compact else "Offline  ·  play solo for now"
		join = "RETRY"
		clickable = hub != null and wait <= 0.0
	else:
		# (an older server that sends no list)
		dot = UITheme.GREEN
		text = "Server online"
		join = ""
		clickable = false
	(c.title as Label).text = "PUBLIC MATCH"
	(c.pill as Control).visible = join != ""
	(c.pill_l as Label).text = join
	_pill_color(c, UITheme.CYAN if status == "connected" else UITheme.TEXT_2)
	(c.status as Label).text = text
	UITheme.set_swatch_color(c.dot, dot)
	(c.btn as Button).disabled = not clickable
	(c.title as Label).add_theme_color_override("font_color", UITheme.TEXT if status == "connected" else UITheme.TEXT_2)


func _refresh_lobby_cards() -> void:
	var elapsed := float(Time.get_ticks_msec() - int(hub.lobbies_msec)) / 1000.0
	# the open lobbies with room (running matches aren't shown)
	var open: Array = []
	for lb in hub.lobbies:
		if not (lb is Dictionary) or bool(lb.get("live", false)):
			continue
		var left := _left(lb, elapsed)
		if (int(lb.get("max", 0)) <= 0 or int(lb.get("players", 0)) < int(lb.get("max", 0))) and bool(lb.get("joinable", true)) \
				and (bool(lb.get("waiting", false)) or ceili(left) > JOIN_CLOSE_S):
			open.append(lb)
	var soonest := {}
	var has_team := false
	for lb: Dictionary in open:
		var k: String = QuickPlay.mode_of(lb)
		if not soonest.has(k):
			soonest[k] = lb
		has_team = has_team or k == "team"
	var cards_of := soonest.duplicate()
	var w = soonest.get("world")
	var f = soonest.get("ffa")
	if w != null and (f == null or float(w.get("starts_in", 0)) < float(f.get("starts_in", 0))):
		cards_of["ffa"] = w
	var kinds: Array = hub.kinds if hub.kinds is Array else (["ffa", "team"] if has_team else ["ffa"])
	# port's own: the Ranked side shows the rated kinds the server offers (RANKED MATCH, RANKED TEAM GAME)
	var rkinds: Array = hub.get("ranked_kinds") if hub.get("ranked_kinds") is Array else []
	_mode_row.visible = not rkinds.is_empty()
	if ranked_view and not rkinds.is_empty():
		kinds = rkinds.map(func(k) -> String: return "ranked_team" if str(k) == "team" else ("ranked_world" if str(k) == "world" else "ranked"))
	_tight = ctx.compact and kinds.size() >= 3
	for i in _cards.size():
		var card: Dictionary = _cards[i]
		var kind: String = str(kinds[i]) if i < kinds.size() else ""
		card.mode = kind
		(card.btn as Button).visible = kind != ""
		if kind == "":
			card.lobby = null
			continue
		card.lobby = cards_of.get(kind)
		_refresh_kind_card(card, kind, cards_of.get(kind), elapsed)


## Seconds left on a listed lobby's countdown (a room still waiting for its second player doesn't count down).
static func _left(lb: Dictionary, elapsed: float) -> float:
	var s := float(lb.get("starts_in", 0.0))
	return s if bool(lb.get("waiting", false)) else maxf(0.0, s - elapsed)


## One Quick Play card: the kind's soonest lobby with room (`l`, null: none listed; JOIN still puts the player in
## line), or what the player's ask is doing.
func _refresh_kind_card(card: Dictionary, kind: String, l, elapsed: float) -> void:
	var pub: Dictionary = quick.st if quick != null else {"state": "idle"}
	var pstate := str(pub.get("state", "idle"))
	var mine := pstate != "idle" and str(pub.get("mode", "")) == kind
	var busy_other := pstate != "idle" and not mine
	var follower: bool = hub != null and hub.in_party() and not hub.is_leader()
	var going := mine and pstate == "going" and pub.get("info") is Dictionary
	var map = null
	var map_name = null
	if going:
		map = str(pub.info.get("map", ""))
		map_name = str(pub.info.get("map_name", ""))
	elif kind == "world" or kind == "ranked_world":
		map = WORLD_MAP  # (World's card always shows World)
		map_name = "World"
	elif mine and pstate == "line":
		map = null
	elif l != null:
		map = str(l.get("map", ""))
		map_name = str(l.get("map_name", l.get("map", "")))
	if (kind == "world" or kind == "ranked_world") and map_name == null:
		map_name = "World"
	# a free-for-all is any map: its card isn't titled with the next one; the status line names it
	var next_map = null
	if kind in ["ffa", "ranked"] and not going:
		next_map = map_name
		map = null
		map_name = null
	if _tight:
		(card.icon as Control).visible = false
		(card.thumb as Control).visible = false
		(card.title as Label).text = str(map_name if map_name != null else map).to_upper() if going else _kind_title(kind)
	elif map != null and map != "":
		(card.icon as Control).visible = false
		var tex := _thumb_of(str(map))
		(card.thumb as TextureRect).texture = tex
		(card.thumb as Control).visible = tex != null
		(card.icon as Control).visible = tex == null
		(card.title as Label).text = str(map_name if map_name != null else map).to_upper()
	else:
		(card.icon as Control).visible = true
		(card.thumb as Control).visible = false
		(card.title as Label).text = _kind_title(kind)
	if QuickPlay.is_ranked(kind) and not going:
		(card.title as Label).text = _kind_title(kind)  # (a ranked card always says RANKED; the thumbnail shows the map)
	var teams = null
	if l != null and QuickPlay.mode_of(l) in ["team", "ranked_team"] and l.get("teams") != null and str(l.get("teams")) != "":
		# a team game: its teams first ("4 Teams", "Duos", "Humans Vs Nations"; compact "H vs N", as upstream)
		teams = ("%d Teams" % int(l.teams)) if (l.teams is int or l.teams is float) \
			else ("H vs N" if str(l.teams) == "Humans Vs Nations" and ctx.compact else str(l.teams))
	var text := ""
	if mine and pstate == "line":
		var wt := UITheme.fmt_time(float(quick.since_s()))
		text = ("In line  ·  " + wt) if ctx.compact else ("Waiting for a free seat  ·  " + wt)
	elif mine:
		text = "Joining…" if pstate == "going" else "Finding a seat…"
	elif l != null:
		var waiting := bool(l.get("waiting", false))
		var left := maxi(0, ceili(_left(l, elapsed)))
		var np := int(l.get("players", 0))
		var mx := int(l.get("max", 0))
		var players := "%d / %d players" % [np, mx]
		# CUSTOM: (owner 2026-11-29) a room waits for a second player before its countdown starts
		var when := "waiting for players" if waiting else UITheme.fmt_time(left)
		if teams != null:
			text = ("%s · %d/%d · %s" % [teams, np, mx, when]) if ctx.compact else ("%s  ·  %s  ·  %s" % [teams, players, when])
		else:
			if ctx.compact:
				text = "%d/%d  ·  %s" % [np, mx, when]
			else:
				text = "%s  ·  %s" % [players, "waiting for players" if waiting else "starts in " + when]
			if next_map != null and str(next_map) != "":
				text = ("" if ctx.compact else "Next: ") + str(next_map) + "  ·  " + text
	else:
		text = "Next match soon" if ctx.compact else "Next match opening soon"
	if _tight and mine and pstate == "line":
		text = "In line  ·  " + UITheme.fmt_time(float(quick.since_s())) + "  ·  tap to cancel"
	var log_in := QuickPlay.is_ranked(kind) and not signed_in() and not mine
	if log_in:
		text = "Log in to play ranked" if not ctx.compact else "Log in to play"
	(card.status as Label).text = text
	UITheme.set_swatch_color(card.dot, UITheme.GREEN if (l != null or mine) else UITheme.AMBER)
	(card.pill as Control).visible = not _tight
	var pill := "JOIN"
	if follower:
		pill = "LEADER"
	elif mine and pstate == "line":
		pill = "CANCEL"
	elif mine:
		pill = "…"
	elif log_in:
		pill = "LOG IN"
	elif teams != null and not ctx.compact:
		pill = "JOIN TEAMS"
	(card.pill_l as Label).text = pill
	_pill_color(card, UITheme.AMBER if log_in else UITheme.CYAN)
	(card.title as Label).add_theme_color_override("font_color", UITheme.TEXT)
	var ready := log_in or (not follower and not busy_other and (pstate == "idle" or (mine and pstate == "line")))
	(card.btn as Button).disabled = not ready


## A kind's card title without a map (upstream: TEAM GAME, WORLD, PUBLIC MATCH; port's own: RANKED MATCH,
## RANKED TEAM GAME).
static func _kind_title(kind: String) -> String:
	match kind:
		"team": return "TEAM GAME"
		"world": return "WORLD"
		"ranked": return "RANKED MATCH"
		"ranked_world": return "RANKED WORLD"
		"ranked_team": return "RANKED TEAM GAME"
	return "PUBLIC MATCH"


## A map's card thumbnail (null when it can't be made here).
func _thumb_of(id: String) -> Texture2D:
	if g == null or not g.has_method("_map_preview"):
		return null
	var k: int = UIMaps.UpstreamMaps.ids().find(id)
	if k < 0:
		return null
	return UIMaps.thumb(g, 0, k)


func apply_layout() -> void:
	var vp := ctx.vp
	var compact := ctx.compact
	# The wordmark scales with the viewport, capped to WORD_MAX_W of its width. (Upstream also keeps
	# it clear of Roblox's top-left chat and party rows; nothing sits there in this port.)
	var word_px := clampf(minf(vp.x * 0.078, vp.y * 0.15), 44.0, 132.0)
	_size_word(word_px)
	var w_cap := vp.x * WORD_MAX_W
	if not compact:
		# stay clear of the Arsenal + Crates cluster in the top-right corner
		w_cap = minf(w_cap, 2.0 * (vp.x * 0.5 - _cluster_w() - 24.0))
	var w_now := _word.get_combined_minimum_size().x
	if w_now > w_cap:
		# (a narrow phone in portrait shrinks the wordmark below 44 to fit instead of running off both edges)
		word_px = maxf(22.0 if compact else 44.0, word_px * w_cap / w_now)
		_size_word(word_px)
	var col_x := vp.x * 0.5
	var dx := col_x - vp.x * 0.5
	var emblem_px := 0.0 if compact else clampf(word_px * 0.56, 44.0, 76.0)
	_emblem.visible = emblem_px > 0.0
	_emblem.custom_minimum_size = Vector2(emblem_px, emblem_px)
	_tag.add_theme_font_size_override("font_size", 11 if compact else 15)
	_tag_l.custom_minimum_size = Vector2(40 if compact else 72, 2)
	_tag_r.custom_minimum_size = _tag_l.custom_minimum_size
	var head_top := (56.0 if compact else maxf(vp.y * 0.07, 40.0)) + ctx.insets.y
	if compact and (vp.x - w_now) * 0.5 < ctx.reserved_top_left.end.x + 8.0:
		head_top = maxf(head_top, ctx.reserved_top_left.end.y + 2.0)
	if compact and vp.x < vp.y:
		# upright phone: the wordmark sits under the PARTY pill and the Arsenal / Crates corner, not behind them
		head_top = maxf(head_top, ctx.reserved_top_left.end.y + 52.0 + ctx.insets.y)
	var head := _head
	head.anchor_left = 0.5
	head.anchor_right = 0.5
	head.anchor_top = 0.0
	head.anchor_bottom = 0.0
	head.grow_horizontal = Control.GROW_DIRECTION_BOTH
	head.grow_vertical = Control.GROW_DIRECTION_END
	head.offset_left = dx
	head.offset_right = dx
	head.offset_top = head_top
	head.offset_bottom = head_top
	head.reset_size()
	var wsize := _word.get_combined_minimum_size()
	_word.y0 = wsize.y * 0.18
	_word.span = wsize.y * 0.66
	_word.redraw()
	var gw := wsize.x * 1.5
	var gh := wsize.y * 2.4
	var gy := head_top + emblem_px + wsize.y * 0.5 - gh * 0.5
	_glow.position = Vector2(col_x - gw * 0.5, gy)
	_glow.size = Vector2(gw, gh)

	_diff_caption.visible = not compact
	var dock_w := 560.0 if not compact else minf(760.0, vp.x - ctx.insets.x - ctx.insets.z - 16.0)
	_dock.custom_minimum_size = Vector2(dock_w, 0)
	if compact:
		_dock.set_padding(10.0, 8.0, 10.0, 8.0)
	else:
		_dock.set_padding(20.0, 18.0, 20.0, 18.0)
	_solo.custom_minimum_size = Vector2(150 if compact else 0, 52 if compact else 50)
	_solo.add_theme_font_size_override("font_size", 15 if compact else 17)
	_solo_panel.custom_minimum_size = Vector2(dock_w, 0)
	if compact:
		_solo_panel.set_padding(12.0, 10.0, 12.0, 10.0)
		_solo_v.add_theme_constant_override("separation", 8)
	else:
		_solo_panel.set_padding(20.0, 18.0, 20.0, 18.0)
		_solo_v.add_theme_constant_override("separation", 12)
	_start.custom_minimum_size = Vector2(0, 48 if compact else 58)
	_start.add_theme_font_size_override("font_size", 16 if compact else 19)
	_help.custom_minimum_size = Vector2(56, 56) if compact else Vector2(62, 62)
	_reflow_cards(compact)
	_dock_div.visible = not compact
	for c: Dictionary in _cards:
		(c.btn as Button).custom_minimum_size = Vector2(0, 52 if compact else 62)
	_account_btn.custom_minimum_size.y = 44 if compact else 50
	for ch in _chips:
		ch.custom_minimum_size = Vector2(64 if compact else 0, 44 if ctx.touch else 34)
		ch.add_theme_font_size_override("font_size", 12 if compact else 13)
	_diff_desc.add_theme_font_size_override("font_size", 11 if compact else 12)
	_diff_desc.custom_minimum_size = Vector2(0 if compact else 360, 0)
	_greet.visible = not compact
	var bottom := (40.0 if not compact else 20.0) + ctx.insets.w
	for cn: Control in [_dock, _solo_panel]:
		cn.anchor_left = 0.5
		cn.anchor_right = 0.5
		cn.anchor_top = 1.0
		cn.anchor_bottom = 1.0
		cn.grow_horizontal = Control.GROW_DIRECTION_BOTH
		cn.grow_vertical = Control.GROW_DIRECTION_BEGIN
		cn.offset_left = dx
		cn.offset_right = dx
		cn.offset_top = -bottom
		cn.offset_bottom = -bottom
		cn.reset_size()
	_credits.visible = true
	_credits.text = CREDITS_SHORT if compact else CREDITS
	_credits.add_theme_font_size_override("font_size", 10 if compact else 11)
	var cb := 2.0 if compact else 14.0
	_credits.anchor_left = 0.0
	_credits.anchor_top = 1.0
	_credits.anchor_right = 1.0
	_credits.anchor_bottom = 1.0
	_credits.offset_left = 0
	_credits.offset_right = 0
	_credits.offset_top = -(cb + ctx.insets.w + 14.0)
	_credits.offset_bottom = -(cb + ctx.insets.w)
	_place_arsenal_button(compact, head_top)
	if party != null:
		party.apply_layout()
	_place_top_commander()


func set_top_commander(row: Dictionary) -> void:
	_commander_card.set_commander(row)
	_place_top_commander()


func _place_top_commander() -> void:
	var safe := Rect2(Vector2(ctx.insets.x + 12.0, ctx.insets.y + 12.0),
		ctx.vp - Vector2(ctx.insets.x + ctx.insets.z + 24.0, ctx.insets.y + ctx.insets.w + 24.0))
	var blockers: Array[Rect2] = [Rect2(ctx.vp - Vector2(94, 20), Vector2(94, 20))]
	for widget in [_head, _dock, _solo_panel, _arsenal_btn, _crates_btn, party._panel, party._pill, party._list]:
		if widget.visible and (widget.get_parent() != party or party.visible):
			var rect: Rect2 = widget.get_global_rect()
			rect.position -= global_position
			blockers.append(rect)
	var dock: Control = _solo_panel if _solo_panel.visible else _dock
	_commander_card.place(safe, blockers, ctx.compact, dock.get_global_rect().position.y - global_position.y)


## Top right, level with the head. (Upstream's _place_crate_button: the crate takes this corner and
## the Arsenal sits left of it; with no crate the Arsenal takes the corner.)
## Width the Arsenal + Crates cluster takes from the right edge (desktop).
func _cluster_w() -> float:
	var a := _arsenal_btn
	a.set_scale_k(1.0)
	_crates_btn.set_scale_k(1.0)
	return ctx.insets.z + 28.0 + _crates_btn.size_px().x + 6.0 + a.size_px().x + a.overhang()


func _place_arsenal_button(compact: bool, head_top: float) -> void:
	var vp := ctx.vp
	var ins := ctx.insets
	var a := _arsenal_btn
	a.set_scale_k(ArsenalButton.PHONE_K if compact else 1.0)
	var asz := a.size_px()
	var right := vp.x - maxf(14.0, ins.z * 0.45) if compact else vp.x - ins.z - 28.0
	var top := maxf(6.0, ins.y * 0.5) if compact else head_top
	var gap := 10.0 if compact else 6.0
	var csz := Vector2.ZERO
	if _crates_btn != null:
		_crates_btn.set_scale_k(CrateButton.PHONE_K if compact else 1.0)
		csz = _crates_btn.size_px()
		_crates_btn.size = csz
		_crates_btn.position = Vector2(right - csz.x, top)
		right -= csz.x + gap
	a.position = Vector2(right - asz.x - a.overhang(), top)
	a.size = asz


func _refresh_greeting() -> void:
	var n := ctx.username()
	_greet.text = ("Welcome, Commander " + n) if (n != "Commander" and n != "") else "Welcome, Commander"


func _build_solo_menu() -> void:
	var T := UITheme
	var p := GlassPanel.new(20.0, 18.0, 18, true, 28)
	_solo_panel = p
	add_child(p)
	var v := T.vbox(12)
	_solo_v = v
	p.add_child(v)
	var head := T.hbox(10)
	var ic := T.icon_rect("play", 18.0, T.AMBER)
	ic.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	head.add_child(ic)
	var title := T.label("PLAY SOLO", 17, 800, T.TEXT, 2)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	head.add_child(title)
	var x := T.button("", "GhostButton", "close", 44.0)
	x.expand_icon = true
	x.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	x.add_theme_constant_override("icon_max_width", 16)
	x.custom_minimum_size = Vector2(44, 44)
	x.pressed.connect(func() -> void: close_solo_menu())
	head.add_child(x)
	v.add_child(head)
	_map_btn.size_flags_horizontal = Control.SIZE_FILL
	v.add_child(_map_btn)
	_diff_row.size_flags_horizontal = Control.SIZE_FILL
	v.add_child(_diff_row)
	v.add_child(_diff_desc)

	# (port) bot players, as in upstream's public matches: 0 keeps the match solo
	var br := T.hbox(8)
	var bcap := T.caption("Bot players")
	bcap.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	bcap.custom_minimum_size = Vector2(84, 0)
	br.add_child(bcap)
	for i in BOT_OPTS.size():
		var chip := T.button("Off" if BOT_OPTS[i] == 0 else str(BOT_OPTS[i]), "ChipButton", "", 34.0)
		chip.toggle_mode = true
		chip.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		chip.pressed.connect(func() -> void:
			g.bot_players = BOT_OPTS[i]
			_refresh_bots())
		_bot_chips.append(chip)
		br.add_child(chip)
	v.add_child(br)
	var bdesc := T.label(BOT_BLURB, 12, 500, T.TEXT_3)
	bdesc.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	bdesc.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	bdesc.custom_minimum_size = Vector2(360, 0)
	v.add_child(bdesc)
	_refresh_bots()

	# (port, owner request 2026-11-24) your colour for this match; stored as save.settings.player_color
	var cr := T.hbox(8)
	var ccap := T.caption("Your colour")
	ccap.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	ccap.custom_minimum_size = Vector2(84, 0)
	cr.add_child(ccap)
	var grid := GridContainer.new()
	grid.columns = 6
	grid.add_theme_constant_override("h_separation", 6)
	grid.add_theme_constant_override("v_separation", 6)
	grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	for hx: String in PLAYER_COLORS:
		var sw := Button.new()
		sw.custom_minimum_size = Vector2(34, 34)
		sw.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		sw.focus_mode = Control.FOCUS_NONE
		sw.set_meta("hex", hx)
		var col := Color.html(hx)
		for st: String in ["normal", "hover", "pressed", "focus"]:
			var sb := StyleBoxFlat.new()
			sb.bg_color = col.lightened(0.12) if st == "hover" else col
			sb.set_corner_radius_all(8)
			sw.add_theme_stylebox_override(st, sb)
		sw.pressed.connect(func() -> void:
			if not g.save.has("settings"): g.save["settings"] = {}
			g.save["settings"]["player_color"] = hx
			g.write_save()
			_refresh_color())
		_color_btns.append(sw)
		grid.add_child(sw)
	cr.add_child(grid)
	v.add_child(cr)
	_refresh_color()

	var start := T.button("START", "PrimaryButton", "play", 58.0)
	start.add_theme_constant_override("icon_max_width", 18)
	start.add_theme_font_size_override("font_size", 19)
	start.pressed.connect(func() -> void: play_solo.emit(difficulty))
	_start = start
	v.add_child(start)
	p.visible = false


func _refresh_color() -> void:
	var cur := str(g.save.get("settings", {}).get("player_color", PLAYER_COLORS[0])).to_lower()
	for b: Button in _color_btns:
		var on := str(b.get_meta("hex")).to_lower() == cur
		for st: String in ["normal", "hover", "pressed", "focus"]:
			var sb := b.get_theme_stylebox(st) as StyleBoxFlat
			sb.set_border_width_all(3 if on else 0)
			sb.border_color = Color.WHITE


func _refresh_bots() -> void:
	var at := maxi(0, BOT_OPTS.find(int(g.bot_players)))
	for j in _bot_chips.size():
		_bot_chips[j].set_pressed_no_signal(j == at)


func open_solo_menu() -> void:
	if _solo_open:
		return
	_solo_open = true
	_dock.visible = false
	_solo_panel.visible = true
	_solo_panel.reset_size()
	# (the wrapped lines only know their height once the panel has its width)
	get_tree().process_frame.connect(apply_layout, CONNECT_ONE_SHOT)
	UIFx.pop_in(_solo_panel, 0.0, 0.96, 0.25)
	ctx.sfx("open", -6.0)


func close_solo_menu(quiet: bool = false) -> void:
	if not _solo_open:
		return
	_solo_open = false
	_solo_panel.visible = false
	_dock.visible = true
	if not quiet:
		ctx.sfx("close", -6.0)


func solo_menu_open() -> bool:
	return _solo_open


func _refresh_diff() -> void:
	var txt: String = DIFF_BLURB[difficulty]
	var secs: float = float(g.sim_rules.human_grace_ticks(difficulty)) / 10.0 if g.sim_rules != null else float(g.DIFFS[difficulty][1])
	if secs > 0.0:
		txt += "\nNations leave you alone for " + UITheme.fmt_time(secs) + "."
	_diff_desc.text = txt


func _size_word(px: float) -> void:
	_word.set_px(px)
	_word.spacing = int(floor(px * 0.12))
	_word_target_spacing = _word.spacing
	_word.shadow.outline = int(floor(px * 0.1))
	_word._restyle()


## The entrance: the map shows through as the dark fades, then the wordmark settles in, then the
## tag line, the dock and the credits.
func on_show() -> void:
	_refresh_greeting()
	if _hide_tween != null:
		_hide_tween.kill()
		_hide_tween = null
	if _show_tween != null:
		_show_tween.kill()
	modulate.a = 1.0
	difficulty = clampi(int(g.diff_i), 0, 2)
	for j in _chips.size():
		_chips[j].set_pressed_no_signal(j == difficulty)
	_refresh_diff()
	_refresh_bots()
	set_map_name(UIMaps.name_of(g))
	apply_layout()
	var word := _word
	var target_sp := _word_target_spacing
	word.modulate.a = 0.0
	word.pivot_offset = word.size * 0.5
	word.scale = Vector2(1.18, 1.18)
	var t := create_tween().set_parallel(true)
	_show_tween = t
	_fade.modulate.a = 1.0
	t.tween_property(_fade, "modulate:a", 0.0, 1.8).set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_OUT)
	_emblem.modulate.a = 0.0
	t.tween_property(_emblem, "modulate:a", 1.0, 0.7).set_delay(0.5)
	t.tween_property(word, "modulate:a", 1.0, 0.8).set_delay(1.0).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	t.tween_property(word, "scale", Vector2.ONE, 1.2).set_delay(1.0).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)
	word.spacing = target_sp + 30
	t.tween_method(func(v: float) -> void: word.spacing = int(v), float(target_sp + 30), float(target_sp), 1.5).set_delay(1.0).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)
	_glow.modulate.a = 0.0
	t.tween_property(_glow, "modulate:a", 1.0, 1.6).set_delay(1.4)
	_tag_row.modulate.a = 0.0
	t.tween_property(_tag_row, "modulate:a", 1.0, 0.7).set_delay(2.1)
	if _slide_tween != null:
		_slide_tween.kill()
	_slide_tween = UIFx.slide_in(_dock, Vector2(0, 40), 1.7, 0.7)
	_credits.modulate.a = 0.0
	t.tween_property(_credits, "modulate:a", 1.0, 0.8).set_delay(2.6)
	_arsenal_btn.modulate.a = 0.0
	_crates_btn.modulate.a = 0.0
	t.tween_property(_arsenal_btn, "modulate:a", 1.0, 0.7).set_delay(2.1)
	t.tween_property(_crates_btn, "modulate:a", 1.0, 0.7).set_delay(2.1)
	_sweep_t = 0.0


## Skips the entrance (screenshot runs).
func finish_show() -> void:
	if _show_tween != null:
		_show_tween.kill()
		_show_tween = null
	if _slide_tween != null:
		_slide_tween.kill()
		_slide_tween = null
	for n: CanvasItem in [_emblem, _word, _glow, _tag_row, _credits, _dock, _arsenal_btn, _crates_btn]:
		n.modulate.a = 1.0
	_fade.modulate.a = 0.0
	_word.scale = Vector2.ONE
	_word.spacing = _word_target_spacing
	UIFx._set_shift(_dock, Vector2.ZERO)
	_sweep_t = -1.0
	_word.sweep = -10000.0
	_word.redraw()


func set_building(on: bool) -> void:
	if on == _building:
		return
	_building = on
	_solo.disabled = on
	_start.disabled = on
	_start.text = "DEPLOYING…" if on else "START"
	for ch in _chips:
		ch.disabled = on


func hide_animated() -> void:
	if not visible or (_hide_tween != null and _hide_tween.is_running()):
		return
	_hide_tween = create_tween()
	_hide_tween.tween_property(self, "modulate:a", 0.0, 0.3).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_hide_tween.tween_callback(func() -> void:
		visible = false
		modulate.a = 1.0
		close_solo_menu(true))


func _process(delta: float) -> void:
	if not visible:
		return
	if _sweep_t >= 0.0:
		_sweep_t += delta
		var w := _word.size.x
		var x := -240.0 + (w + 480.0) * clampf((_sweep_t - 3.6) / 1.2, 0.0, 1.0)
		_word.sweep = x
		_word.redraw()
		if _sweep_t > 4.9:
			_sweep_t = -1.0
			_word.sweep = -10000.0
			_word.redraw()
	_dot_t += delta
	(_cards[0].dot as Control).modulate.a = 0.55 + 0.45 * (0.5 + 0.5 * sin(_dot_t * 4.0))
	_accum += delta
	if _accum >= 0.25:
		_accum = 0.0
		refresh_mp()
		_refresh_greeting()
		_place_top_commander()
		set_building(bool(g._loading))
		set_map_name(UIMaps.name_of(g))
