# Opening a cosmetic crate (port of src/client/UI/CrateOpening.luau): a Clash Royale-style show around the 3D chest.
#   land    the screen dims; the chest falls in stretched past air streaks, lands with a squash, dust, a floor ring and a
#           shake; the title slams in;
#   idle    it bobs; every WIGGLE_EVERY_S it wiggles with a rattle, the lid cracks and light leaks out; "CLICK TO OPEN".
#           It never opens by itself;
#   build   tapped: distinct rattles, closer together and bigger, while the light turns the item's rarity colour; the rarer
#           the item, the longer the build (BUILD_S; Epic and Legendary tease with rays);
#   burst   a crouch, then the lid bursts open: a flash in the rarity colour, rays, a light beam and sparks out of the
#           chest, a shockwave ring, a shake;
#   card    the card flies out of the chest face down while the chest steps down; it glows in its rarity colour
#           (CARD_HOLD_S: longer for the rarer ones, a tap hurries it), then flips: the item, NEW!, the rarity, the name;
#   choose  WEAR IT · OPEN ANOTHER (the next one's price) · DONE.
# Crates drives it: play(item_id, info) once the roll is known (it is, at once, here: a crate is paid in Stars on the spot).
# Signals: wear(item_id), again(), closed(). `pace` > 1 slows the whole show (frame captures).
class_name CrateOpening
extends Control

signal wear(item_id: String)
signal again
signal closed

const FALL_S := 0.42
const SETTLE_S := 0.45
const WIGGLE_EVERY_S := 1.1
const BUILD_S := {"common": 0.55, "rare": 0.8, "epic": 1.15, "legendary": 1.7}
const JOLT_S := 0.26
const JOLT_GAP_S := [0.22, 0.04]
const CARD_HOLD_S := {"common": 0.2, "rare": 0.35, "epic": 0.6, "legendary": 1.0}
const BURST := {"common": 18, "rare": 26, "epic": 36, "legendary": 54}
const MAX_PARTICLES := 150
const VIEW_K := 1.1  # the viewport's side, in stage units (S)
const LID_OPEN := 140.0  # shared/Assets/CrateModel.lid_open
const MOUTH := Vector3(0, 2.1, 0)  # the open chest's mouth (the card comes out here)
const SEAM := Vector3(0, 1.6667, -2.5)  # the lid's front seam (light leaks there)
const CHEST_H := 4.6666
const GOLD := Color8(255, 190, 72)
const GOLD_LIGHT := Color8(255, 226, 150)

var ctx: UICtx
var pace := 1.0
var is_open := false
var phase := ""
var item_id := ""
var info_of: Callable = Callable()  # () -> {wearing: Callable(kind) -> String, can_more: bool, price: int, stars: int}
var tex_of: Callable = Callable()   # (item) -> Texture2D
var pack_n := 0       # > 0: a pack (x10): the same show, the card of every crate coming out one after another
var _queue: Array = []
var _next_tap := false
var _gen := 0
var _t := 0.0
var _dt := 0.0
var _P := ChestView.rest()
var _hy := -1.8   # the chest's height over its seat, in stage units (S); falls in from above
var _hs := 1.0    # the chest holder's scale
var _anims := {}
var _tapped := false
var _hurry := false
var _falling := false
var _card_flying := false
var _idle_st = null
var _build_st = null
var _card_hold = null
var _rar := {}
var _item := {}
var _shake := 0.0
var _rays_spin := 10.0
var _light := GOLD_LIGHT
var _particles: Array = []
var _cx := 0.0
var _cy := 0.0
var _S := 300.0
var _V := 330.0
var _card_pos := Vector2.ZERO
var _card_s := 1.0
var _card_sx := 1.0
var _card_rot := 0.0
var _rays_s := 1.0

var _stage: Control
var _dim: TextureRect
var _tint: TextureRect
var _rays: Control
var _rays_a: TextureRect
var _rays_b: TextureRect
var _halo: TextureRect
var _back_fx: Control
var _front_fx: Control
var _shadow: TextureRect
var _floor_ring: TextureRect
var _beam: TextureRect
var _chest_glow: TextureRect
var _holder: Control
var _chest: ChestView
var _mouth_glow: TextureRect
var _leak: TextureRect
var _leak_flare: TextureRect
var _card_glow: TextureRect
var _card: Control
var _back: Panel
var _front: Panel
var _back_style: StyleBoxFlat
var _front_style: StyleBoxFlat
var _preview: TextureRect
var _shine: ColorRect
var _new: Label
var _title: Label
var _subtitle: Label
var _rarity_l: Label
var _name_l: Label
var _kind_l: Label
var _hint: PanelContainer
var _hint_l: Label
var _flash: ColorRect
var _catch: Control
var _row: HBoxContainer
var _wear_b: Button
var _again_b: Button
var _done_b: Button
var _glow_tex: Texture2D
var _rays_tex: Texture2D
var _spark_tex: Texture2D
var _ring_tex: GradientTexture2D
var _beam_tex: GradientTexture2D


func _init(c: UICtx) -> void:
	ctx = c
	name = "CrateOpening"
	theme = UITheme.theme()
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_STOP
	visible = false
	_glow_tex = load("res://assets/rw/crate/glow.svg")
	_rays_tex = load("res://assets/rw/crate/rays.svg")
	_spark_tex = load("res://assets/rw/crate/sparkle.svg")
	# a thin ring (a radial gradient that is clear in the middle) and a beam (clear at the sides and the top)
	var rg := Gradient.new()
	rg.offsets = PackedFloat32Array([0.0, 0.66, 0.86, 1.0])
	rg.colors = PackedColorArray([Color(1, 1, 1, 0), Color(1, 1, 1, 0), Color(1, 1, 1, 1), Color(1, 1, 1, 0)])
	_ring_tex = GradientTexture2D.new()
	_ring_tex.gradient = rg
	_ring_tex.fill = GradientTexture2D.FILL_RADIAL
	_ring_tex.fill_from = Vector2(0.5, 0.5)
	_ring_tex.fill_to = Vector2(1.0, 0.5)
	_ring_tex.width = 128
	_ring_tex.height = 128
	var bg := Gradient.new()
	bg.offsets = PackedFloat32Array([0.0, 0.5, 1.0])
	bg.colors = PackedColorArray([Color(1, 1, 1, 0), Color(1, 1, 1, 0.9), Color(1, 1, 1, 0)])
	_beam_tex = GradientTexture2D.new()
	_beam_tex.gradient = bg
	_beam_tex.fill = GradientTexture2D.FILL_LINEAR
	_beam_tex.fill_from = Vector2(0, 0.5)
	_beam_tex.fill_to = Vector2(1, 0.5)
	_beam_tex.width = 64
	_beam_tex.height = 128
	set_process(false)


# ------------------------------------------------------------------------------------------------------------------
# Building
# ------------------------------------------------------------------------------------------------------------------

func _img(parent: Control, tex: Texture2D, col := Color.WHITE) -> TextureRect:
	var t := TextureRect.new()
	t.texture = tex
	t.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	t.stretch_mode = TextureRect.STRETCH_SCALE
	t.mouse_filter = Control.MOUSE_FILTER_IGNORE
	t.modulate = Color(col.r, col.g, col.b, 0.0)
	parent.add_child(t)
	return t


func _layer(z_name: String) -> Control:
	var l := Control.new()
	l.name = z_name
	l.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage.add_child(l)
	return l


func _word(text: String, size: float, weight: float) -> Label:
	var l := UITheme.label(text, size, weight, Color.WHITE)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.85))
	l.add_theme_constant_override("outline_size", 6)
	l.modulate.a = 0.0
	_stage.add_child(l)
	return l


func _build() -> void:
	if _stage != null:
		_stage.queue_free()
	_particles.clear()
	_stage = Control.new()
	_stage.name = "Stage"
	_stage.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_stage.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_stage)
	var dg := Gradient.new()
	dg.offsets = PackedFloat32Array([0.0, 0.5, 1.0])
	dg.colors = PackedColorArray([Color8(4, 6, 18), Color8(22, 32, 84), Color8(4, 6, 18)])
	var dt := GradientTexture2D.new()
	dt.gradient = dg
	dt.fill_from = Vector2(0.5, 0)
	dt.fill_to = Vector2(0.5, 1)
	dt.width = 4
	dt.height = 256
	_dim = TextureRect.new()
	_dim.texture = dt
	_dim.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_dim.stretch_mode = TextureRect.STRETCH_SCALE
	_dim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_dim.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_dim.modulate.a = 0.0
	_stage.add_child(_dim)
	_tint = _img(_stage, _glow_tex)
	_rays = Control.new()
	_rays.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage.add_child(_rays)
	_rays_a = _img(_rays, _rays_tex, GOLD_LIGHT)
	_rays_b = _img(_rays, _rays_tex, GOLD)
	_halo = _img(_rays, _glow_tex, GOLD)
	_back_fx = _layer("BackFx")
	_back_fx.draw.connect(_draw_fx.bind(_back_fx, false))
	_shadow = _img(_stage, _glow_tex, Color.BLACK)
	_floor_ring = _img(_stage, _ring_tex)
	_beam = _img(_stage, _beam_tex)
	_chest_glow = _img(_stage, _glow_tex, GOLD)
	_holder = Control.new()
	_holder.name = "Chest"
	_holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage.add_child(_holder)
	_chest = ChestView.new()
	_chest.running = false
	_chest.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_holder.add_child(_chest)
	_mouth_glow = _img(_stage, _glow_tex)
	_leak = _img(_stage, _glow_tex, GOLD_LIGHT)
	_leak_flare = _img(_stage, _glow_tex, GOLD_LIGHT)
	_card_glow = _img(_stage, _glow_tex)
	_build_card()
	_title = _word("CRATE", 40, 900)
	_subtitle = _word("A SKIN OR FLAG · NEVER A DUPLICATE", 14, 700)
	_rarity_l = _word("", 26, 900)
	_name_l = _word("", 34, 900)
	_kind_l = _word("", 14, 700)
	_title.add_theme_color_override("font_color", Color8(255, 220, 130))
	_hint = PanelContainer.new()
	_hint.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_hint.add_theme_stylebox_override("panel", UITheme.flat(Color8(12, 16, 36, 220), 24, GOLD, 2, 18.0, 6.0))
	_hint_l = UITheme.label("CLICK TO OPEN", 16, 900, Color.WHITE)
	_hint.add_child(_hint_l)
	_hint.modulate.a = 0.0
	_stage.add_child(_hint)
	_front_fx = _layer("FrontFx")
	_front_fx.draw.connect(_draw_fx.bind(_front_fx, true))
	_flash = ColorRect.new()
	_flash.color = Color(GOLD_LIGHT, 0.0)
	_flash.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_flash.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage.add_child(_flash)
	_catch = Control.new()
	_catch.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_catch.mouse_filter = Control.MOUSE_FILTER_STOP
	_catch.gui_input.connect(func(e: InputEvent) -> void:
		if (e is InputEventMouseButton and e.pressed and e.button_index == MOUSE_BUTTON_LEFT) or (e is InputEventScreenTouch and e.pressed):
			_tap())
	add_child(_catch)
	_row = HBoxContainer.new()
	_row.add_theme_constant_override("separation", 10)
	_row.alignment = BoxContainer.ALIGNMENT_CENTER
	_row.visible = false
	_wear_b = UITheme.button("WEAR IT", "PrimaryButton", "", 48.0)
	_wear_b.pressed.connect(func() -> void:
		if item_id != "":
			wear.emit(item_id)
			_refresh_buttons())
	_row.add_child(_wear_b)
	_again_b = UITheme.button("OPEN ANOTHER", "GlassButton", "star", 48.0)
	_again_b.pressed.connect(func() -> void:
		if phase == "choose":
			again.emit())
	_row.add_child(_again_b)
	_done_b = UITheme.button("DONE", "GlassButton", "", 48.0)
	_done_b.pressed.connect(close)
	_row.add_child(_done_b)
	add_child(_row)


func _build_card() -> void:
	_card = Control.new()
	_card.name = "Card"
	_card.visible = false
	_card.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage.add_child(_card)
	_back = Panel.new()
	_back.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_back.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_back_style = UITheme.flat(Color8(41, 53, 123), 22, Color8(242, 190, 75), 4)
	_back.add_theme_stylebox_override("panel", _back_style)
	_card.add_child(_back)
	var ic := TextureRect.new()
	ic.texture = load("res://assets/rw/crate/crate_icon.svg")
	ic.modulate = Color8(255, 214, 110)
	ic.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	ic.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	ic.anchor_left = 0.225
	ic.anchor_right = 0.775
	ic.anchor_top = 0.225
	ic.anchor_bottom = 0.775
	ic.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_back.add_child(ic)
	_front = Panel.new()
	_front.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_front.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_front.clip_contents = true
	_front.visible = false
	_front_style = UITheme.flat(Color8(20, 24, 48), 22, Color.WHITE, 4)
	_front.add_theme_stylebox_override("panel", _front_style)
	_card.add_child(_front)
	_preview = TextureRect.new()
	_preview.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_preview.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_preview.anchor_left = 0.1
	_preview.anchor_right = 0.9
	_preview.anchor_top = 0.15
	_preview.anchor_bottom = 0.85
	_preview.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_front.add_child(_preview)
	_shine = ColorRect.new()
	_shine.color = Color(1, 1, 1, 0.3)
	_shine.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_shine.visible = false
	_front.add_child(_shine)
	_new = UITheme.label("NEW!", 18, 900, Color.WHITE)
	_new.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_new.add_theme_color_override("font_outline_color", Color8(120, 20, 20))
	_new.add_theme_constant_override("outline_size", 4)
	_new.visible = false
	_card.add_child(_new)


## Sizes and positions from the free area of the screen (upstream _layout).
func _layout() -> void:
	var area := ctx.clear_rect()
	var SL := minf(minf(area.size.x * 0.7, area.size.y * 0.64), 560.0)
	_S = SL
	_cx = area.position.x + area.size.x * 0.5
	_cy = area.position.y + area.size.y * 0.5
	_V = _S * VIEW_K
	_holder.size = Vector2(_V, _V)
	_holder.pivot_offset = _holder.size * 0.5
	_rays.size = Vector2(_S * 2.2, _S * 2.2)
	_rays.pivot_offset = _rays.size * 0.5
	for r: TextureRect in [_rays_a, _rays_b]:
		r.pivot_offset = r.size * 0.5
	_rays_a.size = _rays.size
	_rays_b.size = _rays.size * 1.25
	_rays_a.position = Vector2.ZERO
	_rays_b.position = -_rays.size * 0.125
	_rays_a.pivot_offset = _rays_a.size * 0.5
	_rays_b.pivot_offset = _rays_b.size * 0.5
	_set_box(_tint, Vector2(_cx, _cy), Vector2(_S * 3.2, _S * 2.4))
	_title.add_theme_font_size_override("font_size", int(clampf(SL * 0.13, 24.0, 64.0)))
	_title.size = Vector2(_S * 2.0, _S * 0.16)
	_title.pivot_offset = _title.size * 0.5
	_title.position = Vector2(_cx, _cy - _S * 0.64) - _title.size * 0.5
	_subtitle.add_theme_font_size_override("font_size", int(clampf(SL * 0.042, 11.0, 20.0)))
	_subtitle.size = Vector2(_S * 2.0, _S * 0.06)
	_subtitle.position = Vector2(_cx, _cy - _S * 0.53) - _subtitle.size * 0.5
	var hw := clampf(SL * 0.5, 150.0, 240.0)
	_hint.size = Vector2(hw, hw * 0.2)
	_hint.pivot_offset = _hint.size * 0.5
	_hint.position = Vector2(_cx, _cy + _S * 0.6) - _hint.size * 0.5
	var cw := _S * 0.56
	var ch := _S * 0.74
	var card_y := _cy - _S * 0.17
	_card.size = Vector2(cw, ch)
	_card.pivot_offset = _card.size * 0.5
	_card_pos = Vector2(cx_of(), card_y)
	_new.size = Vector2(cw * 0.42, ch * 0.13)
	_new.position = Vector2(cw * 0.86, ch * 0.04) - _new.size * 0.5
	_new.pivot_offset = _new.size * 0.5
	_new.rotation_degrees = 12.0
	_new.add_theme_font_size_override("font_size", int(clampf(ch * 0.075, 12.0, 26.0)))
	_set_box(_card_glow, _card_pos, Vector2(cw * 2.2, ch * 1.9))
	var y := card_y + ch * 0.5 + maxf(6.0, _S * 0.035)
	for e: Array in [[_rarity_l, 0.075, 15.0, 36.0], [_name_l, 0.1, 20.0, 50.0], [_kind_l, 0.04, 11.0, 18.0]]:
		var l: Label = e[0]
		var size := int(clampf(SL * float(e[1]), float(e[2]), float(e[3])))
		l.add_theme_font_size_override("font_size", size)
		l.size = Vector2(_S * 1.6, size + 4)
		l.pivot_offset = l.size * 0.5
		l.position = Vector2(_cx, y + size * 0.5) - l.size * 0.5
		y += size + 3.0
	var bh := 42.0 if ctx.compact else 48.0
	_wear_b.custom_minimum_size = Vector2(128.0 if ctx.compact else 165.0, bh)
	_again_b.custom_minimum_size = Vector2(140.0 if ctx.compact else 175.0, bh)
	_done_b.custom_minimum_size = Vector2(96.0 if ctx.compact else 120.0, bh)
	var rs := _row.get_combined_minimum_size()
	var ry := minf(area.end.y - rs.y - 8.0, y + maxf(8.0, SL * 0.04))
	_row.size = rs
	_row.position = Vector2(_cx - rs.x * 0.5, ry)
	_shine.size = _card.size


func cx_of() -> float:
	return _cx


func _set_box(t: Control, center: Vector2, size: Vector2) -> void:
	t.size = size
	t.pivot_offset = size * 0.5
	t.position = center - size * 0.5


func apply_layout() -> void:
	if not is_open:
		return
	_layout()
	if _card.visible and not _card_flying:
		_card.position = _card_pos - _card.size * 0.5


# ------------------------------------------------------------------------------------------------------------------
# Playing
# ------------------------------------------------------------------------------------------------------------------

## Starts the show for item `id` (the roll is already in).
## A pack: one crate show (it builds up and bursts as its best item's rarity), then every item comes out as its own card, a tap for the next.
func play_pack(ids: Array) -> void:
	var rank := {"legendary": 0, "epic": 1, "rare": 2, "common": 3}
	var best: Variant = ids[0]
	for id in ids:
		if int(rank.get(str(CosmeticsRules.item(id).rarity), 3)) < int(rank.get(str(CosmeticsRules.item(best).rarity), 3)):
			best = id
	play(str(best), ids)


func _set_item(id: String) -> void:
	item_id = id
	_item = CosmeticsRules.item(id)
	_rar = CosmeticsRules.rarity(str(_item.rarity)) if _item != null else CosmeticsRules.rarity("common")


func play(id: String, pack: Array = []) -> void:
	_gen += 1
	var gen := _gen
	_queue = pack.duplicate()
	pack_n = pack.size() if pack.size() > 1 else 0
	_next_tap = false
	_set_item(id)
	_tapped = false
	_hurry = false
	_card_flying = false
	_falling = false
	_idle_st = null
	_build_st = null
	_card_hold = null
	if not is_open:
		is_open = true
		visible = true
		move_to_front()
	_build()
	_layout()
	_anims.clear()
	_P = ChestView.rest()
	_P.sq = -0.18
	_P.yaw = deg_to_rad(-14.0)
	_hy = -1.8
	_hs = 1.0
	_t = 0.0
	_shake = 0.0
	_rays_spin = 10.0
	_light = GOLD_LIGHT
	_card_s = 1.0
	_card_sx = 1.0
	_card_rot = 0.0
	_rays_s = 1.0
	var tw := create_tween()
	tw.tween_property(_dim, "modulate:a", 1.0, 0.3)
	_apply_pose()
	set_process(true)
	_run(gen)


func close() -> void:
	if not is_open:
		return
	is_open = false
	_gen += 1
	set_process(false)
	visible = false
	if _stage != null:
		_stage.queue_free()
		_stage = null
	if _row != null:
		_row.queue_free()
		_row = null
	if _catch != null:
		_catch.queue_free()
		_catch = null
	_particles.clear()
	closed.emit()


func _tap() -> void:
	if phase == "land" or phase == "idle":
		_tapped = true
	elif phase == "card":
		_hurry = true
	elif phase == "next":
		_next_tap = true


## Waits `t` show-seconds; false once the show was replaced or closed. `hurry`: a tap ends it early.
func _sleep(gen: int, t: float, hurry := false) -> bool:
	var left := t
	while left > 0.0:
		if gen != _gen:
			return false
		if hurry and _hurry:
			_hurry = false
			return true
		await get_tree().process_frame
		left -= minf(get_process_delta_time(), 0.1) / maxf(pace, 0.05)
	return gen == _gen


func _run(gen: int) -> void:
	if _queue.size() > 1:
		if await _land(gen) and await _idle(gen) and await _build_up(gen) and await _burst(gen):
			await _run_pack(gen)
		return
	if await _land(gen) and await _idle(gen) and await _build_up(gen) and await _burst(gen) and await _card_out(gen):
		await _reveal(gen)


## Every item of the pack out of the open chest, one card at a time; the chest leaves with the last one.
func _run_pack(gen: int) -> void:
	var n := _queue.size()
	for i in n:
		_set_item(str(_queue[i]))
		_reset_card_text()
		if not await _card_out(gen):
			return
		await _reveal(gen, i == n - 1)
		if gen != _gen:
			return
		if i < n - 1:
			phase = "next"
			_next_tap = false
			_hint_l.text = "%d / %d  ·  %s" % [i + 1, n, "TAP FOR NEXT" if ctx.touch else "CLICK FOR NEXT"]
			_tween(_hint, "modulate:a", 1.0, 0.2)
			while not _next_tap:
				if gen != _gen:
					return
				await get_tree().process_frame
			_tween(_hint, "modulate:a", 0.0, 0.1)
			ctx.sfx("card_whoosh", -4.0)
			_tween(_card, "modulate:a", 0.0, 0.12)
			for l: Label in [_rarity_l, _name_l, _kind_l]:
				_tween(l, "modulate:a", 0.0, 0.12)
			if not await _sleep(gen, 0.14):
				return
			_card.modulate.a = 1.0


func _reset_card_text() -> void:
	for l: Label in [_rarity_l, _name_l, _kind_l]:
		l.modulate.a = 0.0
	_new.visible = false
	_shine.visible = false
	_card_glow.modulate.a = 0.0


func _anim(key: String, segs: Array) -> void:
	var list := []
	for s: Array in segs:
		list.append({"to": float(s[0]), "dur": float(s[1]), "ease": str(s[2]) if s.size() > 2 else "outQuad", "t": 0.0, "from": null})
	_anims[key] = list


static func _ease(kind: String, k: float) -> float:
	match kind:
		"inQuad": return k * k
		"inOutSine": return -(cos(PI * k) - 1.0) * 0.5
		"outBack":
			var c1 := 1.70158
			var c3 := c1 + 1.0
			return 1.0 + c3 * pow(k - 1.0, 3.0) + c1 * pow(k - 1.0, 2.0)
		"linear": return k
	return 1.0 - (1.0 - k) * (1.0 - k)


func _get_key(key: String) -> float:
	if key == "hy":
		return _hy
	if key == "hs":
		return _hs
	return float(_P[key])


func _set_key(key: String, v: float) -> void:
	if key == "hy":
		_hy = v
	elif key == "hs":
		_hs = v
	else:
		_P[key] = v


func _step_anims(dt: float) -> void:
	for key in _anims.keys():
		var list: Array = _anims[key]
		var seg: Dictionary = list[0]
		if seg.from == null:
			seg.from = _get_key(key)
		seg.t += dt
		var k := minf(1.0, float(seg.t) / maxf(float(seg.dur), 0.001))
		_set_key(key, float(seg.from) + (float(seg.to) - float(seg.from)) * _ease(str(seg.ease), k))
		if k >= 1.0:
			list.remove_at(0)
			if list.is_empty():
				_anims.erase(key)


func _apply_pose() -> void:
	_holder.position = Vector2(_cx, _cy + _hy * _S) - _holder.size * 0.5
	_holder.scale = Vector2.ONE * _hs
	_chest.pose_full(_P)


func _project(p: Vector3) -> Vector2:
	var v := ChestView.project(_P, p, _V * _hs)
	return Vector2(_cx + v.x, _cy + _hy * _S + v.y)


func _tween(obj: Object, prop: String, to: Variant, dur: float, trans := Tween.TRANS_QUAD, easing := Tween.EASE_OUT) -> void:
	var tw := create_tween()
	tw.tween_property(obj, prop, to, dur / maxf(pace, 0.05)).set_trans(trans).set_ease(easing)


func _alpha(n: CanvasItem, a: float) -> void:
	n.modulate.a = a


func _land(gen: int) -> bool:
	phase = "land"
	_anim("hy", [[0.04, FALL_S, "inQuad"]])
	_anim("yaw", [[0.0, FALL_S + 0.25, "outQuad"]])
	ctx.sfx("crate_drop", -2.0)
	_falling = true
	if not await _sleep(gen, FALL_S):
		return false
	_falling = false
	ctx.sfx("crate_land", -3.0)
	_anim("sq", [[0.3, 0.06], [-0.12, 0.13, "inOutSine"], [0.05, 0.12, "inOutSine"], [0.0, 0.14]])
	_kick(_S * 0.04)
	var foot := _project(Vector3(0, 0, -CHEST_H * 0.5 - 0.3))
	for side in [-1, 1]:
		_emit(7, {"x": foot.x + side * _S * 0.24, "y": foot.y, "jitter": 0.04, "dir": 180.0 if side < 0 else 0.0, "spread": 14.0,
			"vmin": 0.5, "vmax": 1.3, "kind": "dust", "size": 0.13, "grow": 1.6, "drag": 3.2, "grav": -0.12, "life": [0.5, 0.9],
			"base": 0.55, "colors": [Color8(190, 176, 150)], "front": true})
	_emit(9, {"x": foot.x, "y": foot.y - _S * 0.05, "jitter": 0.25, "dir": -90.0, "spread": 70.0, "vmin": 0.7, "vmax": 1.6, "size": 0.05,
		"grav": 2.4, "drag": 1.2, "life": [0.4, 0.75], "colors": [GOLD_LIGHT, GOLD], "front": true})
	var base := _project(Vector3.ZERO)
	_floor_ring.modulate = Color(GOLD_LIGHT, 0.25)
	_set_box(_floor_ring, base, Vector2(_S * 0.4, _S * 0.1))
	var rt := create_tween().set_parallel(true)
	var d := 0.55 / maxf(pace, 0.05)
	rt.tween_property(_floor_ring, "size", Vector2(_S * 2.2, _S * 0.5), d).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	rt.tween_property(_floor_ring, "position", base - Vector2(_S * 1.1, _S * 0.25), d).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	rt.tween_property(_floor_ring, "modulate:a", 0.0, d)
	_set_rays_at(Vector2(_cx, _cy))
	_halo.size = _rays.size * 0.6
	_halo.position = (_rays.size - _halo.size) * 0.5
	_halo.pivot_offset = _halo.size * 0.5
	_tween(_halo, "modulate:a", 0.4, 0.5)
	_tween(_chest_glow, "modulate:a", 0.4, 0.5)
	_title_in(gen)
	return await _sleep(gen, SETTLE_S)


func _set_rays_at(p: Vector2) -> void:
	_rays.position = p - _rays.size * 0.5


func _title_in(gen: int) -> void:
	_title.text = "CRATE"
	_subtitle.text = "A SKIN OR FLAG · NEVER A DUPLICATE"
	_title.scale = Vector2.ONE * 1.8
	var tw := create_tween().set_parallel(true)
	tw.tween_property(_title, "scale", Vector2.ONE, 0.3 / pace).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tw.tween_property(_title, "modulate:a", 1.0, 0.12 / pace)
	var p := _subtitle.position
	_subtitle.position = p + Vector2(0, _S * 0.03)
	await get_tree().create_timer(0.12 * pace).timeout
	if gen == _gen and phase != "burst":
		var t2 := create_tween().set_parallel(true)
		t2.tween_property(_subtitle, "modulate:a", 0.9, 0.3 / pace)
		t2.tween_property(_subtitle, "position", p, 0.3 / pace).set_trans(Tween.TRANS_QUINT).set_ease(Tween.EASE_OUT)


func _title_out() -> void:
	for l: Label in [_title, _subtitle]:
		_tween(l, "modulate:a", 0.0, 0.2)


func _idle(gen: int) -> bool:
	phase = "idle"
	_idle_st = {"t": 0.0, "next": 0.3, "wt": -1.0}
	_hint_l.text = "TAP TO OPEN" if ctx.touch else "CLICK TO OPEN"
	_tween(_hint, "modulate:a", 1.0, 0.25)
	while not _tapped:
		if gen != _gen:
			return false
		await get_tree().process_frame
	_idle_st = null
	for k in ["roll", "yaw", "lid", "y"]:
		_anim(k, [[0.0, 0.08]])
	_tween(_hint, "modulate:a", 0.0, 0.15)
	return true


func _build_up(gen: int) -> bool:
	phase = "build"
	_anims.clear()
	_build_st = {"t": 0.0, "k": 0.0, "next": 0.0, "jt": -1.0, "dir": -1.0,
		"from": {"roll": _P.roll, "yaw": _P.yaw, "y": _P.y, "lid": _P.lid}}
	ctx.sfx("crate_preview_" + str(_rar.id), -1.0, 0.0)
	var build_len := float(BUILD_S.get(str(_rar.id), 0.8))
	while true:
		await get_tree().process_frame
		if gen != _gen:
			return false
		var dt := minf(get_process_delta_time(), 0.1) / maxf(pace, 0.05)
		_build_st.t += dt
		_build_st.k = clampf(float(_build_st.t) / build_len, 0.0, 1.0)
		if float(_build_st.k) >= 1.0:
			break
	_build_st = null
	return true


func _burst(gen: int) -> bool:
	var rid := str(_rar.id)
	var col: Color = _rar_col()
	var light := col.lerp(Color.WHITE, 0.35)
	_light = light
	phase = "burst"
	_title_out()
	for k in ["roll", "yaw", "lid", "y"]:
		_anim(k, [[0.0, 0.06]])
	_anim("sq", [[0.2, 0.1]])
	if not await _sleep(gen, 0.1):
		return false
	_anim("sq", [[-0.14, 0.1], [0.06, 0.14, "inOutSine"], [0.0, 0.2]])
	_anim("y", [[0.45, 0.12], [0.0, 0.26, "inQuad"]])
	_anim("lid", [[LID_OPEN, 0.34, "outBack"]])
	_anim("s", [[1.08, 0.1], [1.0, 0.3]])
	ctx.sfx("crate_open", 0.0, 0.0)
	_kick(_S * (0.075 if rid == "legendary" else (0.055 if rid == "epic" else 0.04)))
	_flash.color = Color(light, 0.42 if rid == "legendary" else 0.55)
	_tween(_flash, "color:a", 0.0, 0.45)
	_tint.modulate = Color(col, 0.5)
	_tween(_tint, "modulate:a", 0.22, 1.2)
	_chest.set_ambient(ChestView.AMBIENT.lerp(light, 0.6))
	var mouth := _project(MOUTH)
	_set_rays_at(mouth)
	_rays_a.modulate = Color(Color.WHITE if rid == "legendary" else light, 0.75)
	_rays_b.modulate = Color(col, 0.55)
	_halo.modulate = Color(col, 0.8)
	_rays_s = 0.8 if rid == "legendary" else 0.3
	_tween(self, "_rays_s", 1.15 if rid == "legendary" else 1.0, 0.55, Tween.TRANS_BACK)
	_tween(_rays_a, "modulate:a", 0.65 if rid == "legendary" else 0.5, 1.1, Tween.TRANS_LINEAR)
	_tween(_rays_b, "modulate:a", 0.5 if rid == "legendary" else 0.3, 1.1, Tween.TRANS_LINEAR)
	_rays_spin = 70.0 if rid == "legendary" else 45.0
	_halo.size = _rays.size * 0.35
	_halo.position = (_rays.size - _halo.size) * 0.5
	_halo.pivot_offset = _halo.size * 0.5
	var ht := create_tween().set_parallel(true)
	ht.tween_property(_halo, "modulate:a", 0.5, 0.8 / pace)
	ht.tween_property(_halo, "size", _rays.size * 0.7, 0.8 / pace).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	ht.tween_property(_halo, "position", _rays.size * 0.15, 0.8 / pace).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	# the beam (anchored at its foot on the mouth)
	_beam.modulate = Color(light, 0.8)
	var bp := mouth + Vector2(0, _S * 0.05)
	_beam.size = Vector2(_S * 0.25, _S * 0.6)
	_beam.position = bp - Vector2(_beam.size.x * 0.5, _beam.size.y)
	var bt := create_tween().set_parallel(true)
	bt.tween_property(_beam, "size", Vector2(_S * 0.5, _S * 1.5), 0.25 / pace).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	bt.tween_property(_beam, "position", bp - Vector2(_S * 0.25, _S * 1.5), 0.25 / pace).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	var bf := create_tween()
	bf.tween_interval(0.15 * pace)
	bf.tween_property(_beam, "modulate:a", 0.0, 0.9 / pace).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)
	_floor_ring.modulate = Color(light, 0.85)
	_set_box(_floor_ring, mouth, Vector2(_S * 0.3, _S * 0.3))
	var rt := create_tween().set_parallel(true)
	rt.tween_property(_floor_ring, "size", Vector2(_S * 2.8, _S * 2.8), 0.6 / pace).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	rt.tween_property(_floor_ring, "position", mouth - Vector2(_S * 1.4, _S * 1.4), 0.6 / pace).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	rt.tween_property(_floor_ring, "modulate:a", 0.0, 0.6 / pace)
	_mouth_glow.modulate = Color(col, 0.9)
	_chest_glow.modulate = Color(col, 0.7)
	_tween(_chest_glow, "modulate:a", 0.45, 0.9)
	var n := int(BURST.get(rid, 18))
	_emit(n, {"x": mouth.x, "y": mouth.y, "jitter": 0.08, "dir": -90.0, "spread": 62.0, "vmin": 1.6, "vmax": 3.2, "kind": "mix",
		"streaks": 0.6, "size": 0.06, "grav": 2.0, "drag": 1.5, "life": [0.5, 1.0], "colors": [col, light], "white": 0.25, "front": true})
	_emit(int(n * 0.6), {"x": mouth.x, "y": mouth.y, "jitter": 0.1, "dir": -90.0, "spread": 80.0, "vmin": 0.6, "vmax": 1.5, "size": 0.07,
		"grav": 1.1, "drag": 1.4, "life": [0.7, 1.3], "colors": [light, col], "front": true})
	return await _sleep(gen, 0.7 if rid == "legendary" else 0.5)


func _card_out(gen: int) -> bool:
	var rid := str(_rar.id)
	var col := _rar_col()
	phase = "card"
	_hurry = false
	var mouth := _project(MOUTH)
	_card.visible = true
	_back.visible = true
	_front.visible = false
	_new.visible = false
	_card.position = mouth - _card.size * 0.5
	_card_rot = -200.0
	_card_s = 0.12
	_card_sx = 1.0
	_card_flying = true
	var tw := create_tween().set_parallel(true)
	tw.tween_property(_card, "position", _card_pos - _card.size * 0.5, 0.45 / pace).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tw.tween_property(self, "_card_rot", 0.0, 0.45 / pace).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	tw.tween_property(self, "_card_s", 1.0, 0.45 / pace).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	ctx.sfx("card_whoosh")
	_anim("hy", [[0.66, 0.45, "outQuad"]])
	_anim("hs", [[0.5, 0.45, "outQuad"]])
	_tween(_rays, "position", _card_pos - _rays.size * 0.5, 0.45)
	_tween(_mouth_glow, "modulate:a", 0.5, 0.45)
	if not await _sleep(gen, 0.45):
		return false
	_card_flying = false
	_back_style.border_color = col.lerp(Color.WHITE, 0.2)
	_card_glow.modulate = Color(col, 0.0)
	_set_box(_card_glow, _card_pos, _card_glow.size)
	_tween(_card_glow, "modulate:a", 0.65, 0.25)
	_card_hold = {"t": 0.0, "rid": rid}
	if rid == "epic" or rid == "legendary":
		ctx.sfx("crate_shimmer", -3.0, 0.0)
	var ok := await _sleep(gen, float(CARD_HOLD_S.get(rid, 0.2)), true)
	_card_hold = null
	_card_rot = 0.0
	_card_s = 1.0
	return ok


func _reveal(gen: int, last := true) -> void:
	var rid := str(_rar.id)
	var col := _rar_col()
	# the chest leaves the stage to the words and buttons (in a pack: with the last card)
	if last:
		_anim("hy", [[1.6, 0.4, "inQuad"]])
		_tween(_chest, "modulate:a", 0.0, 0.35)
		for g: TextureRect in [_mouth_glow, _chest_glow, _shadow]:
			_tween(g, "modulate:a", 0.0, 0.3)
	# the flip
	_tween(self, "_card_sx", 0.04, 0.12, Tween.TRANS_QUAD, Tween.EASE_IN)
	ctx.sfx("card_flip")
	if not await _sleep(gen, 0.12):
		return
	_back.visible = false
	_front.visible = true
	_front_style.border_color = col
	_front_style.bg_color = col.lerp(Color8(14, 18, 40), 0.72)
	_show_item()
	_tween(self, "_card_sx", 1.0, 0.22, Tween.TRANS_BACK)
	_card_s = 1.12
	_tween(self, "_card_s", 1.0, 0.3, Tween.TRANS_BACK)
	ctx.sfx("reveal_" + rid, 0.0, 0.0)
	_kick(_S * (0.04 if rid == "legendary" else 0.018))
	_card_glow.modulate.a = 0.85
	_tween(_card_glow, "modulate:a", 0.55, 0.6)
	_emit(34 if rid == "legendary" else (22 if rid == "epic" else 12), {"x": _card_pos.x, "y": _card_pos.y, "jitter": 0.15, "spread": 180.0,
		"vmin": 0.8, "vmax": 2.0, "kind": "mix", "streaks": 0.35, "size": 0.055, "grav": 1.2, "drag": 2.0, "life": [0.5, 1.0],
		"colors": [col, col.lerp(Color.WHITE, 0.4)], "white": 0.2, "front": true})
	if rid == "epic" or rid == "legendary":
		_shine.visible = true
		_shine.position = Vector2(-_card.size.x, 0)
		_shine.size = Vector2(_card.size.x * 0.25, _card.size.y)
		_tween(_shine, "position:x", _card.size.x * 1.2, 0.9, Tween.TRANS_SINE)
	_new.visible = true
	_new.scale = Vector2.ZERO
	_tween(_new, "scale", Vector2.ONE, 0.35, Tween.TRANS_BACK)
	_rarity_l.text = str(_rar.name).to_upper()
	_rarity_l.add_theme_color_override("font_color", col.lerp(Color.WHITE, 0.15))
	_rarity_l.scale = Vector2.ONE * 1.6
	_tween(_rarity_l, "scale", Vector2.ONE, 0.3, Tween.TRANS_BACK)
	_name_l.text = str(_item.name) if _item != null else "?"
	_kind_l.text = "FLAG · SHOWN BY YOUR NAME" if (_item != null and _item.kind == "flag") else "TERRITORY SKIN"
	var i := 0
	for l: Label in [_rarity_l, _name_l, _kind_l]:
		i += 1
		var p := l.position
		l.position = p + Vector2(0, _S * 0.03)
		var tw := create_tween().set_parallel(true)
		tw.tween_interval(0.08 * i * pace)
		tw.chain().tween_property(l, "modulate:a", 1.0, 0.3 / pace)
		tw.parallel().tween_property(l, "position", p, 0.3 / pace).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	if not await _sleep(gen, 0.5):
		return
	if not last:
		return
	_holder.visible = false
	phase = "choose"
	_refresh_buttons()
	_row.visible = true
	_row.modulate.a = 0.0
	_tween(_row, "modulate:a", 1.0, 0.25)


func _show_item() -> void:
	_preview.texture = tex_of.call(_item) if (tex_of.is_valid() and _item != null) else null
	_preview.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST if (_item != null and _item.kind == "skin") else CanvasItem.TEXTURE_FILTER_LINEAR


## The buttons under the card: WEAR IT (unless worn) · the next crate · DONE.
func _refresh_buttons() -> void:
	var info: Dictionary = info_of.call() if info_of.is_valid() else {}
	var wearing := false
	if _item != null and info.has("wearing"):
		wearing = str((info.wearing as Callable).call(str(_item.kind))) == str(_item.id)
	_wear_b.disabled = wearing
	_wear_b.text = "WEARING" if wearing else "WEAR IT"
	_again_b.visible = bool(info.get("can_more", false))
	_again_b.text = ("ANOTHER ×%d · %s" % [pack_n, UICtx.commas(int(info.get("price", CosmeticsRules.CRATE_COST)))]) if pack_n > 1 else ("ANOTHER · %s" % UICtx.commas(int(info.get("price", CosmeticsRules.CRATE_COST))))
	_again_b.disabled = int(info.get("stars", 0)) < int(info.get("price", CosmeticsRules.CRATE_COST))
	_layout()


func _rar_col() -> Color:
	return Color.hex((int(_rar.color) << 8) | 0xFF)


# ------------------------------------------------------------------------------------------------------------------
# Per frame
# ------------------------------------------------------------------------------------------------------------------

func _kick(px: float) -> void:
	_shake = maxf(_shake, px)


func _process(delta: float) -> void:
	if not is_open or _stage == null:
		return
	var dt := minf(delta, 0.1) / maxf(pace, 0.05)
	_t += dt
	var t := _t
	var S := _S
	_step_anims(dt)
	if _idle_st != null and phase == "idle":
		var id: Dictionary = _idle_st
		id.t += dt
		_P.y = sin(float(id.t) * 2.4) * 0.08
		if float(id.t) >= float(id.next) and float(id.wt) < 0.0:
			id.wt = 0.0
			ctx.sfx("crate_rattle", -4.0, 0.06)
			var seam := _project(SEAM)
			_emit(3, {"x": seam.x, "y": seam.y, "jitter": 0.12, "dir": -90.0, "spread": 55.0, "vmin": 0.3, "vmax": 0.7, "size": 0.045,
				"grav": 0.4, "drag": 1.6, "life": [0.45, 0.8], "colors": [GOLD_LIGHT, GOLD], "front": true})
		if float(id.wt) >= 0.0:
			id.wt += dt
			var k := float(id.wt) / 0.36
			if k >= 1.0:
				id.wt = -1.0
				id.next = float(id.t) + WIGGLE_EVERY_S
				_P.roll = 0.0
				_P.yaw = 0.0
				_P.lid = 0.0
			else:
				var wig := sin(k * PI * 3.0) * (1.0 - k) * deg_to_rad(5.0)
				_P.roll = wig
				_P.yaw = wig * 0.6
				_P.lid = sin(k * PI) * 7.0
		_hint.scale = Vector2.ONE * (1.0 + 0.04 * (0.5 + 0.5 * sin(t * 4.2)))
		if randf() < dt * 5.0:
			var mid := _project(Vector3(0, CHEST_H * 0.4, 0))
			_emit(1, {"x": mid.x, "y": mid.y, "jitter": 0.32, "dir": -90.0, "spread": 15.0, "vmin": 0.06, "vmax": 0.16, "size": 0.04,
				"grav": -0.05, "drag": 0.2, "life": [0.9, 1.6], "colors": [GOLD_LIGHT, GOLD]})
		_chest_glow.modulate.a = 0.4 + 0.12 * (0.5 + 0.5 * sin(t * 4.2))
	var b = _build_st
	if b != null and phase == "build":
		var k := float(b.k)
		if float(b.jt) < 0.0 and float(b.t) >= float(b.next):
			b.jt = 0.0
			b.dir = -float(b.dir)
			ctx.sfx("crate_rattle", -4.0 + 3.0 * k, 0.0, 1.0 + 0.3 * k)
			_kick(S * (0.004 + 0.01 * k))
			var seam2 := _project(SEAM)
			_emit(2 + int(4.0 * k), {"x": seam2.x, "y": seam2.y, "jitter": 0.18, "dir": -90.0, "spread": 65.0, "vmin": 0.5, "vmax": 1.2,
				"kind": "mix", "streaks": 0.5, "size": 0.045, "grav": 1.0, "drag": 1.4, "life": [0.35, 0.7], "colors": [_light],
				"white": 0.2, "front": true})
		var roll := 0.0
		var y := 0.0
		var lid := 0.0
		var sq := 0.0
		if float(b.jt) >= 0.0:
			b.jt += dt
			var q := float(b.jt) / JOLT_S
			if q >= 1.0:
				b.jt = -1.0
				b.next = float(b.t) + float(JOLT_GAP_S[0]) + (float(JOLT_GAP_S[1]) - float(JOLT_GAP_S[0])) * k
			else:
				var hump := sin(q * PI)
				roll = sin(q * PI * 2.0) * (1.0 - q) * deg_to_rad(5.0 + 7.0 * k) * float(b.dir)
				y = hump * (0.12 + 0.3 * k)
				lid = hump * (6.0 + 14.0 * k)
				sq = -0.05 * hump
		var e := minf(1.0, float(b.t) / 0.1)
		var f: Dictionary = b.from
		_P.roll = float(f.roll) + (roll - float(f.roll)) * e
		_P.yaw = float(f.yaw) + (roll * 0.5 - float(f.yaw)) * e
		_P.y = float(f.y) + (y - float(f.y)) * e
		_P.lid = float(f.lid) + (lid - float(f.lid)) * e
		_P.sq = sq
		_P.s = 1.0 + 0.07 * k
		var target := _rar_col().lerp(Color.WHITE, 0.3)
		if k > 0.3:
			_light = _light.lerp(target, minf(1.0, dt * 4.0))
		_chest_glow.modulate = Color(_light, 0.45 + 0.3 * k)
		_leak.modulate.r = _light.r
		_leak.modulate.g = _light.g
		_leak.modulate.b = _light.b
		_leak_flare.modulate.r = _light.r
		_leak_flare.modulate.g = _light.g
		_leak_flare.modulate.b = _light.b
		_chest.set_ambient(ChestView.AMBIENT.lerp(_light, 0.3 * k))
		var rid := str(_rar.id)
		if rid == "legendary" or rid == "epic":
			var legend := rid == "legendary"
			_rays_a.modulate = Color(_light, (0.55 if legend else 0.35) * k)
			_rays_b.modulate = Color(_light, (0.35 if legend else 0.2) * k)
			_rays_spin = 10.0 + 50.0 * k
			_set_rays_at(Vector2(_cx, _cy))
	if _falling and randf() < dt * 60.0:
		var c := _project(Vector3(0, CHEST_H * 0.5, 0))
		_emit(1, {"x": c.x, "y": c.y, "jitter": 0.34, "dir": -90.0, "spread": 2.0, "vmin": 3.0, "vmax": 4.6, "kind": "streak", "size": 0.14,
			"drag": 0.0, "life": [0.12, 0.22], "base": 0.55, "colors": [GOLD_LIGHT]})
	var hold = _card_hold
	if hold != null:
		hold.t += dt
		var strong: bool = hold.rid == "legendary" or hold.rid == "epic"
		var k2 := clampf(float(hold.t) / float(CARD_HOLD_S.get(hold.rid, 0.2)), 0.0, 1.0)
		if strong:
			_card_rot = sin(t * (30.0 + 20.0 * k2)) * (2.0 + 5.0 * k2)
			_card_s = 1.0 + 0.06 * k2
		_card_glow.modulate.a = 0.65 + 0.2 * k2 * (0.5 + 0.5 * sin(t * 18.0))
		if strong and randf() < dt * 22.0:
			_emit(1, {"x": _card_pos.x, "y": _card_pos.y, "jitter": 0.3, "dir": -90.0, "spread": 40.0, "vmin": 0.2, "vmax": 0.6,
				"size": 0.045, "grav": -0.2, "drag": 0.8, "life": [0.5, 0.9], "colors": [_rar_col()], "white": 0.3, "front": true})
	elif phase == "choose":
		_card_rot = sin(t * 1.6) * 1.2
	if phase != "build":
		_rays_spin += (10.0 - _rays_spin) * minf(1.0, dt * 1.2)
	_rays_a.rotation_degrees = fmod(_rays_a.rotation_degrees + dt * _rays_spin, 360.0)
	_rays_b.rotation_degrees = fmod(_rays_b.rotation_degrees - dt * _rays_spin * 0.6, 360.0)
	_rays.scale = Vector2.ONE * _rays_s
	if _card.visible:
		_card.scale = Vector2(_card_sx * _card_s, _card_s)
		_card.rotation_degrees = _card_rot
		_card_glow.position = _card_pos - _card_glow.size * 0.5
	if _holder.visible:
		_apply_pose()
		var base := _project(Vector3.ZERO) + Vector2(0, S * 0.01)
		var near := clampf(1.0 + _hy / 1.8, 0.0, 1.0)
		var sw := S * 0.85 * _hs * (0.3 + 0.7 * near)
		_set_box(_shadow, base, Vector2(sw, sw * 0.2))
		if phase == "land" or phase == "idle" or phase == "build" or phase == "burst":
			_shadow.modulate.a = 1.0 - (0.92 - 0.52 * near)
		var seam3 := _project(SEAM)
		_set_box(_leak, seam3, Vector2(S * 0.6 * _hs, S * 0.16 * _hs))
		_set_box(_leak_flare, seam3, Vector2(S * 0.95 * _hs, S * 0.08 * _hs))
		var la := clampf(float(_P.lid) / 9.0, 0.0, 1.0) if float(_P.lid) < 60.0 else 0.0
		_leak.modulate.a = la * 0.75
		_leak_flare.modulate.a = la * 0.65
		_set_box(_chest_glow, _project(Vector3(0, CHEST_H * 0.42, 0)), Vector2(S * 1.25 * _hs, S * 1.05 * _hs))
		_set_box(_mouth_glow, _project(MOUTH), Vector2(S * 0.9 * _hs, S * 0.5 * _hs))
	_step_particles(dt)
	if _shake > 0.3:
		_shake *= exp(-dt * 8.0)
		_stage.position = Vector2(randf() - 0.5, randf() - 0.5) * _shake
	elif _stage.position != Vector2.ZERO:
		_shake = 0.0
		_stage.position = Vector2.ZERO
	_back_fx.queue_redraw()
	_front_fx.queue_redraw()


# ------------------------------------------------------------------------------------------------------------------
# Particles (upstream _emit / _step_particles), drawn by the two fx layers
# ------------------------------------------------------------------------------------------------------------------

func _emit(n: int, o: Dictionary) -> void:
	var cols: Array = o.get("colors", [GOLD_LIGHT])
	for _i in n:
		if _particles.size() >= MAX_PARTICLES:
			return
		var kind := str(o.get("kind", "sparkle"))
		if kind == "mix":
			kind = "streak" if randf() < float(o.get("streaks", 0.5)) else "sparkle"
		var a := deg_to_rad(float(o.get("dir", -90.0)) + (randf() * 2.0 - 1.0) * float(o.get("spread", 180.0)))
		var vmin := float(o.get("vmin", 0.5))
		var vmax := float(o.get("vmax", 1.0))
		var sp := _S * (vmin + randf() * (vmax - vmin))
		var j := float(o.get("jitter", 0.0)) * _S
		var col: Color = Color.WHITE if randf() < float(o.get("white", 0.0)) else cols[randi() % cols.size()]
		var size := _S * float(o.get("size", 0.05)) * (0.7 + randf() * 0.6)
		var life: Array = o.get("life", [0.6, 1.0])
		_particles.append({"kind": kind, "front": bool(o.get("front", false)), "x": float(o.x) + (randf() * 2.0 - 1.0) * j,
			"y": float(o.y) + (randf() * 2.0 - 1.0) * j * 0.5, "vx": cos(a) * sp, "vy": sin(a) * sp, "grav": float(o.get("grav", 0.0)) * _S,
			"drag": float(o.get("drag", 1.5)), "spin": (randf() - 0.5) * 540.0 if kind == "sparkle" else 0.0, "rot": randf() * 360.0,
			"grow": float(o.get("grow", 0.0)), "size": size, "col": col, "base": float(o.get("base", 0.0)), "life": 0.0,
			"ttl": float(life[0]) + randf() * (float(life[1]) - float(life[0]))})


func _step_particles(dt: float) -> void:
	var i := _particles.size() - 1
	while i >= 0:
		var p: Dictionary = _particles[i]
		p.life += dt
		if float(p.life) >= float(p.ttl):
			_particles.remove_at(i)
		else:
			var d := exp(-dt * float(p.drag))
			p.vx = float(p.vx) * d
			p.vy = float(p.vy) * d + float(p.grav) * dt
			p.x = float(p.x) + float(p.vx) * dt
			p.y = float(p.y) + float(p.vy) * dt
			p.rot = float(p.rot) + float(p.spin) * dt
		i -= 1


func _draw_fx(layer: Control, front: bool) -> void:
	for p: Dictionary in _particles:
		if bool(p.front) != front:
			continue
		var k := float(p.life) / float(p.ttl)
		var a := float(p.base) + (1.0 - float(p.base)) * (1.0 - k * k)
		var c: Color = p.col
		c.a = a
		var size := float(p.size) * (1.0 + float(p.grow) * k)
		var pos := Vector2(float(p.x), float(p.y))
		match str(p.kind):
			"streak":
				var dir := Vector2(float(p.vx), float(p.vy))
				if dir.length() < 0.01:
					dir = Vector2(0, 1)
				var d2 := dir.normalized() * size * 1.3
				layer.draw_line(pos - d2, pos + d2, c, maxf(1.0, size * 0.3))
			"dust":
				layer.draw_texture_rect(_glow_tex, Rect2(pos - Vector2.ONE * size, Vector2.ONE * size * 2.0), false, c)
			_:
				layer.draw_set_transform(pos, deg_to_rad(float(p.rot)), Vector2.ONE)
				layer.draw_texture_rect(_spark_tex, Rect2(-Vector2.ONE * size * 0.5, Vector2.ONE * size), false, c)
				layer.draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
