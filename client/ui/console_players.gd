# The console's Players tab (owner 2026-12-03: "remake the console with a new look" + wildcards, "both tabs"):
# pick a group or one nation on the left, press an action on the right. Every button runs an ordinary console command
# (shown in the Terminal tab), so offline, online and the account server behave exactly as typed commands do.
extends HBoxContainer

const GROUPS := [["*", "Everyone"], ["@others", "Everyone but me"], ["@humans", "Humans"], ["@bots", "Bots"],
	["@ai", "AI nations"], ["@tribes", "Tribes"], ["@team", "My team"]]
const ROWS_MAX := 400

var g  # main.gd
var target := "@others"
var _list: ItemList
var _target_lbl: Label
var _status: Label
var _gold: LineEdit
var _troops: LineEdit
var _stars: LineEdit
var _ids := []
var _chips := {}


func setup(main) -> void:
	g = main
	add_theme_constant_override("separation", 12)
	var left := UITheme.vbox(8)
	left.custom_minimum_size.x = 340.0
	add_child(left)
	var flow := HFlowContainer.new()
	flow.add_theme_constant_override("h_separation", 4)
	flow.add_theme_constant_override("v_separation", 4)
	left.add_child(flow)
	for e in GROUPS:
		var sel: String = e[0]
		var chip := _button(e[1], func() -> void: _select(sel))
		chip.toggle_mode = true
		_chips[sel] = chip
		flow.add_child(chip)
	_list = ItemList.new()
	_list.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_list.add_theme_font_override("font", UITheme.font(500, 0, true))
	_list.add_theme_font_size_override("font_size", 13)
	_list.item_selected.connect(func(i: int) -> void: _select("#%d" % _ids[i]))
	left.add_child(_list)
	left.add_child(_button("Refresh list", refresh))

	var right := UITheme.vbox(8)
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(right)
	_target_lbl = UITheme.label("", 16, 800, UITheme.AMBER)
	right.add_child(_target_lbl)
	_gold = _amount_row(right, "Gold", "10000000", "gold")
	_troops = _amount_row(right, "Troops", "100000", "troops")
	var acts := _flow(right)
	for e in [["God mode", "god {t}"], ["Free money", "inf_gold {t}"], ["No cooldowns", "no_cd {t}"],
			["Claim land", "claim 20 {t}"], ["City", "spawn city {t}"], ["SAM", "spawn sam {t}"],
			["Atom bomb", "nuke atom {t}"], ["Hydrogen bomb", "nuke hydrogen {t}"], ["Eliminate", "kill {t}"]]:
		var tpl: String = e[1]
		acts.add_child(_button(e[0], func() -> void: _run(tpl.replace("{t}", target)), e[0] == "Eliminate"))
	right.add_child(UITheme.hdivider())
	right.add_child(UITheme.label("MATCH", 12, 800, UITheme.TEXT_2, 2))
	var match_row := _flow(right)
	for e in [["Peace = 0", "peace 0"], ["Toggle MIRV", "mirv"], ["Leaderboard", "vars"]]:
		var cmd: String = e[1]
		match_row.add_child(_button(e[0], func() -> void: _run(cmd)))
	right.add_child(UITheme.hdivider())
	right.add_child(UITheme.label("SAVED ACCOUNTS (STARS AND ARSENAL, KEPT AFTER THE MATCH)", 12, 800, UITheme.TEXT_2, 2))
	var s := UITheme.hbox(6)
	right.add_child(s)
	_stars = _field("Stars", "1000")
	s.add_child(_stars)
	s.add_child(_button("Give everyone", func() -> void: _run("stars +%s *" % _stars.text.strip_edges())))
	s.add_child(_button("Give others", func() -> void: _run("stars +%s @others" % _stars.text.strip_edges())))
	s.add_child(_button("Set everyone", func() -> void: _run("stars %s *" % _stars.text.strip_edges()), true))
	var a := _flow(right)
	a.add_child(_button("Unlock all for everyone", func() -> void: _run("unlock all *")))
	a.add_child(_button("Lock all for others", func() -> void: _run("lock all @others"), true))
	a.add_child(_button("Undo last account edit", func() -> void: _run("undo accounts")))
	a.add_child(_button("Confirm", func() -> void: _run("yes"), true))
	_status = UITheme.label("", 13, 600, UITheme.TEXT_2)
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	right.add_child(_status)
	_select(target)


## The nations that are still in the match, biggest first.
func refresh() -> void:
	_ids.clear()
	_list.clear()
	if g.nations.size() < 2:
		return
	var rows := []
	for id in range(1, g.nations.size()):
		var n: Dictionary = g.nations[id]
		if n.alive and int(n.land) > 0:
			rows.append(id)
	rows.sort_custom(func(x: int, y: int) -> bool: return int(g.nations[x].land) > int(g.nations[y].land))
	for id in rows.slice(0, ROWS_MAX):
		var n: Dictionary = g.nations[id]
		_ids.append(id)
		_list.add_item("#%d  %s   %s gold" % [id, str(n.name), g._fmt(float(n.gold))])


## A line for under the buttons (the console's last answer).
func say(text: String) -> void:
	if _status != null:
		_status.text = text


func _select(sel: String) -> void:
	target = sel
	for k in _chips:
		_chips[k].set_pressed_no_signal(k == sel)
	if not sel.begins_with("#"):
		_list.deselect_all()
	var label := sel
	for e in GROUPS:
		if e[0] == sel:
			label = e[1]
	if sel.begins_with("#"):
		var id := int(sel.substr(1))
		label = str(g.nations[id].name) if id > 0 and id < g.nations.size() else sel
	_target_lbl.text = "Target: %s" % label


func _run(cmd: String) -> void:
	g.run_console_cmd(cmd)


func _button(text: String, pressed: Callable, danger := false) -> Button:
	var b := UITheme.button(text, "GlassButton", "", 30)
	b.add_theme_font_size_override("font_size", 12)
	if danger:
		b.add_theme_color_override("font_color", Color(1.0, 0.55, 0.5))
	b.pressed.connect(pressed)
	return b


func _field(placeholder: String, value: String) -> LineEdit:
	var f := LineEdit.new()
	f.placeholder_text = placeholder
	f.text = value
	f.custom_minimum_size.x = 120.0
	f.add_theme_font_override("font", UITheme.font(600, 0, true))
	f.add_theme_font_size_override("font_size", 13)
	return f


func _flow(parent: Control) -> HFlowContainer:
	var f := HFlowContainer.new()
	f.add_theme_constant_override("h_separation", 6)
	f.add_theme_constant_override("v_separation", 6)
	parent.add_child(f)
	return f


func _amount_row(parent: Control, title: String, value: String, cmd: String) -> LineEdit:
	var row := UITheme.hbox(6)
	parent.add_child(row)
	var l := UITheme.label(title, 13, 700, UITheme.TEXT)
	l.custom_minimum_size.x = 60.0
	row.add_child(l)
	var f := _field(title, value)
	row.add_child(f)
	row.add_child(_button("Add", func() -> void: _run("%s +%s %s" % [cmd, f.text.strip_edges(), target])))
	row.add_child(_button("Set", func() -> void: _run("%s %s %s" % [cmd, f.text.strip_edges(), target])))
	return f
