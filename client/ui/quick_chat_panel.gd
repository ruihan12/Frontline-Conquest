# Quick chat panel (owner request 2026-12-07): the T key (or its button) opens a grid of preset phrases
# (net/quick_chat.gd); picking one sends it to allies / everybody and closes the panel. A phrase that pings carries the
# cursor tile. Online matches only.
class_name QuickChatPanel
extends PanelContainer

signal chosen(id: int)

const COLUMNS := 4

var _grid: GridContainer


func _init() -> void:
	name = "QuickChat"
	visible = false
	theme = UITheme.theme()
	mouse_filter = Control.MOUSE_FILTER_STOP
	var box := VBoxContainer.new()
	add_child(box)
	var title := Label.new()
	title.text = "QUICK CHAT"
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(title)
	_grid = GridContainer.new()
	_grid.columns = COLUMNS
	box.add_child(_grid)
	for i in QuickChat.PHRASES.size():
		var b := UITheme.button(QuickChat.text_of(i) + (" ◎" if QuickChat.is_ping(i) else ""), "GlassButton", "", 38.0)
		b.custom_minimum_size.x = 118.0
		b.pressed.connect(_pick.bind(i))
		_grid.add_child(b)


func _pick(id: int) -> void:
	close()
	chosen.emit(id)


func is_open() -> bool:
	return visible


func open() -> void:
	visible = true
	set_anchors_and_offsets_preset(Control.PRESET_CENTER)


func close() -> void:
	visible = false


func toggle() -> void:
	if visible:
		close()
	else:
		open()
