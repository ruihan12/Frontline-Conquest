extends PanelContainer

const DESKTOP_SIZE := Vector2(365, 118)
const COMPACT_SIZE := Vector2(230, 84)
const GAP := 10.0

var _heading: Label
var _username: Label
var _stats: Label


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	var box := UITheme.flat(Color("#131b30ee"), 24, UITheme.c(UITheme.GOLD, 0.65), 1, 12, 6)
	box.shadow_color = Color(0.01, 0.03, 0.09, 0.55)
	box.shadow_size = 7
	box.shadow_offset = Vector2(0, 3)
	add_theme_stylebox_override("panel", box)
	var rows := UITheme.vbox(1)
	rows.alignment = BoxContainer.ALIGNMENT_CENTER
	rows.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(rows)
	_heading = UITheme.label("TOP COMMANDER HERE", UITheme.raster_px(17), 900, UITheme.GOLD, 2)
	_username = UITheme.label("", UITheme.raster_px(34), 900, UITheme.TEXT)
	_username.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_stats = UITheme.label("", UITheme.raster_px(20), 700, UITheme.TEXT_2)
	for line in [_heading, _username, _stats]:
		line.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		rows.add_child(line)
	hide()


func set_commander(row: Dictionary) -> void:
	_username.text = str(row.get("username", ""))
	var wins := int(row.get("wins", 0))
	var matches := int(row.get("matches", 0))
	_stats.text = "%d %s  •  %d %s" % [wins, "win" if wins == 1 else "wins", matches, "match" if matches == 1 else "matches"]
	if _username.text.is_empty():
		hide()


func place(area: Rect2, blockers: Array[Rect2], compact: bool, dock_top: float) -> void:
	if _username.text.is_empty():
		return
	var dimensions := COMPACT_SIZE if compact else DESKTOP_SIZE
	_heading.add_theme_font_size_override("font_size", UITheme.raster_px(12 if compact else 17))
	_username.add_theme_font_size_override("font_size", UITheme.raster_px(23 if compact else 34))
	_stats.add_theme_font_size_override("font_size", UITheme.raster_px(14 if compact else 20))
	dimensions = dimensions.max(get_combined_minimum_size())
	var preferred := Vector2(area.get_center().x - dimensions.x / 2.0, dock_top - dimensions.y - (20.0 if compact else 44.0))
	var xs := [preferred.x, area.position.x, area.end.x - dimensions.x]
	var ys := [preferred.y, area.position.y, area.end.y - dimensions.y]
	for block in blockers:
		xs.append_array([block.position.x - dimensions.x - GAP, block.end.x + GAP])
		ys.append_array([block.position.y - dimensions.y - GAP, block.end.y + GAP])
	var best_distance := INF
	for y: float in ys:
		for x: float in xs:
			var candidate := Rect2(Vector2(x, y), dimensions)
			if not area.encloses(candidate):
				continue
			if blockers.any(func(block: Rect2) -> bool: return block.grow(GAP - 0.5).intersects(candidate)):
				continue
			var distance := preferred.distance_squared_to(candidate.position)
			if distance < best_distance:
				best_distance = distance
				position = candidate.position
	size = dimensions
	visible = best_distance < INF


## In the waiting room's panel (owner 2026-12-09: the card belongs in the match waiting room, not the title screen):
## it sits in the panel's column at the compact size instead of floating over the map.
func show_inline(row: Dictionary) -> void:
	set_commander(row)
	_heading.add_theme_font_size_override("font_size", UITheme.raster_px(12))
	_username.add_theme_font_size_override("font_size", UITheme.raster_px(23))
	_stats.add_theme_font_size_override("font_size", UITheme.raster_px(14))
	custom_minimum_size = COMPACT_SIZE
	size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	visible = not _username.text.is_empty()
