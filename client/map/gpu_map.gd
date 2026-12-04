# The territory drawn on the GPU (quality >= 2, the upstream look): MapSurface's colour rules run in a shader
# instead of GDScript painting tile by tile (game/map.gd _paint_one, Image.set_pixel).
# The map is cut into blocks of up to BW x BH tiles. Each block keeps three textures with an APRON of 2 tiles
# around it (the shader looks at a tile's neighbours, and the box filter at the colour of the tile next door):
#   owner    owner_map's own int32 bytes as RGBA8 (R + G*256 + B*65536, A >= 128 = negative), row slices of the
#            map, no per-tile work; off the map: OFF_MAP;
#   fallout  g.fallout bytes as R8;
#   terrain  g.base_col as RGBA8 (static per map).
# A changed tile only marks its block (and a neighbour block when it is inside the neighbour's apron); a frame
# uploads dirty blocks round robin (main.gd). Shared textures: the palette (RGBAF, x = owner, y = PAL_*), the
# alliance matrix (R8, N x N), the skins' masks (R8 atlas: every skin worn, stacked; the palette's PAL_SKIN row
# says where each owner's is, as upstream MapSurface loads every owner's skin) and sin/cos tables for the fallout
# ground's noise.
# The CPU path (MapSurface.tile_color + chunk images) stays for quality < 2 and the --cpumap user arg.
class_name GpuMap
extends RefCounted

## block size in tiles (tools/paint_bench.gd --block=WxH tries others)
var BW := 256
var BH := 64
const APRON := 2
const OFF_MAP := -3
## palette rows (MapSurface._palette keys)
const PAL_KEYS := ["fill", "fill_hi", "border", "border_hi", "border_ally", "border_ally_hi", "fill2", "fill2_hi"]
## the palette row after PAL_KEYS: an owner's skin as (atlas row y0, mask w, mask h, scale); w = 0: none
const PAL_SKIN := 8
const NOISE_W := 1024

const LITE_FRAGMENT := """
void fragment() {
	vec2 p = UV * vec2(textureSize(TEXTURE, 0));
	COLOR = vec4(tile_col(ivec2(floor(p))), 1.0);
}
"""

const SHADER := """
shader_type canvas_item;
render_mode unshaded;
uniform sampler2D own_tex : filter_nearest;
uniform sampler2D ter_tex : filter_nearest;
uniform sampler2D fal_tex : filter_nearest;
uniform sampler2D pal_tex : filter_nearest;
uniform sampler2D ally_tex : filter_nearest;
uniform sampler2D skin_tex : filter_nearest;
uniform sampler2D fn_tex : filter_nearest;
uniform ivec2 origin = ivec2(0);
uniform ivec2 map_size = ivec2(1);
uniform int hover = 0;
uniform bool hover_fill = false;
uniform int pal_n = 0;
uniform int ally_n = 0;
uniform float sec_alpha = 0.745098;
uniform float q_bias = 0.5;

int own_at(ivec2 c) {
	ivec4 b = ivec4(round(texelFetch(own_tex, c, 0) * 255.0));
	int r = b.x + b.y * 256 + b.z * 65536;
	return b.w >= 128 ? r - 16777216 : r;
}
vec3 pal(int o, int k) { return texelFetch(pal_tex, ivec2(o, k), 0).rgb; }
bool ally(int o, int n) { return n > 0 && n != o && n < ally_n && texelFetch(ally_tex, ivec2(n, o), 0).r > 0.5; }
// MapSurface: (0.05, 0.55, 0.07) + fract(sin(x * 12.9898 + y * 78.233) * 43758.5453) * 0.05, the sine from tables
// made in double precision (sin(a + b) = sin a cos b + cos a sin b)
vec3 fallout_col(ivec2 a) {
	vec4 tx = texelFetch(fn_tex, ivec2(a.x % 1024, a.x / 1024), 0);
	vec4 ty = texelFetch(fn_tex, ivec2(a.y % 1024, a.y / 1024), 0);
	float hs = (tx.x * ty.w + tx.y * ty.z) * 43758.5453;
	float h = (hs - floor(hs)) * 0.05;
	return vec3(0.05 + h, 0.55 + h, 0.07 + h);
}
// the 8-bit texel the CPU path stores (Image.set_pixel truncates)
vec3 q8(vec3 c) { return floor(clamp(c, 0.0, 1.0) * 255.0 + q_bias) / 255.0; }
vec3 tile_col(ivec2 c) {
	ivec2 a = clamp(origin + c, ivec2(0), map_size - ivec2(1));
	c = a - origin;
	int o = own_at(c);
	vec3 tc = texelFetch(ter_tex, c, 0).rgb;
	if (o != -1 && texelFetch(fal_tex, c, 0).r > 0.002) return q8(fallout_col(a));
	if (o <= 0 || o >= pal_n) return tc;
	int nw = own_at(c + ivec2(-1, 0));
	int ne = own_at(c + ivec2(1, 0));
	int nn = own_at(c + ivec2(0, -1));
	int ns = own_at(c + ivec2(0, 1));
	bool hl = o == hover;
	bool border = nw != o || ne != o || nn != o || ns != o;
	if (!border && hl) {
		border = own_at(c + ivec2(-1, -1)) != o || own_at(c + ivec2(1, -1)) != o
			|| own_at(c + ivec2(-1, 1)) != o || own_at(c + ivec2(1, 1)) != o;
	}
	if (border) {
		bool al = ally(o, nw) || ally(o, ne) || ally(o, nn) || ally(o, ns);
		return q8(pal(o, al ? (hl ? 5 : 4) : (hl ? 3 : 2)));
	}
	bool hf = hl && hover_fill;
	ivec4 sk = ivec4(round(texelFetch(pal_tex, ivec2(o, 8), 0)));
	if (sk.y > 0) {
		ivec2 m = ivec2((a.x >> sk.w) % sk.y, sk.x + (a.y >> sk.w) % sk.z);
		if (texelFetch(skin_tex, m, 0).r > 0.002) return q8(mix(tc, pal(o, hf ? 7 : 6), sec_alpha));
	}
	return q8(mix(tc, pal(o, hf ? 1 : 0), 150.0 / 255.0));
}
void fragment() {
	ivec2 sz = textureSize(TEXTURE, 0);
	vec2 p = UV * vec2(sz);
	// the map shader's box filter (game/state.gd MAP_SHADER): each screen pixel averages the tiles it covers
	vec2 fw = max(fwidth(p), vec2(1e-4));
	if (fw.x <= 1.0 && fw.y <= 1.0) {
		vec2 lo = p - 0.5 * fw, hi = p + 0.5 * fw;
		ivec2 c0 = ivec2(floor(lo)), c1 = ivec2(floor(hi));
		float wx = (c1.x == c0.x) ? 1.0 : clamp((float(c0.x + 1) - lo.x) / fw.x, 0.0, 1.0);
		float wy = (c1.y == c0.y) ? 1.0 : clamp((float(c0.y + 1) - lo.y) / fw.y, 0.0, 1.0);
		vec3 a00 = tile_col(c0);
		vec3 a10 = (c1.x != c0.x) ? tile_col(ivec2(c1.x, c0.y)) : a00;
		vec3 a01 = (c1.y != c0.y) ? tile_col(ivec2(c0.x, c1.y)) : a00;
		vec3 a11 = (c1.y != c0.y) ? ((c1.x != c0.x) ? tile_col(c1) : a01) : a10;
		vec3 r0 = mix(a10, a00, wx);
		vec3 r1 = mix(a11, a01, wx);
		COLOR = vec4(mix(r1, r0, wy), 1.0);
	} else {
		COLOR = vec4(tile_col(ivec2(floor(p))), 1.0);
	}
}
"""

var g  # main.gd
var root: Node2D
var shader: Shader
## per block: {x0, y0, w, h, sp, mat, own_img, own_tex, fal_img, fal_tex, ter_tex}
var blocks: Array = []
var cols := 0
var rows := 0
var dirty := PackedByteArray()
var _cursor := 0
var built_w := 0
var built_h := 0
var _pal_tex: ImageTexture
var _pal_img: Image
var _pal_sig := PackedFloat32Array()
var _pal_n := 0
var _ally_tex: ImageTexture
var _ally_n := 0
var ally_dirty := true
var _ally_sig := -1
var pal_dirty := true
var _skin_tex: ImageTexture
var _fn_tex: ImageTexture
var _skin_sig := ""  # "owner:skin," of every owner wearing one, as built
## atlas row of each skin in the atlas (tests)
var skin_rows := {}
var _hover := 0
var _hover_fill := false
var _check_t := 0.0
## uploads done (profiling / tests)
var uploads := 0


func _init(main) -> void:
	g = main
	shader = Shader.new()
	var lite := "--litemap" in OS.get_cmdline_user_args()
	if OS.has_feature("web"):
		lite = lite or bool(JavaScriptBridge.eval("new URLSearchParams(location.search).get('litemap') === '1'", true))
	set_lite(lite)


func set_lite(enabled: bool) -> void:
	# Share every tile-color rule. Only the final screen-pixel sampling differs.
	shader.code = SHADER.substr(0, SHADER.find("void fragment()")) + LITE_FRAGMENT if enabled else SHADER


func active() -> bool:
	return not blocks.is_empty()


## The block sprites for the current map size (a parent node under the map's camera).
func build(parent: Node) -> void:
	free_blocks()
	var W: int = g.W
	var H: int = g.H
	if W < 1 or H < 1:
		return
	root = Node2D.new()
	root.name = "GpuMap"
	parent.add_child(root)
	parent.move_child(root, 0)
	cols = ceili(float(W) / BW)
	rows = ceili(float(H) / BH)
	_make_noise_tables(maxi(W, H))
	if _pal_tex == null: _pal_tex = ImageTexture.create_from_image(Image.create(1, PAL_SKIN + 1, false, Image.FORMAT_RGBAF))
	if _ally_tex == null: _ally_tex = ImageTexture.create_from_image(Image.create(1, 1, false, Image.FORMAT_R8))
	if _skin_tex == null: _skin_tex = ImageTexture.create_from_image(Image.create(1, 1, false, Image.FORMAT_R8))
	for by in rows:
		for bx in cols:
			var x0 := bx * BW
			var y0 := by * BH
			var bw := mini(BW, W - x0)
			var bh := mini(BH, H - y0)
			var tw := bw + 2 * APRON
			var th := bh + 2 * APRON
			var oimg := Image.create(tw, th, false, Image.FORMAT_RGBA8)
			var otex := ImageTexture.create_from_image(oimg)
			var fimg := Image.create(tw, th, false, Image.FORMAT_R8)
			var ftex := ImageTexture.create_from_image(fimg)
			var ttex := ImageTexture.create_from_image(Image.create(tw, th, false, Image.FORMAT_RGBA8))
			var mat := ShaderMaterial.new()
			mat.shader = shader
			mat.set_shader_parameter("own_tex", otex)
			mat.set_shader_parameter("ter_tex", ttex)
			mat.set_shader_parameter("fal_tex", ftex)
			mat.set_shader_parameter("origin", Vector2i(x0 - APRON, y0 - APRON))
			mat.set_shader_parameter("map_size", Vector2i(W, H))
			var sp := Sprite2D.new()
			sp.texture = otex
			sp.centered = false
			sp.region_enabled = true
			sp.region_rect = Rect2(APRON, APRON, bw, bh)
			sp.scale = Vector2(g.TS, g.TS)
			sp.position = Vector2(x0, y0) * g.TS
			sp.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
			sp.material = mat
			root.add_child(sp)
			blocks.append({"x0": x0, "y0": y0, "w": bw, "h": bh, "sp": sp, "mat": mat, "own_img": oimg, "own_tex": otex,
				"fal_img": fimg, "fal_tex": ftex, "ter_tex": ttex})
	dirty.resize(blocks.size())
	dirty.fill(1)
	built_w = W
	built_h = H
	pal_dirty = true
	ally_dirty = true
	_apply_shared()


func free_blocks() -> void:
	if root != null and is_instance_valid(root):
		root.get_parent().remove_child(root)
		root.queue_free()
	root = null
	blocks.clear()
	dirty = PackedByteArray()
	built_w = 0
	built_h = 0


func set_visible(on: bool) -> void:
	if root != null and is_instance_valid(root):
		root.visible = on


## sin / cos of x * 12.9898 and y * 78.233 (MapSurface's fallout noise) for 0..n-1, in double precision.
func _make_noise_tables(n: int) -> void:
	var h := ceili(float(n) / NOISE_W)
	var img := Image.create(NOISE_W, maxi(h, 1), false, Image.FORMAT_RGBAF)
	for k in n:
		var ax := k * 12.9898
		var ay := k * 78.233
		img.set_pixel(k % NOISE_W, k / NOISE_W, Color(sin(ax), cos(ax), sin(ay), cos(ay)))
	_fn_tex = ImageTexture.create_from_image(img)


## The terrain of every block from g.base_col (a new map, a quality change), and every block marked dirty.
func upload_terrain() -> void:
	if blocks.is_empty():
		return
	var W: int = g.W
	var H: int = g.H
	var bc: PackedColorArray = g.base_col
	if bc.size() != W * H:
		return
	var full := Image.create_from_data(W, H, false, Image.FORMAT_RGBAF, bc.to_byte_array())
	full.convert(Image.FORMAT_RGBA8)
	for b in blocks:
		var tw: int = int(b.w) + 2 * APRON
		var th: int = int(b.h) + 2 * APRON
		var img := Image.create(tw, th, false, Image.FORMAT_RGBA8)
		var sx: int = int(b.x0) - APRON
		var sy: int = int(b.y0) - APRON
		var cx0 := maxi(sx, 0)
		var cy0 := maxi(sy, 0)
		var cx1 := mini(sx + tw, W)
		var cy1 := mini(sy + th, H)
		img.blit_rect(full, Rect2i(cx0, cy0, cx1 - cx0, cy1 - cy0), Vector2i(cx0 - sx, cy0 - sy))
		(b.ter_tex as ImageTexture).update(img)
	dirty.fill(1)


## Tile i changed (owner or fallout): its block, and the blocks whose apron holds it.
func mark(i: int) -> void:
	var W: int = g.W
	var x := i % W
	var y := i / W
	var bx := x / BW
	var by := y / BH
	var k := by * cols + bx
	dirty[k] = 1
	var lx := x - bx * BW
	var ly := y - by * BH
	if ly < APRON and by > 0:
		dirty[k - cols] = 1
		if lx < APRON and bx > 0: dirty[k - cols - 1] = 1
		elif lx >= BW - APRON and bx < cols - 1: dirty[k - cols + 1] = 1
	elif ly >= BH - APRON and by < rows - 1:
		dirty[k + cols] = 1
		if lx < APRON and bx > 0: dirty[k + cols - 1] = 1
		elif lx >= BW - APRON and bx < cols - 1: dirty[k + cols + 1] = 1
	if lx < APRON and bx > 0: dirty[k - 1] = 1
	elif lx >= BW - APRON and bx < cols - 1: dirty[k + 1] = 1


func mark_all() -> void:
	dirty.fill(1)


## Uploads up to `cap` dirty blocks (round robin). True when some are left.
func upload(cap: int) -> bool:
	var n := blocks.size()
	var up := 0
	for s in n:
		var k := (_cursor + s) % n
		if dirty[k] == 0:
			continue
		if up >= cap:
			_cursor = k
			return true
		dirty[k] = 0
		_upload_block(blocks[k])
		up += 1
	return false


func _upload_block(b: Dictionary) -> void:
	var W: int = g.W
	var H: int = g.H
	var om: PackedInt32Array = g.owner_map
	var fo: PackedByteArray = g.fallout
	var has_f := fo.size() == W * H
	var bw: int = b.w
	var tw := bw + 2 * APRON
	var th: int = int(b.h) + 2 * APRON
	var lx: int = int(b.x0) - APRON
	var rx := lx + tw
	var pl := maxi(0, -lx)
	var pr := maxi(0, rx - W)
	var own := PackedInt32Array()
	var fal := PackedByteArray()
	var pad_l := PackedInt32Array(); pad_l.resize(pl); pad_l.fill(OFF_MAP)
	var pad_r := PackedInt32Array(); pad_r.resize(pr); pad_r.fill(OFF_MAP)
	var off_row := PackedInt32Array(); off_row.resize(tw); off_row.fill(OFF_MAP)
	var zl := PackedByteArray(); zl.resize(pl)
	var zr := PackedByteArray(); zr.resize(pr)
	var zrow := PackedByteArray(); zrow.resize(tw)
	var y0: int = int(b.y0) - APRON
	for yy in range(y0, y0 + th):
		if yy < 0 or yy >= H:
			own.append_array(off_row)
			fal.append_array(zrow)
			continue
		var r := yy * W
		if pl > 0: own.append_array(pad_l)
		own.append_array(om.slice(r + lx + pl, r + rx - pr))
		if pr > 0: own.append_array(pad_r)
		if has_f:
			if pl > 0: fal.append_array(zl)
			fal.append_array(fo.slice(r + lx + pl, r + rx - pr))
			if pr > 0: fal.append_array(zr)
	var oimg: Image = b.own_img
	oimg.set_data(tw, th, false, Image.FORMAT_RGBA8, own.to_byte_array())
	(b.own_tex as ImageTexture).update(oimg)
	if has_f:
		var fimg: Image = b.fal_img
		fimg.set_data(tw, th, false, Image.FORMAT_R8, fal)
		(b.fal_tex as ImageTexture).update(fimg)
	uploads += 1


# ---------------------------------------------------------------------------------------------
# Shared state: palette, alliances, skin, hover
# ---------------------------------------------------------------------------------------------

func set_hover(owner: int, fill: bool) -> void:
	_hover = owner
	_hover_fill = fill
	for b in blocks:
		var m: ShaderMaterial = b.mat
		m.set_shader_parameter("hover", owner)
		m.set_shader_parameter("hover_fill", fill)


## Per frame: the palette, alliance matrix and skin follow the nations (a few checks a second).
func step(dt: float) -> void:
	if blocks.is_empty():
		return
	_check_t += dt
	if _check_t >= 0.25:
		_check_t = 0.0
		if _pal_changed(): pal_dirty = true
		if _ally_signature() != _ally_sig: ally_dirty = true
	if pal_dirty:
		pal_dirty = false
		_build_palette()
	if ally_dirty:
		ally_dirty = false
		_build_allies()


func _pal_changed() -> bool:
	var nats: Array = g.nations
	if nats.size() != _pal_n:
		return true
	for o in range(1, nats.size()):
		var c: Color = nats[o].color
		var k := o * 3
		if k + 2 >= _pal_sig.size() or _pal_sig[k] != c.r or _pal_sig[k + 1] != c.g or _pal_sig[k + 2] != c.b:
			return true
	return _skins_signature() != _skin_sig


## Who wears which skin ("owner:skin," for each owner wearing one).
func _skins_signature() -> String:
	var s := ""
	for o in range(1, g.nations.size()):
		var sid: String = g.skin_id_of(o)
		if sid != "":
			s += "%d:%s," % [o, sid]
	return s


func _build_palette() -> void:
	var nats: Array = g.nations
	var n := maxi(nats.size(), 1)
	var surf = g.surface
	_pal_img = Image.create(n, PAL_SKIN + 1, false, Image.FORMAT_RGBAF)
	_pal_sig.resize(n * 3)
	skin_rows = {}
	var masks: Array = []  # [w, h, bits] per skin in the atlas, in row order
	var atlas_w := 1
	var atlas_h := 0
	for o in range(1, nats.size()):
		var c: Color = nats[o].color
		_pal_sig[o * 3] = c.r; _pal_sig[o * 3 + 1] = c.g; _pal_sig[o * 3 + 2] = c.b
		var p: Dictionary = surf._palette(o)
		for k in PAL_KEYS.size():
			var key: String = PAL_KEYS[k]
			if p.has(key):
				_pal_img.set_pixel(o, k, p[key])
		if p.has("bits"):
			var sid := str(p.sid)
			if not skin_rows.has(sid):
				skin_rows[sid] = atlas_h
				masks.append([int(p.mw), int(p.mh), p.bits])
				atlas_w = maxi(atlas_w, int(p.mw))
				atlas_h += int(p.mh)
			_pal_img.set_pixel(o, PAL_SKIN, Color(float(skin_rows[sid]), float(p.mw), float(p.mh), float(p.sc)))
	var atlas := PackedByteArray()
	atlas.resize(atlas_w * maxi(atlas_h, 1))
	var y0 := 0
	for mk: Array in masks:
		var mw: int = mk[0]
		var bits: PackedByteArray = mk[2]
		for y in int(mk[1]):
			for x in mw:
				atlas[(y0 + y) * atlas_w + x] = bits[y * mw + x]
		y0 += int(mk[1])
	_skin_tex = ImageTexture.create_from_image(Image.create_from_data(atlas_w, maxi(atlas_h, 1), false, Image.FORMAT_R8, atlas))
	_skin_sig = _skins_signature()
	_pal_n = nats.size()
	_pal_tex = ImageTexture.create_from_image(_pal_img)
	_apply_shared()


## Pairs that count as allied for the border tint (diplomacy.gd allied(): alliances, and teammates in a team game).
func _ally_signature() -> int:
	var s: int = g.allies.size() * 7919 + g.nations.size()
	if g.team_mode:
		s += 1000003
		for id in range(1, g.nations.size()):
			if g.nations[id].get("left", false): s += id * 31
	return s


func _build_allies() -> void:
	var nats: Array = g.nations
	var n := maxi(nats.size(), 1)
	var m := PackedByteArray()
	m.resize(n * n)
	for key in g.allies:
		var a: int = int(key) / 4096
		var b: int = int(key) % 4096
		if a > 0 and b > 0 and a < n and b < n:
			m[a * n + b] = 255
			m[b * n + a] = 255
	if g.team_mode:
		var by_team := {}
		for id in range(1, nats.size()):
			var t: int = int(nats[id].get("team", 0))
			if t != 0 and not nats[id].get("left", false):
				if not by_team.has(t): by_team[t] = []
				by_team[t].append(id)
		for t in by_team:
			var ids: Array = by_team[t]
			for a in ids:
				for b in ids:
					if a != b: m[int(a) * n + int(b)] = 255
	_ally_n = n
	_ally_sig = _ally_signature()
	_ally_tex = ImageTexture.create_from_image(Image.create_from_data(n, n, false, Image.FORMAT_R8, m))
	_apply_shared()


func _apply_shared() -> void:
	for b in blocks:
		var mt: ShaderMaterial = b.mat
		mt.set_shader_parameter("pal_tex", _pal_tex)
		mt.set_shader_parameter("pal_n", _pal_n)
		mt.set_shader_parameter("ally_tex", _ally_tex)
		mt.set_shader_parameter("ally_n", _ally_n)
		mt.set_shader_parameter("skin_tex", _skin_tex)
		mt.set_shader_parameter("fn_tex", _fn_tex)
		mt.set_shader_parameter("hover", _hover)
		mt.set_shader_parameter("hover_fill", _hover_fill)
		mt.set_shader_parameter("sec_alpha", float(RWCosmetics.SECONDARY_ALPHA) / 255.0)


func clear() -> void:
	_hover = 0
	_hover_fill = false
	pal_dirty = true
	ally_dirty = true
	_pal_n = 0
	set_hover(0, false)
