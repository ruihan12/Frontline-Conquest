# Port of src/client/UI/ArsenalDemo.luau: the Arsenal's gameplay previews. Each item's preview plays a few
# seconds of what it does in a match, over and over (upstream 2026-10-12: the shop shows gameplay). The ground is
# a piece of the World map drawn like a match (assets/rw/arsenal/maps.png, built by tools/make_arsenal_maps.py,
# the port of upstream's tool; MAPS below is upstream's manifest), the player's land on the left, a nation's on
# the right with its city, name and troops; what flies and blows up is upstream's art (assets/rw/arsenal/fx and
# the item renders).
#   mega       the missile arcs from the silo onto the city under a reticle: a white flash, a shockwave, a
#              mushroom cloud, the city gone, fallout
#   scatter    the missile splits over the city into five warheads, five fireballs
#   reinforce  three paratroopers drop in (+2.0K each), then the border advances into the nation
#   artillery  the battery fires a tracer every second or so into its range ring
#   airfield   a bomber takes off, crosses a marked spot and drops three bombs on it
#   railgun    it charges, then a beam crosses the whole scene: no range limit
#   stars2x    a payout, and a "2X" stamp doubling it
#   reload2x   two silos, the rapid one firing twice for the other's once
#   emp        (port's own, not upstream) the missile lands on a SAM, a silo and an airfield: a cyan pulse, no
#              fireball, no troops lost; they flicker and go dark under an OFFLINE bar, then reboot
# Everything is a function of the time into the loop (no state carried between frames), so a demo starts anywhere
# and always shows a whole loop. The numbers shown are upstream's (the port's x2.5 strike custom is not drawn in).
#
# Port: upstream builds Roblox instances (ImageLabel / Frame / TextLabel) and moves them each frame; here each is a
# "part" (a Dictionary with the same fields: visible, position, size, transparency, rotation, colour, z) that the
# scripts move the same way and _draw paints in z order. The map is a TextureRect under the scene (nearest
# filter, not shaken), as upstream's `under` map.
#   ArsenalDemo.make(item_key, size_px, u, phase) -> demo or null; demo.step(now) (it also steps itself)
class_name ArsenalDemo
extends Control

const LOOP_S := 4.2
const LOOPS := {"reload2x": 5.6, "emp": 5.0}
const ENEMY := "NORTHMARK"
const ENEMY_TROOPS := 48000
const MY_TROOPS := 18000
const KEYS := ["mega", "scatter", "reinforce", "artillery", "airfield", "railgun", "stars2x", "reload2x", "emp"]

const WHITE := Color(1, 1, 1)
const INK := Color8(14, 20, 38)
const MINE := Color8(196, 160, 226)
const THEIRS := Color8(128, 204, 132)
const THEIRS_ALT := Color8(232, 150, 140)
const SCORCH := Color8(46, 34, 30)
const NIGHT_GROUND := Color8(30, 38, 58)
const FIRE_GLOW := Color8(255, 168, 70)
const RED := Color8(255, 70, 70)
const PURPLE := Color8(176, 120, 255)
const GOLD := Color8(255, 205, 70)
const CYAN := Color8(90, 220, 255)
const DUST := Color8(226, 204, 168)

const CITY_COL := 0
const SILO_COL := 5
const RENDER_TILT := 10.0
const SHAPE_CELL := 112.0
const GLYPH_CELL := 64.0

## Assets/ArsenalFx: flipbooks {cell, frames, cols}; the rest single images
const FX_FLIP := {"explosion": [128, 8, 8], "mushroom": [256, 8, 4]}
## Assets/ArsenalMaps (upstream's manifest; the atlas is assets/rw/arsenal/maps.png)
const MAPS_CELL := Vector2(192, 88)
const MAPS := {
	"mega": {"frames": [Vector2(2, 2)], "split": 0.4, "enemy": Color8(220, 68, 60), "advance": 0},
	"scatter": {"frames": [Vector2(198, 2)], "split": 0.38, "enemy": Color8(238, 132, 44), "advance": 0},
	"reinforce": {"frames": [Vector2(394, 2), Vector2(590, 2), Vector2(786, 2), Vector2(2, 94), Vector2(198, 94),
		Vector2(394, 94), Vector2(590, 94), Vector2(786, 94), Vector2(2, 186)], "split": 0.44, "enemy": Color8(220, 68, 60), "advance": 22},
	"artillery": {"frames": [Vector2(198, 186)], "split": 0.44, "enemy": Color8(238, 132, 44), "advance": 0},
	"airfield": {"frames": [Vector2(394, 186)], "split": 0.4, "enemy": Color8(220, 68, 60), "advance": 0},
	"railgun": {"frames": [Vector2(590, 186)], "split": 0.3, "enemy": Color8(40, 170, 170), "advance": 0},
	"reload2x": {"frames": [Vector2(786, 186)], "split": 0.68, "enemy": Color8(220, 68, 60), "advance": 0},
	"emp": {"frames": [Vector2(2, 2)], "split": 0.4, "enemy": Color8(220, 68, 60), "advance": 0},  # port's own: the mega piece; its nation is baked in red, so the plates and borders use that red (a blue enemy sat on red land, owner report 2026-12-08 "colors don't match")
	"stars2x": {"frames": [Vector2(2, 278)], "split": null, "enemy": null, "advance": 0},
}
const MAPS_PATH := "res://assets/rw/arsenal/maps.png"

static var _tex := {}

var key := ""
var W := 0.0
var H := 0.0
var u := 1.0
var M := 0.0
var phase := 0.0
var loop := LOOP_S
var p := {}  # the scene's parts and state (upstream self.parts)
var _parts: Array = []
var _troops_shown := -1
var _mine_shown := -1
var _shake := 0.0
var _off := Vector2.ZERO
var _map: TextureRect = null
var _map_atlas: AtlasTexture = null
var _font_h: Font
var _font_b: Font


static func tex(path: String) -> Texture2D:
	if not _tex.has(path):
		_tex[path] = load(path) if ResourceLoader.exists(path) else null
	return _tex[path]


static func fx_tex(name: String) -> Texture2D:
	return tex("res://assets/rw/arsenal/fx/%s.png" % name)


## A demo for this item, or null when it has none (upstream: ArsenalDemo["_build_" .. key]).
static func make(item_key: String, size_px: Vector2, scale_u: float = 1.0, start_phase: float = 0.0) -> ArsenalDemo:
	if not item_key in KEYS:
		return null
	var d := ArsenalDemo.new()
	d.setup(item_key, size_px, scale_u, start_phase)
	return d


func setup(item_key: String, size_px: Vector2, scale_u: float, start_phase: float) -> void:
	name = "Demo"
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	key = item_key
	W = size_px.x
	H = size_px.y
	u = scale_u
	phase = start_phase
	loop = LOOPS.get(key, LOOP_S)
	M = ceilf(8.0 * u)
	size = size_px
	_font_h = UITheme.font(900.0)
	_font_b = UITheme.font(700.0)
	call("_build_" + key)
	_parts.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		return a.z < b.z if a.z != b.z else a.i < b.i)
	step(FrameClock.now())


func has_map() -> bool:
	return _map != null


func _process(_dt: float) -> void:
	if is_visible_in_tree():
		step(FrameClock.now())


# ---------------------------------------------------------------------------------------------
# helpers (upstream's locals)
# ---------------------------------------------------------------------------------------------

static func clamp01(x: float) -> float:
	return clampf(x, 0.0, 1.0)


## 0 before a, 1 after b, eased between.
static func ramp(t: float, a: float, b: float) -> float:
	var x := clamp01((t - a) / (b - a))
	return x * x * (3.0 - 2.0 * x)


static func dark(c: Color, k: float) -> Color:
	return c.lerp(Color(0, 0, 0), k)


static func fmt_k(n: float) -> String:
	if n >= 1000.0:
		return "%.1fK" % (n / 1000.0)
	return str(int(floorf(n + 0.5)))


static func fmod_pos(a: float, b: float) -> float:
	return a - b * floorf(a / b)


# ---------------------------------------------------------------------------------------------
# parts (upstream's instances)
# ---------------------------------------------------------------------------------------------

func _part(kind: String, z: int) -> Dictionary:
	var g := {"t": kind, "z": z, "i": _parts.size(), "vis": true, "x": 0.0, "y": 0.0, "w": 0.0, "h": 0.0,
		"ax": 0.5, "ay": 0.5, "rot": 0.0, "a": 0.0, "col": WHITE, "scale": 1.0}
	_parts.append(g)
	return g


func _px(fx: float, fy: float) -> Vector2:
	return Vector2(fx * W, fy * H)


func _text(nm: String, text: String, px: float, color: Color, z: int, bold := false) -> Dictionary:
	var g := _part("text", z)
	g.name = nm
	g.text = text
	g.fs = maxi(8, int(floorf(px)))
	g.font = _font_b if bold else _font_h
	g.col = color
	g.stroke = maxf(1.0, px * 0.12)
	g.sa = 0.15
	return g


## A label's fade: its outline goes with it.
static func fade(g: Dictionary, a: float) -> void:
	g.a = a
	g.sa = maxf(0.15, a)


## Place `g` centred at scene fraction (fx, fy), `w` x `h` px.
func _at(g: Dictionary, fx: float, fy: float, w: float = -1.0, h: float = -1.0) -> void:
	g.x = fx * W
	g.y = fy * H
	if w >= 0.0:
		g.w = w
		g.h = h if h >= 0.0 else w


## An image, hidden until a script shows it.
func _img(nm: String, texture: Texture2D, z: int, color: Color = WHITE) -> Dictionary:
	var g := _part("img", z)
	g.name = nm
	g.tex = texture
	g.reg = Rect2(Vector2.ZERO, texture.get_size()) if texture != null else Rect2()
	g.col = color
	g.vis = false
	return g


## One of the effects (Assets/ArsenalFx), hidden.
func _fx(nm: String, fx_key: String, z: int, color: Color = WHITE) -> Dictionary:
	return _img(nm, fx_tex(fx_key), z, color)


## Shows `g` at (fx, fy), `w` x `h` px, `a` transparent; a negative `w` keeps its size.
func _show(g: Dictionary, fx: float, fy: float, w: float = -1.0, h: float = -1.0, a: float = 0.0) -> void:
	g.vis = true
	_at(g, fx, fy, w, h)
	g.a = a


## A flipbook (explosion / mushroom), hidden.
func _flip(nm: String, fx_key: String, z: int) -> Dictionary:
	var g := _img(nm, fx_tex(fx_key), z)
	var f: Array = FX_FLIP[fx_key]
	g.reg = Rect2(0, 0, f[0], f[0])
	return g


## Its frame at `k` of the way through (0..1); hidden outside.
func _flip_at(g: Dictionary, fx_key: String, fx: float, fy: float, d: float, k: float, a: float = 0.0) -> void:
	var f: Array = FX_FLIP[fx_key]
	if g.tex == null or k < 0.0 or k >= 1.0:
		g.vis = false
		return
	var n: int = f[1]
	var cols: int = f[2]
	var cell: float = f[0]
	var i := mini(n - 1, int(floorf(k * n)))
	g.reg = Rect2((i % cols) * cell, (i / cols) * cell, cell, cell)
	_show(g, fx, fy, d, d, a)


## One of the item renders, `h` px tall, hidden. `crop`: a part of it (offset, size, in the render's pixels).
func _render(nm: String, render_key: String, h: float, z: int, crop: Array = []) -> Dictionary:
	var r := ArsenalData.render(render_key)
	var g := _img(nm, r, z)
	var w: float = float(r.get_width()) if r != null else 1.0
	var hh: float = float(r.get_height()) if r != null else 1.0
	if not crop.is_empty():
		g.reg = Rect2(crop[0], crop[1])
		w = crop[1].x
		hh = crop[1].y
	g.w = h * absf(w) / hh
	g.h = h
	return g


func _render_aspect(render_key: String, fallback: float) -> float:
	var r := ArsenalData.render(render_key)
	return float(r.get_width()) / float(r.get_height()) if r != null else fallback


func _rect(nm: String, color: Color, z: int, a: float = 0.0) -> Dictionary:
	var g := _part("rect", z)
	g.name = nm
	g.col = color
	g.a = a
	g.ax = 0.0
	g.ay = 0.0
	return g


## The scene shakes: `amp` px (of u), dying away over `dur` after `t0`.
func _kick(t: float, t0: float, amp: float, dur: float) -> void:
	var k := (t - t0) / dur
	if k >= 0.0 and k < 1.0:
		_shake = maxf(_shake, amp * u * pow(1.0 - k, 2.0))


## The two lands (when the map is missing): the player's up to `split`, the nation's after it, specks and borders.
func _land(split: float, theirs: Color) -> void:
	if _map_ground(split):
		return
	p.theirs_col = theirs
	p.mine = _rect("Mine", MINE, 5)
	p.theirs = _rect("Theirs", theirs, 5)
	p.bl = _rect("BorderMine", dark(MINE, 0.38), 6)
	p.br = _rect("BorderTheirs", dark(theirs, 0.38), 6)
	var seed := 0
	for c in key.to_utf8_buffer():
		seed = (seed * 31 + c) % 9973
	var sp := maxf(2.0, floorf(2.2 * u))
	p.specks = []
	p.specks_mine = []
	for i in range(1, 37):
		var on_mine := i % 2 == 0
		seed = (seed * 1103 + 12345) % 9973
		var fx := seed / 9973.0
		seed = (seed * 1103 + 12345) % 9973
		var fy := seed / 9973.0
		var s := _rect("Speck", dark(MINE if on_mine else theirs, 0.07), 5)
		s.w = sp * (1 + i % 3)
		s.h = sp
		s.fx = fx * W
		s.fy = fy * H
		(p.specks_mine if on_mine else p.specks).append(s)
	_split(split)


## The border between the lands at `split` of the width (specks show only over their own land).
func _split(split: float) -> void:
	if p.get("split", -1.0) == split:
		return
	p.split = split
	var x := floorf(split * W + 0.5)
	var bw := maxf(1.0, floorf(1.6 * u))
	var mine: Dictionary = p.mine
	var theirs: Dictionary = p.theirs
	mine.x = -M; mine.y = -M; mine.w = x + M; mine.h = H + 2.0 * M
	theirs.x = x; theirs.y = -M; theirs.w = W - x + M; theirs.h = H + 2.0 * M
	for s in p.specks_mine:
		s.x = s.fx; s.y = s.fy
		s.vis = s.x < x
	for s in p.specks:
		s.x = s.fx; s.y = s.fy
		s.vis = s.x + s.w > x
	p.bl.w = bw; p.bl.h = H + 2.0 * M; p.bl.x = x - bw; p.bl.y = -M
	p.br.w = bw; p.br.h = H + 2.0 * M; p.br.x = x; p.br.y = -M


## The ground from the map atlas (false: no scene for this item, or no atlas). Its rect is a window of the
## scene's cell with the scene's shape (whole tiles), placed so the cell's border column lands at `split`.
## It lies under the scene (upstream's `under`): it stays put when the scene shakes.
func _map_ground(split = null) -> bool:
	var sc = MAPS.get(key)
	var atlas := tex(MAPS_PATH)
	if sc == null or atlas == null:
		return false
	var pad := 0.0
	var cell := MAPS_CELL
	var aspect := (W + 2.0 * pad) / (H + 2.0 * pad)
	var rw: float
	var rh: float
	if aspect <= cell.x / cell.y:
		rh = cell.y
		rw = maxf(1.0, floorf(rh * aspect + 0.5))
	else:
		rw = cell.x
		rh = maxf(1.0, floorf(rw / aspect + 0.5))
	var sp: float = split if split != null else 0.5
	var f := (sp * W + pad) / (W + 2.0 * pad)
	var ssplit: float = sc.split if sc.split != null else sp
	var rx := clampf(floorf(ssplit * cell.x - f * rw + 0.5), 0.0, cell.x - rw)
	p.map_rect = Vector2(rx, floorf((cell.y - rh) / 2.0))
	p.map_rw = rw
	p.map_pad = pad
	p.map_scene = sc
	p.map_frame = 1
	p.theirs_col = sc.enemy if sc.enemy != null else THEIRS
	var bg := ColorRect.new()
	bg.name = "MapGround"
	bg.color = NIGHT_GROUND
	bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	bg.position = Vector2(-pad, -pad)
	bg.size = Vector2(W + 2.0 * pad, H + 2.0 * pad)
	add_child(bg)
	_map_atlas = AtlasTexture.new()
	_map_atlas.atlas = atlas
	_map_atlas.region = Rect2((sc.frames[0] as Vector2) + p.map_rect, Vector2(rw, rh))
	_map = TextureRect.new()
	_map.name = "Map"
	_map.texture = _map_atlas
	_map.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_map.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_map.stretch_mode = TextureRect.STRETCH_SCALE
	_map.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	_map.position = Vector2(-pad, -pad)
	_map.size = Vector2(W + 2.0 * pad, H + 2.0 * pad)
	_map.show_behind_parent = true
	bg.show_behind_parent = true
	add_child(_map)
	return true


## Reinforcements: the border `push` (0..1) of the way through its advance. Returns where the border now is
## (of the scene's width).
func _advance(from: float, to: float, push: float) -> float:
	var sc = p.get("map_scene")
	if sc == null:
		var s := floorf((from + (to - from) * push) * 200.0 + 0.5) / 200.0
		_split(s)
		return s
	var frames: Array = sc.frames
	if frames.size() < 2:
		return from
	var n := frames.size()
	var k := clampi(int(floorf(push * (n - 1) + 0.5)), 0, n - 1)
	if k + 1 != int(p.map_frame):
		p.map_frame = k + 1
		_map_atlas.region = Rect2((frames[k] as Vector2) + p.map_rect, _map_atlas.region.size)
	var bx: float = sc.split * MAPS_CELL.x + float(sc.advance) * k / (n - 1)
	var pad: float = p.map_pad
	return ((bx - p.map_rect.x) / p.map_rw * (W + 2.0 * pad) - pad) / W


## A structure's plate (as the map draws it: the shape in the rim's colour, the inset shape in `fill`, the
## glyph in white), `d` px wide. `col`: the structure kind, counted from the Arsenal's first when `arsenal`.
func _plate(nm: String, col: int, arsenal: bool, fill: Color, d: float) -> Dictionary:
	var g := _part("plate", 9)
	g.name = nm
	g.col_i = col + (6 if arsenal else 0)
	g.col = fill
	g.w = d
	g.h = d
	return g


func _plate_d() -> float:
	return clampf(H * 0.28, 15.0 * u, 32.0 * u)


## The nation: its name and troops over its land, its city. `fx`: where its middle is.
func _nation(fx: float, city_fx: float, city_fy: float) -> void:
	var fs := clampf(H * 0.13, 9.0 * u, 15.0 * u)
	p.name = _text("Nation", ENEMY, fs, WHITE, 22)
	_at(p.name, fx, 0.2)
	p.troops = _text("Troops", fmt_k(ENEMY_TROOPS), fs * 0.9, Color8(255, 236, 200), 22, true)
	_at(p.troops, fx, 0.2 + fs * 1.05 / H)
	var d := clampf(H * 0.3, 16.0 * u, 34.0 * u)
	p.city = _plate("City", CITY_COL, false, dark(p.theirs_col, 0.3), d)
	_at(p.city, city_fx, city_fy)
	p.city_at = Vector2(city_fx, city_fy)
	p.pop = _text("Pop", "", fs * 0.95, Color8(255, 96, 96), 23)
	p.pop.vis = false


## The nation's troops at `n`; a loss shows as a red figure rising from (fx, fy) for 0.9 s after `t0`.
func _troops(n: float, loss = null, t: float = -1.0, t0: float = -1.0, fx: float = 0.75, fy: float = 0.5) -> void:
	var shown := int(floorf(n / 100.0))
	if shown != _troops_shown:
		_troops_shown = shown
		p.troops.text = fmt_k(n)
	var k := (t - t0) / 0.9 if loss != null else -1.0
	var pop: Dictionary = p.pop
	if k >= 0.0 and k <= 1.0:
		pop.vis = true
		pop.text = "-" + fmt_k(float(loss))
		fade(pop, k * k)
		_at(pop, fx, maxf(fy, 0.52) - 0.12 * k)
	else:
		pop.vis = false


## Along an arc from a to b (scene fractions), `lift` of the height at its top; `s` 0..1. Returns
## [x, y, heading in degrees].
func _arc(a: Vector2, b: Vector2, lift: float, s: float) -> Array:
	var x := lerpf(a.x, b.x, s)
	var y := lerpf(a.y, b.y, s) - lift * sin(PI * s)
	var dx := (b.x - a.x) * W
	var dy := ((b.y - a.y) - lift * PI * cos(PI * s)) * H
	return [x, y, rad_to_deg(atan2(dy, dx))]


## An explosion: a flash, the fireball's flipbook, a shockwave, and the scorch it leaves.
func _boom(nm: String, tint = null) -> Dictionary:
	return {
		"scorch": _fx(nm + "Scorch", "scorch", 7, SCORCH),
		"flash": _fx(nm + "Flash", "glow", 15, tint if tint != null else FIRE_GLOW),
		"fire": _flip(nm + "Fire", "explosion", 16),
		"ring": _fx(nm + "Ring", "ring", 17, tint if tint != null else WHITE),
	}


## It at (fx, fy), `r` px: `since` seconds after it went off (negative: not yet), the fireball lasting `dur`;
## the scorch stays until the loop's end.
func _boom_at(b: Dictionary, fx: float, fy: float, r: float, since: float, dur: float, t: float) -> void:
	if since < 0.0:
		b.scorch.vis = false; b.flash.vis = false; b.fire.vis = false; b.ring.vis = false
		return
	var fk := since / 0.3
	if fk < 1.0:
		_show(b.flash, fx, fy, r * (2.4 + 1.6 * fk), -1.0, 0.05 + 0.95 * fk * fk)
	else:
		b.flash.vis = false
	_flip_at(b.fire, "explosion", fx, fy, r * 2.6, since / dur)
	var rk := since / 0.5
	if rk < 1.0:
		var d := r * (0.8 + 2.4 * (1.0 - pow(1.0 - rk, 2.0)))
		_show(b.ring, fx, fy, d, d, 0.1 + 0.9 * rk)
	else:
		b.ring.vis = false
	if since > 0.12:
		_show(b.scorch, fx, fy, r * 1.5, r * 1.5, 0.35 + 0.65 * ramp(t, loop - 0.4, loop))
	else:
		b.scorch.vis = false


## A smoke trail: `n` puffs.
func _trail(nm: String, n: int, tint: Color = WHITE) -> Array:
	var out: Array = []
	for i in range(1, n + 1):
		out.append(_fx(nm + str(i), "smoke", 10, tint))
	return out


## The trail of a flight from `t0` to `t1` along `path(s) -> [fx, fy]`, puffs `d` px, `life` s each.
func _trail_at(puffs: Array, path: Callable, t0: float, t1: float, t: float, d: float, life: float) -> void:
	var n := puffs.size()
	for j in n:
		var g: Dictionary = puffs[j]
		var i := j + 1
		var s := (i - 0.5) / n
		var age := t - lerpf(t0, t1, s)
		if age < 0.0 or age > life:
			g.vis = false
		else:
			var k := age / life
			var xy: Array = path.call(s)
			_show(g, xy[0], xy[1] - 0.04 * k, d * (0.55 + 0.9 * k), d * (0.55 + 0.9 * k), 0.2 + 0.8 * k)
			g.rot = i * 47 + k * 30


## A puff of smoke at (fx, fy), `since` seconds after it was made, `life` s, `d` px.
func _puff_at(g: Dictionary, fx: float, fy: float, d: float, since: float, life: float) -> void:
	var k := since / life
	if k < 0.0 or k >= 1.0:
		g.vis = false
		return
	_show(g, fx, fy - 0.08 * k, d * (0.6 + 0.9 * k), d * (0.6 + 0.9 * k), 0.15 + 0.85 * k)


func _t(now: float) -> float:
	return fmod_pos(now + phase, loop)


func step(now: float) -> void:
	var t := _t(now)
	_shake = 0.0
	call("_step_" + key, t)
	var s := _shake
	_off = Vector2(sin(t * 91.0) * s, cos(t * 73.0) * s) if s > 0.3 else Vector2.ZERO
	queue_redraw()


# ---------------------------------------------------------------------------------------------
# drawing
# ---------------------------------------------------------------------------------------------

func _draw() -> void:
	var plates := tex("res://assets/rw/map_sprites/plates.png")
	var glyphs := tex("res://assets/rw/map_sprites/glyphs.png")
	for g in _parts:
		if not g.vis:
			continue
		var alpha: float = 1.0 - float(g.a)
		match g.t:
			"img":
				if g.tex == null or alpha <= 0.0 or g.w <= 0.0 or g.h <= 0.0:
					continue
				var sz := Vector2(g.w, g.h)
				var c := Vector2(g.x, g.y) + _off - Vector2(g.ax, g.ay) * sz + sz * 0.5
				var sc := Vector2(-1.0 if g.get("flip", false) else 1.0, 1.0)
				draw_set_transform(c, deg_to_rad(g.rot), sc)
				draw_texture_rect_region(g.tex, Rect2(-sz * 0.5, sz), g.reg, Color(g.col, alpha))
			"rect":
				if alpha <= 0.0:
					continue
				draw_set_transform(_off, 0.0, Vector2.ONE)
				var r := Rect2(g.x - g.ax * g.w, g.y - g.ay * g.h, g.w, g.h)
				if g.has("round"):
					var sb := StyleBoxFlat.new()
					sb.bg_color = Color(g.col, alpha)
					sb.set_corner_radius_all(int(minf(r.size.x, r.size.y) * 0.5))
					draw_style_box(sb, r)
				elif g.has("grad"):
					var cs: Array = g.grad
					draw_polygon(PackedVector2Array([r.position, r.position + Vector2(r.size.x, 0), r.end, r.position + Vector2(0, r.size.y)]),
						PackedColorArray([cs[0], cs[0], cs[1], cs[1]]))
				else:
					draw_rect(r, Color(g.col, alpha))
			"ring_line":
				draw_set_transform(_off, 0.0, Vector2.ONE)
				draw_arc(Vector2(g.x, g.y), g.w * 0.5, 0.0, TAU, 72, Color(g.col, alpha), g.th, true)
			"plate":
				if plates == null:
					continue
				var d: float = g.w
				var c := Vector2(g.x, g.y) + _off
				draw_set_transform(c, deg_to_rad(g.rot), Vector2.ONE)
				var ci: int = g.col_i
				var rr := Rect2(-d * 0.5, -d * 0.5, d, d)
				draw_texture_rect_region(plates, rr, Rect2(ci * SHAPE_CELL, 0, SHAPE_CELL, SHAPE_CELL), Color(dark(g.col, 0.55), alpha))
				draw_texture_rect_region(plates, rr, Rect2(ci * SHAPE_CELL, SHAPE_CELL, SHAPE_CELL, SHAPE_CELL), Color(g.col, alpha))
				if glyphs != null:
					var gd := d * 0.62
					draw_texture_rect_region(glyphs, Rect2(-gd * 0.5, -gd * 0.5, gd, gd), Rect2(ci * GLYPH_CELL, 0, GLYPH_CELL, GLYPH_CELL), Color(1, 1, 1, alpha))
			"text":
				if alpha <= 0.0 or str(g.text) == "":
					continue
				var f: Font = g.font
				var fs: int = g.fs
				var ts := f.get_string_size(g.text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs)
				var c := Vector2(g.x, g.y) + _off
				draw_set_transform(c, deg_to_rad(g.rot), Vector2(g.scale, g.scale))
				var at := Vector2(-ts.x * 0.5, -ts.y * 0.5 + f.get_ascent(fs))
				var st: float = g.stroke
				draw_string_outline(f, at, g.text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, int(ceilf(st * 2.0)), Color(INK, 1.0 - float(g.sa)))
				draw_string(f, at, g.text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, Color(g.col, alpha))
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)


# ---------------------------------------------------------------------------------------------
# the scripts
# ---------------------------------------------------------------------------------------------

# Mega Nuke: from the silo onto the city under a reticle; a flash, a shockwave, a mushroom cloud.
const MEGA_FLY := 0.35
const MEGA_HIT := 1.5

func _build_mega() -> void:
	_land(0.4, THEIRS)
	_nation(0.72, 0.72, 0.74)
	p.silo = _plate("Silo", SILO_COL, false, dark(MINE, 0.3), _plate_d())
	_at(p.silo, 0.15, 0.7)
	p.launch = [_fx("Launch1", "smoke", 8), _fx("Launch2", "smoke", 8)]
	p.fallout = _fx("Fallout", "glow", 7, Color8(150, 236, 90))
	p.reticle = _fx("Reticle", "reticle", 12, RED)
	p.trail = _trail("Trail", 10)
	p.missile = _render("Missile", "mega", H * 0.36, 13)
	p.boom = _boom("Blast")
	p.wave = _fx("Wave", "ring", 18)
	p.cloud = _flip("Cloud", "mushroom", 19)
	p.cloud.ay = 0.86  # (its ground is 86 % of the way down its cell)
	p.white = _rect("Flash", WHITE, 21, 1.0)
	p.white.x = -M; p.white.y = -M; p.white.w = W + 2.0 * M; p.white.h = H + 2.0 * M


func _step_mega(t: float) -> void:
	var a := Vector2(0.15, 0.62)
	var b: Vector2 = p.city_at
	var lift := 0.46
	var path := func(s: float) -> Array: return _arc(a, b, lift, s)
	for i in range(1, 3):
		_puff_at(p.launch[i - 1], 0.15 + (i - 1.5) * 0.05, 0.7, H * 0.26, t - MEGA_FLY + 0.05 * i, 1.0)
	var s := (t - MEGA_FLY) / (MEGA_HIT - MEGA_FLY)
	if s > 0.0 and s < 1.0:
		var xyh := _arc(a, b, lift, s)
		var k := 1.0 + 0.3 * sin(PI * s)
		var mh := H * 0.36 * k
		_show(p.missile, xyh[0], xyh[1], mh * _render_aspect("mega", 0.6), mh)
		p.missile.rot = xyh[2] + 90.0 - RENDER_TILT
	else:
		p.missile.vis = false
	_trail_at(p.trail, path, MEGA_FLY, MEGA_HIT, t, H * 0.2, 1.1)
	if t > 0.15 and t < MEGA_HIT:
		var pulse := 1.0 + 0.1 * sin(t * 14.0)
		_show(p.reticle, b.x, b.y, H * 0.5 * pulse, H * 0.5 * pulse, 0.1)
		p.reticle.rot = t * 40.0
	else:
		p.reticle.vis = false
	var since := t - MEGA_HIT
	p.white.a = 0.15 + 0.85 * (since / 0.4) if since >= 0.0 and since < 0.4 else 1.0
	_kick(t, MEGA_HIT, 6.0, 0.8)
	_boom_at(p.boom, b.x, b.y, H * 0.42, since, 1.0, t)
	var wk := since / 0.75
	if wk >= 0.0 and wk < 1.0:
		var d := H * (0.4 + 2.4 * (1.0 - pow(1.0 - wk, 2.0)))
		_show(p.wave, b.x, b.y, d, d, 0.05 + 0.95 * wk)
	else:
		p.wave.vis = false
	if since >= 0.05:
		var ck := minf(0.999, (since - 0.05) / 1.7)
		_flip_at(p.cloud, "mushroom", b.x, b.y + 0.04, H * 0.92, ck, ramp(t, loop - 0.5, loop))
	else:
		p.cloud.vis = false
	if since > 0.6:
		_show(p.fallout, b.x, b.y, H * 1.5, H * 1.2, 0.45 + 0.55 * ramp(t, loop - 0.5, loop))
	else:
		p.fallout.vis = false
	var loss := 26400.0
	_troops(ENEMY_TROOPS - loss if since >= 0.0 else float(ENEMY_TROOPS), loss, t, MEGA_HIT, b.x, 0.42)
	p.city.vis = since < 0.08


# Scattershot: the missile splits over the city into five warheads.
const SCATTER := [Vector2(-0.14, -0.2), Vector2(0.12, -0.22), Vector2(-0.18, 0.12), Vector2(0.16, 0.14), Vector2(0.0, 0.0)]
const SCAT_FLY := 0.3
const SCAT_SPLIT := 1.15

func _build_scatter() -> void:
	_land(0.38, THEIRS)
	_nation(0.7, 0.7, 0.62)
	p.silo = _plate("Silo", SILO_COL, false, dark(MINE, 0.3), _plate_d())
	_at(p.silo, 0.14, 0.7)
	p.launch = _fx("Launch", "smoke", 8)
	p.trail = _trail("Trail", 8)
	p.missile = _render("Missile", "scatter", H * 0.34, 13)
	p.pop_flash = _fx("Split", "glow", 14, Color8(255, 236, 180))
	p.heads = []
	p.booms = []
	p.htrails = []
	for i in range(1, SCATTER.size() + 1):
		p.heads.append(_fx("Warhead%d" % i, "warhead", 13))
		p.htrails.append(_trail("HTrail%d" % i, 3))
		p.booms.append(_boom("Blast%d" % i))


func _step_scatter(t: float) -> void:
	var a := Vector2(0.14, 0.62)
	var at := Vector2(0.52, 0.24)
	var lift := 0.24
	_puff_at(p.launch, 0.14, 0.7, H * 0.26, t - SCAT_FLY, 0.9)
	var s := (t - SCAT_FLY) / (SCAT_SPLIT - SCAT_FLY)
	if s > 0.0 and s < 1.0:
		var xyh := _arc(a, at, lift, s)
		var mh := H * 0.34 * (1.0 + 0.2 * sin(PI * s))
		_show(p.missile, xyh[0], xyh[1], mh * _render_aspect("scatter", 0.45), mh)
		p.missile.rot = xyh[2] + 90.0 - RENDER_TILT
	else:
		p.missile.vis = false
	_trail_at(p.trail, func(q: float) -> Array: return _arc(a, at, lift, q), SCAT_FLY, SCAT_SPLIT, t, H * 0.18, 1.0)
	var sk := (t - SCAT_SPLIT) / 0.3
	if sk >= 0.0 and sk < 1.0:
		_show(p.pop_flash, at.x, at.y, H * (0.4 + 0.4 * sk), H * (0.4 + 0.4 * sk), sk)
	else:
		p.pop_flash.vis = false
	var c: Vector2 = p.city_at
	var left := float(ENEMY_TROOPS)
	var last_hit := -1.0
	var last_loss := 0.0
	for j in SCATTER.size():
		var i := j + 1
		var off: Vector2 = SCATTER[j]
		var tgt := Vector2(c.x + off.x * H / W * 1.6, c.y + off.y)
		var hit := SCAT_SPLIT + 0.32 + i * 0.07
		var hs := (t - SCAT_SPLIT) / (hit - SCAT_SPLIT)
		var head: Dictionary = p.heads[j]
		if hs > 0.0 and hs < 1.0:
			var xyh := _arc(at, tgt, 0.05, hs)
			_show(head, xyh[0], xyh[1], H * 0.2, H * 0.2)
			head.rot = xyh[2]
		else:
			head.vis = false
		_trail_at(p.htrails[j], func(q: float) -> Array: return _arc(at, tgt, 0.05, q), SCAT_SPLIT, hit, t, H * 0.1, 0.6)
		_boom_at(p.booms[j], tgt.x, tgt.y, H * 0.2, t - hit, 0.85, t)
		_kick(t, hit, 3.0, 0.35)
		if t >= hit:
			left -= 3500.0
			last_hit = hit
			last_loss = 3500.0
	_troops(left, last_loss, t, last_hit, c.x, 0.4)
	p.city.vis = t < SCAT_SPLIT + 0.32 + 5 * 0.07 + 0.08


# Reinforcements: three paratroopers drop in, each +2.0K, then the border advances.
const REIN_LAND := [0.85, 1.05, 1.25]
const REIN_FX := [0.13, 0.25, 0.37]
const SOLDIER := [Vector2(0, 0), Vector2(150, 345)]  # (one soldier of the squad's render)

func _build_reinforce() -> void:
	_land(0.44, THEIRS_ALT)
	_nation(0.78, 0.82, 0.66)
	var fs := clampf(H * 0.13, 9.0 * u, 15.0 * u)
	p.mine_label = _text("Mine", fmt_k(MY_TROOPS), fs * 0.95, Color8(255, 236, 200), 22, true)
	_at(p.mine_label, 0.17, 0.5)
	p.gain = _text("Gain", "+2.0K", fs * 0.9, Color8(120, 255, 150), 23)
	p.gain.vis = false
	p.men = []
	p.chutes = []
	p.dust = []
	for i in range(1, 4):
		p.dust.append(_fx("Dust%d" % i, "smoke", 8, DUST))
		p.chutes.append(_fx("Chute%d" % i, "chute", 12))
		p.men.append(_render("Soldier%d" % i, "reinforce", H * 0.3, 11, SOLDIER))
	p.arrows = []
	for i in range(1, 4):
		p.arrows.append(_img("Arrow%d" % i, tex("res://assets/rw/arsenal/ui/reinforce.png"), 12, WHITE))


func _step_reinforce(t: float) -> void:
	var landed := 0
	var last_land := -1.0
	for j in 3:
		var i := j + 1
		var m: Dictionary = p.men[j]
		var land: float = REIN_LAND[j]
		var t0 := land - 0.7
		var k := (t - t0) / 0.7
		var fx: float = REIN_FX[j]
		var ground := 0.8
		var chute: Dictionary = p.chutes[j]
		if k > 0.0 and t < 2.2:
			var y := lerpf(-0.35, ground, minf(1.0, k))
			var sway := sin(t * 6.0 + i) * 8.0 if k < 1.0 else 0.0
			_show(m, fx, y, -1.0, -1.0, ramp(t, 1.8, 2.2))
			m.rot = sway * 0.6
			var ck := (t - land) / 0.3
			if ck < 1.0:
				var cw := H * 0.34 * (1.0 - 0.6 * clamp01(ck))
				_show(chute, fx, y - 0.3, cw, H * 0.34 * (1.0 - clamp01(ck)), clamp01(ck))
				chute.rot = sway
			else:
				chute.vis = false
		else:
			m.vis = false
			chute.vis = false
		_puff_at(p.dust[j], fx, ground + 0.08, H * 0.3, t - land, 0.7)
		if t >= land:
			landed += 1
			last_land = land
	var mine := MY_TROOPS + 2000 * landed
	var shown := int(floorf(mine / 100.0))
	if shown != _mine_shown:
		_mine_shown = shown
		p.mine_label.text = fmt_k(mine)
	var gk := (t - last_land) / 0.6
	if last_land > 0.0 and gk >= 0.0 and gk <= 1.0:
		p.gain.vis = true
		fade(p.gain, gk * gk)
		_at(p.gain, 0.17, 0.66 - 0.08 * gk)
	else:
		p.gain.vis = false
	var push := ramp(t, 1.6, 3.4)
	var split := _advance(0.44, 0.6, push)
	for j in 3:
		var i := j + 1
		var g: Dictionary = p.arrows[j]
		if t > 1.5 and t < 3.6:
			var a := 0.15 + 0.6 * (0.5 + 0.5 * sin(t * 9.0 - i))
			_show(g, split + 0.04, 0.3 + i * 0.16, H * 0.2, H * 0.2, a)
			g.rot = 90.0
		else:
			g.vis = false
	var loss := floorf(5400.0 * push)
	_troops(ENEMY_TROOPS - loss, null)
	p.name.x = (0.78 + 0.05 * push) * W
	p.name.y = 0.2 * H
	p.troops.x = (0.78 + 0.05 * push) * W


# Artillery: the battery fires a tracer into its range ring every second or so.
const SHELLS := [[0.4, Vector2(0.6, 0.52)], [1.3, Vector2(0.7, 0.78)], [2.2, Vector2(0.56, 0.7)], [3.1, Vector2(0.68, 0.6)]]
const ART_AT := Vector2(0.3, 0.55)

func _build_artillery() -> void:
	_land(0.44, THEIRS)
	_nation(0.74, 0.86, 0.66)
	p.range = _part("ring_line", 8)
	p.range.col = WHITE
	p.range.a = 0.5
	p.range.th = maxf(1.0, 1.2 * u)
	var rr := 0.36 * W
	_at(p.range, ART_AT.x, ART_AT.y, 2.0 * rr, 2.0 * rr)
	p.battery = _plate("Battery", 0, true, dark(MINE, 0.3), _plate_d())
	_at(p.battery, ART_AT.x, ART_AT.y)
	p.muzzle = _fx("Muzzle", "glow", 11, Color8(255, 220, 140))
	p.shells = []
	p.booms = []
	p.smoke = []
	for i in range(1, SHELLS.size() + 1):
		p.shells.append(_fx("Shell%d" % i, "tracer", 13))
		p.booms.append(_boom("Hit%d" % i))
		p.smoke.append(_fx("Smoke%d" % i, "smoke", 10))


func _step_artillery(t: float) -> void:
	var a := Vector2(ART_AT.x, ART_AT.y - 0.05)
	var left := float(ENEMY_TROOPS)
	var last_hit := -1.0
	var last_loss := 0.0
	var last_at := a
	var kick := 0.0
	var muzzle := -1.0
	for j in SHELLS.size():
		var sh_at: float = SHELLS[j][0]
		var tgt: Vector2 = SHELLS[j][1]
		var hit := sh_at + 0.38
		var s := (t - sh_at) / (hit - sh_at)
		var m: Dictionary = p.shells[j]
		if s > 0.0 and s < 1.0:
			var xyh := _arc(a, tgt, 0.14, s)
			_show(m, xyh[0], xyh[1], H * 0.3, H * 0.075)
			m.rot = xyh[2]
		else:
			m.vis = false
		_puff_at(p.smoke[j], a.x + 0.03, a.y - 0.04, H * 0.2, t - sh_at, 0.8)
		_boom_at(p.booms[j], tgt.x, tgt.y, H * 0.15, t - hit, 0.7, t)
		_kick(t, hit, 1.5, 0.25)
		if t >= hit:
			var ls := floorf(left * 0.0288)
			left -= ls
			last_hit = hit
			last_loss = ls
			last_at = tgt
		var k := (t - sh_at) / 0.15
		if k >= 0.0 and k <= 1.0:
			kick = 1.0 - k
			muzzle = k
	_troops(left, last_loss, t, last_hit, last_at.x, last_at.y - 0.05)
	p.battery.rot = -6.0 * kick
	if muzzle >= 0.0:
		_show(p.muzzle, a.x + 0.04, a.y - 0.04, H * 0.45, H * 0.45, muzzle)
	else:
		p.muzzle.vis = false


# Air Strike: a bomber takes off, crosses a marked spot and drops three bombs on it.
const AIR_GO := 0.3
const AIR_SPEED := 0.62
const AIR_DROPS := [0.72, 0.8, 0.88]
const AIR_FALL := 0.32
const AIR_ALT := 0.2
const AIR_GROUND := 0.64

func _build_airfield() -> void:
	_land(0.4, THEIRS)
	_nation(0.78, 0.88, 0.7)
	p.airfield = _plate("Airfield", 1, true, dark(MINE, 0.3), _plate_d())
	_at(p.airfield, 0.12, 0.72)
	p.reticle = _fx("Reticle", "reticle", 12, RED)
	# the bomber, nose right (its render faces left: mirrored), and its shadow on the ground
	p.jet = _render("Jet", "airfield", H * 0.24, 14)
	p.shadow = _render("Shadow", "airfield", H * 0.2, 11)
	p.jet.flip = true
	p.shadow.flip = true
	p.shadow.col = Color(0, 0, 0)
	p.bombs = []
	p.booms = []
	for i in range(1, AIR_DROPS.size() + 1):
		p.bombs.append(_fx("Bomb%d" % i, "bomb", 13))
		p.booms.append(_boom("Blast%d" % i))


## The bomber's x at `t` (scene fraction), and how high it is (0..1 of AIR_ALT).
static func air_x(t: float) -> Vector2:
	return Vector2(0.12 + (t - AIR_GO) * AIR_SPEED, ramp(t, AIR_GO, AIR_GO + 0.45))


func _step_airfield(t: float) -> void:
	var xu := air_x(t)
	var x := xu.x
	var up := xu.y
	var asp := _render_aspect("airfield", 2.0)
	if t > AIR_GO and x < 1.3:
		var alt := AIR_ALT * up
		var jh := H * 0.24 * (0.8 + 0.2 * up)
		_show(p.jet, x, AIR_GROUND - alt - 0.02, jh * asp, jh)
		p.jet.rot = -8.0 * (1.0 - up) * up * 4.0
		_show(p.shadow, x + 0.03 * up, AIR_GROUND + 0.04, jh * 0.85 * asp, jh * 0.85, 0.55 + 0.2 * up)
	else:
		p.jet.vis = false
		p.shadow.vis = false
	var tgt_x := air_x(AIR_DROPS[1]).x + AIR_SPEED * 0.6 * AIR_FALL
	if t > 0.1 and t < AIR_DROPS[2] + AIR_FALL:
		var pulse := 1.0 + 0.12 * sin(t * 12.0)
		_show(p.reticle, tgt_x, AIR_GROUND, H * 0.46 * pulse, H * 0.46 * pulse, 0.1)
		p.reticle.rot = -t * 50.0
	else:
		p.reticle.vis = false
	var left := float(ENEMY_TROOPS)
	var last_hit := -1.0
	var last_at := tgt_x
	for j in AIR_DROPS.size():
		var drop: float = AIR_DROPS[j]
		var bx0 := air_x(drop).x
		var k := (t - drop) / AIR_FALL
		var bomb: Dictionary = p.bombs[j]
		var bx := bx0 + AIR_SPEED * 0.6 * AIR_FALL * clamp01(k)
		if k >= 0.0 and k < 1.0:
			var y := lerpf(AIR_GROUND - AIR_ALT, AIR_GROUND, k * k)
			var d := H * 0.16 * (1.0 - 0.35 * k)
			_show(bomb, bx, y, d, d)
			bomb.rot = 20.0 + 60.0 * k
		else:
			bomb.vis = false
		var hit := drop + AIR_FALL
		_boom_at(p.booms[j], bx, AIR_GROUND, H * 0.2, t - hit, 0.85, t)
		_kick(t, hit, 3.0, 0.35)
		if t >= hit:
			left -= 960.0
			last_hit = hit
			last_at = bx
	_troops(left, ENEMY_TROOPS - left if last_hit > 0.0 else null, t, last_hit, last_at, AIR_GROUND - 0.1)


# Railgun: it charges, then a beam crosses the whole scene at once.
const RAIL_AT := Vector2(0.11, 0.6)
const RAIL_TGT := Vector2(0.9, 0.58)
const RAIL_FIRE := 1.25

func _build_railgun() -> void:
	_land(0.3, THEIRS)
	_nation(0.62, 0.66, 0.64)
	p.charge = _fx("Charge", "glow", 8, PURPLE)
	p.gun = _plate("Railgun", 2, true, dark(MINE, 0.3), _plate_d())
	_at(p.gun, RAIL_AT.x, RAIL_AT.y)
	p.sparks = []
	for i in range(1, 5):
		p.sparks.append(_fx("Spark%d" % i, "spark", 12, Color8(230, 210, 255)))
	p.glow_beam = _fx("BeamGlow", "beam", 13, PURPLE)
	p.beam = _fx("Beam", "beam", 14, Color8(240, 228, 255))
	p.muzzle = _fx("Muzzle", "glow", 15, WHITE)
	p.boom = _boom("Hit", PURPLE)
	p.burst = []
	for i in range(1, 6):
		p.burst.append(_fx("Burst%d" % i, "spark", 18, Color8(240, 220, 255)))


## A beam from a to b (scene fractions), `thick` px.
func _beam_at(g: Dictionary, a: Vector2, b: Vector2, thick: float, alpha: float) -> void:
	var p0 := _px(a.x, a.y)
	var p1 := _px(b.x, b.y)
	g.vis = true
	g.x = (p0.x + p1.x) / 2.0
	g.y = (p0.y + p1.y) / 2.0
	g.w = p0.distance_to(p1)
	g.h = thick
	g.rot = rad_to_deg(atan2(p1.y - p0.y, p1.x - p0.x))
	g.a = alpha


func _step_railgun(t: float) -> void:
	var a := RAIL_AT
	var b := RAIL_TGT
	var ck := ramp(t, 0.2, RAIL_FIRE)
	if t < RAIL_FIRE + 0.1 and t > 0.15:
		_show(p.charge, a.x, a.y, H * (0.3 + 0.55 * ck), H * (0.3 + 0.55 * ck), 0.75 - 0.6 * ck)
	else:
		p.charge.vis = false
	for j in 4:
		var i := j + 1
		var g: Dictionary = p.sparks[j]
		var k := fmod_pos(t * 1.6 + i / 4.0, 1.0)
		if t > 0.2 and t < RAIL_FIRE:
			var ang := i * 1.7 + t
			var rad := 0.32 * (1.0 - k)
			_show(g, a.x + cos(ang) * rad * H / W, a.y + sin(ang) * rad, H * 0.16, H * 0.16, 1.0 - k)
		else:
			g.vis = false
	p.gun.x = a.x * W + (sin(t * 70.0) * ck * 1.5 * u if t < RAIL_FIRE else 0.0)
	p.gun.y = a.y * H
	var bk := (t - RAIL_FIRE) / 0.55
	if bk >= 0.0 and bk < 1.0:
		_beam_at(p.beam, a, b, H * (0.2 - 0.15 * bk), pow(bk, 1.5))
		_beam_at(p.glow_beam, a, b, H * (0.55 - 0.3 * bk), 0.25 + 0.75 * bk)
	else:
		p.beam.vis = false
		p.glow_beam.vis = false
	var mk := (t - RAIL_FIRE) / 0.25
	if mk >= 0.0 and mk < 1.0:
		_show(p.muzzle, a.x, a.y, H * (0.5 + 0.3 * mk), H * (0.5 + 0.3 * mk), mk)
	else:
		p.muzzle.vis = false
	_boom_at(p.boom, b.x, b.y, H * 0.17, t - RAIL_FIRE, 0.8, t)
	_kick(t, RAIL_FIRE, 3.5, 0.4)
	var n: int = p.burst.size()
	for j in n:
		var g: Dictionary = p.burst[j]
		var k := (t - RAIL_FIRE) / 0.45
		if k >= 0.0 and k < 1.0:
			var ang := float(j + 1) / n * PI * 2.0 + 0.4
			var rad := 0.08 + 0.3 * (1.0 - pow(1.0 - k, 2.0))
			_show(g, b.x + cos(ang) * rad * H / W, b.y + sin(ang) * rad, H * 0.14, H * 0.14, k)
		else:
			g.vis = false
	var loss := 1920.0
	_troops(ENEMY_TROOPS - loss if t >= RAIL_FIRE else float(ENEMY_TROOPS), loss, t, RAIL_FIRE, b.x - 0.05, b.y - 0.08)


# 2x Stars: a payout, and then the same payout doubled.
const STAMP_T := 1.3
const TWINKLE_AT := [Vector2(0.12, 0.2), Vector2(0.46, 0.14), Vector2(0.66, 0.82), Vector2(0.9, 0.62), Vector2(0.36, 0.86)]

func _build_stars2x() -> void:
	var fs := clampf(H * 0.22, 12.0 * u, 24.0 * u)
	if _map_ground(null):
		# the player's land after a match, dimmed under the payout
		p.ground = _rect("Dim", Color8(24, 14, 2), 6, 0.42)
	else:
		p.ground = _rect("Ground", WHITE, 5)
		p.ground.grad = [Color8(104, 66, 12), Color8(36, 22, 4)]
	p.ground.x = -M; p.ground.y = -M; p.ground.w = W + 2.0 * M; p.ground.h = H + 2.0 * M
	var star := tex("res://assets/rw/arsenal/ui/star.png")
	p.halo = _fx("Halo", "glow", 8, GOLD)
	p.star = _img("Star", star, 9, GOLD)
	p.pay = _text("Pay", "+1,440", fs, Color8(255, 220, 110), 11)
	p.label = _text("Label", "MATCH PAYOUT", fs * 0.45, WHITE, 11, true)
	p.stamp = _text("Stamp", "2X", fs * 1.25, Color8(255, 255, 255), 14)
	p.stamp_ring = _fx("StampRing", "ring", 13, GOLD)
	p.twinkles = []
	p.sparks = []
	for i in range(1, 6):
		p.twinkles.append(_fx("Twinkle%d" % i, "spark", 7, Color8(255, 230, 150)))
	for i in range(1, 9):
		p.sparks.append(_img("Spark%d" % i, star, 12, Color8(255, 225, 120)))
	_at(p.label, 0.5, 0.78)


func _step_stars2x(t: float) -> void:
	var sd := H * 0.42
	_show(p.star, 0.27, 0.45, sd, sd)
	p.star.rot = sin(t * 2.0) * 6.0
	var hp := 1.0 + 0.08 * sin(t * 3.2)
	_show(p.halo, 0.27, 0.45, sd * 2.2 * hp, sd * 2.2 * hp, 0.35)
	for j in 5:
		var g: Dictionary = p.twinkles[j]
		var k := fmod_pos(t * 0.8 + (j + 1) * 0.37, 1.0)
		var v := sin(k * PI)
		var at: Vector2 = TWINKLE_AT[j]
		_show(g, at.x, at.y, H * 0.16 * v, H * 0.16 * v, 1.0 - v)
		g.rot = k * 90.0
	var count := ramp(t, STAMP_T + 0.15, STAMP_T + 0.75)
	var n := int(floorf((1440.0 + 1440.0 * count) / 5.0 + 0.5)) * 5
	var s := str(n)
	p.pay.text = "+" + (s.substr(0, s.length() - 3) + "," + s.substr(s.length() - 3) if s.length() > 3 else s)
	_at(p.pay, 0.6, 0.45)
	fade(p.pay, 1.0 - ramp(t, 0.1, 0.4))
	p.pay.scale = 1.0 + 0.15 * sin(PI * count)
	var k := (t - STAMP_T) / 0.25
	p.stamp.vis = k >= 0.0
	if k >= 0.0:
		p.stamp.scale = lerpf(2.4, 1.0, 1.0 - pow(1.0 - k, 3.0)) if k < 1.0 else 1.0
		fade(p.stamp, ramp(t, loop - 0.4, loop))
		_at(p.stamp, 0.84, 0.3)
		p.stamp.rot = -12.0
	_kick(t, STAMP_T + 0.2, 3.0, 0.3)
	var rk := (t - STAMP_T - 0.2) / 0.5
	if rk >= 0.0 and rk < 1.0:
		var d := H * (0.3 + 0.9 * rk)
		_show(p.stamp_ring, 0.84, 0.3, d, d, rk)
	else:
		p.stamp_ring.vis = false
	var ns: int = p.sparks.size()
	for j in ns:
		var sp: Dictionary = p.sparks[j]
		var a := float(j + 1) / ns * PI * 2.0
		var sk := (t - STAMP_T - 0.15) / 0.7
		if sk >= 0.0 and sk <= 1.0:
			var r := 0.1 + 0.3 * (1.0 - pow(1.0 - sk, 2.0))
			_show(sp, 0.84 + cos(a) * r * H / W * 1.4, 0.3 + sin(a) * r, H * 0.12, H * 0.12, sk)
			sp.rot = sk * 120.0
		else:
			sp.vis = false


# Rapid Reload: two silos side by side; the one with Rapid Reload fires twice for the other's once.
const RELOAD_X := 0.3
const RELOAD_HIT := 0.86
const RELOAD_FLY := 0.55

func _build_reload2x() -> void:
	_land(0.68, THEIRS)
	var d := clampf(H * 0.26, 14.0 * u, 30.0 * u)
	var fs := clampf(H * 0.1, 8.0 * u, 12.0 * u)
	p.rows = []
	var rows := [{"y": 0.36, "label": "NORMAL", "period": 2.8}, {"y": 0.78, "label": "RAPID", "period": 1.4}]
	for j in rows.size():
		var i := j + 1
		var row: Dictionary = rows[j]
		var silo := _plate("Silo%d" % i, SILO_COL, false, dark(MINE, 0.3), d)
		_at(silo, RELOAD_X, row.y)
		var bar_bg := _rect("Bar%d" % i, INK, 9, 0.35)
		bar_bg.round = true
		bar_bg.ay = 0.5
		bar_bg.x = (RELOAD_X + 0.08) * W
		bar_bg.y = row.y * H
		bar_bg.w = 0.24 * W
		bar_bg.h = maxf(4.0, H * 0.1)
		var fill := _rect("Fill%d" % i, Color8(255, 120, 200) if i == 2 else Color8(200, 200, 210), 10)
		fill.round = true
		fill.ay = 0.5
		fill.x = bar_bg.x
		fill.y = bar_bg.y
		fill.h = bar_bg.h
		fill.full_w = bar_bg.w
		var label := _text("Label%d" % i, row.label, fs, Color8(255, 170, 225) if i == 2 else WHITE, 11, true)
		_at(label, RELOAD_X + 0.2, row.y - 0.15)
		p.rows.append({
			"y": row.y, "period": row.period, "fill": fill,
			"shot": _fx("Shot%d" % i, "warhead", 13),
			"trail": _trail("Trail%d" % i, 4),
			"puff": _fx("Puff%d" % i, "smoke", 8),
			"boom": _boom("Hit%d" % i),
		})


func _step_reload2x(t: float) -> void:
	for r in p.rows:
		var period: float = r.period
		var into := fmod_pos(t + 0.6, period)
		var fill: Dictionary = r.fill
		fill.w = fill.full_w * into / period
		fill.vis = fill.w > 0.5
		var fired := t + 0.6 >= period
		var a := Vector2(RELOAD_X, r.y)
		var b := Vector2(RELOAD_HIT, r.y)
		var fs := into / RELOAD_FLY
		if fired and fs < 1.0:
			var xyh := _arc(a, b, 0.05, fs)
			_show(r.shot, xyh[0], xyh[1], H * 0.17, H * 0.17)
			r.shot.rot = xyh[2]
		else:
			r.shot.vis = false
		var t0 := t - into
		_trail_at(r.trail, func(q: float) -> Array: return _arc(a, b, 0.05, q), t0, t0 + RELOAD_FLY, t if fired else -1.0, H * 0.1, 0.5)
		_puff_at(r.puff, RELOAD_X, r.y, H * 0.22, into if fired else -1.0, 0.6)
		_boom_at(r.boom, RELOAD_HIT, r.y, H * 0.13, into - RELOAD_FLY if fired else -1.0, 0.6, t)
		if fired:
			_kick(into, RELOAD_FLY, 1.5, 0.25)


# EMP (port's own): the missile (a realistic render, not the EMP icon) lands on a SAM, a silo and an airfield. A cyan pulse, no fireball and
# no troops lost; the three flicker, go dark under an OFFLINE bar for the 30 s, then flicker back on.
const EMP_FLY := 0.35
const EMP_HIT := 1.45
const EMP_BACK := 3.9
const EMP_STRUCTS := [{"col": 4, "at": Vector2(0.58, 0.57)}, {"col": 5, "at": Vector2(0.86, 0.57)}, {"col": 7, "at": Vector2(0.72, 0.5)}]

func _build_emp() -> void:
	_land(0.4, THEIRS)
	_nation(0.72, 0.72, 0.8)
	p.target = Vector2(0.72, 0.58)
	p.silo = _plate("Silo", SILO_COL, false, dark(MINE, 0.3), _plate_d())
	_at(p.silo, 0.15, 0.7)
	p.launch = [_fx("Launch1", "smoke", 8), _fx("Launch2", "smoke", 8)]
	p.reticle = _fx("Reticle", "reticle", 12, CYAN)
	p.trail = _trail("Trail", 10, CYAN)
	p.missile = _img("Missile", tex("res://assets/rw/arsenal/renders/mega.png"), 13)  # a realistic missile render, only in this animation (owner 2026-12-09; the EMP icon is for the hotbar and card)
	p.flash = _fx("Flash", "glow", 15, CYAN)
	p.rings = []
	for i in range(1, 4):
		p.rings.append(_fx("Pulse%d" % i, "ring", 17, CYAN))
	p.white = _rect("Flash", CYAN, 21, 1.0)
	p.white.x = -M; p.white.y = -M; p.white.w = W + 2.0 * M; p.white.h = H + 2.0 * M
	p.targets = []
	var d := _plate_d()
	for j in EMP_STRUCTS.size():
		var st: Dictionary = EMP_STRUCTS[j]
		var pl := _plate("Struct%d" % (j + 1), int(st.col), false, dark(p.theirs_col, 0.3), d)
		_at(pl, st.at.x, st.at.y)
		p.targets.append({"plate": pl, "spark": _fx("Spark%d" % (j + 1), "spark", 18, CYAN), "at": st.at})
	var fs := clampf(H * 0.1, 8.0 * u, 12.0 * u)
	p.off_label = _text("Offline", "OFFLINE 30s", fs, CYAN, 23, true)
	_at(p.off_label, 0.72, 0.37)
	p.off_bg = _rect("BarBg", INK, 9, 0.35)
	p.off_bg.round = true
	p.off_bg.ay = 0.5
	p.off_bg.w = 0.22 * W
	p.off_bg.h = maxf(4.0, H * 0.06)
	p.off_bg.x = 0.72 * W - p.off_bg.w * 0.5
	p.off_bg.y = 0.42 * H
	p.off_fill = _rect("BarFill", CYAN, 10)
	p.off_fill.round = true
	p.off_fill.ay = 0.5
	p.off_fill.x = p.off_bg.x
	p.off_fill.y = p.off_bg.y
	p.off_fill.h = p.off_bg.h
	p.off_fill.full_w = p.off_bg.w


## How much power the hit structures have at `t`: 1 on, 0 off; a flicker for 0.45 s after the hit and as they reboot.
func _emp_power(t: float) -> float:
	var since := t - EMP_HIT
	if since < 0.0:
		return 1.0
	if since < 0.45:
		return 1.0 if fmod_pos(since * 14.0, 1.0) < 0.35 else 0.0
	if t < EMP_BACK:
		return 0.0
	if t < EMP_BACK + 0.5:
		return 1.0 if fmod_pos((t - EMP_BACK) * 12.0, 1.0) < 0.6 else 0.0
	return 1.0


func _step_emp(t: float) -> void:
	var a := Vector2(0.15, 0.62)
	var b: Vector2 = p.target
	var lift := 0.46
	var path := func(s: float) -> Array: return _arc(a, b, lift, s)
	for i in range(1, 3):
		_puff_at(p.launch[i - 1], 0.15 + (i - 1.5) * 0.05, 0.7, H * 0.26, t - EMP_FLY + 0.05 * i, 1.0)
	var s := (t - EMP_FLY) / (EMP_HIT - EMP_FLY)
	if s > 0.0 and s < 1.0:
		var xyh := _arc(a, b, lift, s)
		var md := H * 0.3 * (1.0 + 0.2 * sin(PI * s))
		_show(p.missile, xyh[0], xyh[1], md * 0.64, md)  # the render is 250 x 390
		p.missile.rot = xyh[2] + 90.0 - 12.0  # its nose leans about 12 degrees right
	else:
		p.missile.vis = false
	_trail_at(p.trail, path, EMP_FLY, EMP_HIT, t, H * 0.2, 1.0)
	if t > 0.15 and t < EMP_HIT:
		var pulse := 1.0 + 0.1 * sin(t * 14.0)
		_show(p.reticle, b.x, b.y, H * 0.5 * pulse, H * 0.5 * pulse, 0.1)
		p.reticle.rot = t * 40.0
	else:
		p.reticle.vis = false
	var since := t - EMP_HIT
	# the pulse: a short wash of cyan, a glow and three rings going out (nothing burns)
	p.white.a = 0.55 + 0.45 * (since / 0.25) if since >= 0.0 and since < 0.25 else 1.0
	if since >= 0.0 and since < 0.4:
		_show(p.flash, b.x, b.y, H * (0.8 + 1.4 * since / 0.4), -1.0, 0.1 + 0.9 * since / 0.4)
	else:
		p.flash.vis = false
	for j in 3:
		var g: Dictionary = p.rings[j]
		var k := (since - 0.18 * j) / 0.9
		if k >= 0.0 and k < 1.0:
			var dd := H * (0.3 + 2.2 * (1.0 - pow(1.0 - k, 2.0)))
			_show(g, b.x, b.y, dd, dd, 0.1 + 0.9 * k)
		else:
			g.vis = false
	_kick(t, EMP_HIT, 2.5, 0.35)
	# the structures: normal, a flicker, dark, a flicker back
	var power := _emp_power(t)
	var normal: Color = dark(p.theirs_col, 0.3)
	var off := Color8(38, 42, 54)
	var live := since >= 0.0 and t < EMP_BACK + 0.5
	for j in p.targets.size():
		var tg: Dictionary = p.targets[j]
		var pl: Dictionary = tg.plate
		pl.col = off.lerp(normal, power)
		pl.a = 0.35 * (1.0 - power)
		var sp: Dictionary = tg.spark
		if live and fmod_pos(t * 9.0 + j * 0.37, 1.0) < 0.4 and (power < 1.0 or t < EMP_BACK):
			var at: Vector2 = tg.at
			_show(sp, at.x + 0.03 * sin(t * 53.0 + j), at.y + 0.04 * cos(t * 41.0 + j), H * 0.16, H * 0.16, 0.2)
			sp.rot = t * 220.0 + j * 60.0
		else:
			sp.vis = false
	# OFFLINE 30s and its bar draining while they are down
	var lab: Dictionary = p.off_label
	var on_k := ramp(t, EMP_HIT + 0.3, EMP_HIT + 0.6) * (1.0 - ramp(t, EMP_BACK, EMP_BACK + 0.4))
	lab.vis = on_k > 0.0
	fade(lab, 1.0 - on_k)
	p.off_bg.vis = lab.vis
	p.off_bg.a = 1.0 - 0.65 * on_k
	var fillk := 1.0 - clamp01((t - EMP_HIT) / (EMP_BACK - EMP_HIT))
	p.off_fill.vis = lab.vis
	p.off_fill.a = 1.0 - on_k
	p.off_fill.w = p.off_fill.full_w * fillk
	_troops(float(ENEMY_TROOPS))
