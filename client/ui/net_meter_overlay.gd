# The delay readout's line at the bottom of the screen (net/net_meter.gd; only with ?netmeter=1 or --netmeter).
extends Label

var g
var _acc := 0.0
var _last := 0
var _stalls := []  # [at, frame time] of the last 10 s: a browser that stalls cannot answer the server either

func _init(main) -> void:
	g = main
	name = "NetMeter"
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_theme_font_size_override("font_size", 14)
	add_theme_color_override("font_color", Color(1, 1, 0.6))
	add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.9))
	add_theme_constant_override("shadow_offset_x", 1)
	add_theme_constant_override("shadow_offset_y", 1)
	set_anchors_and_offsets_preset(Control.PRESET_CENTER_LEFT)
	offset_left = 8.0
	z_index = 100

func _process(dt: float) -> void:
	var now := Time.get_ticks_msec()
	if _last > 0:
		_stalls.append([now, now - _last])
	_last = now
	while not _stalls.is_empty() and now - int(_stalls[0][0]) > 10000:
		_stalls.pop_front()
	_acc += dt
	if _acc < 0.5:
		return
	_acc = 0.0
	visible = g.net_remote and g.net_client != null
	if not visible:
		return
	var paint := ""
	if g.gpu_map != null and g.gpu_map.active():
		var n := 0
		for d in g.gpu_map.dirty:
			n += int(d != 0)
		paint = "gpu, %d blocks waiting" % n
	else:
		paint = "cpu, %d tiles waiting" % g._paint_pending_count()
	var worst := 0
	for e in _stalls:
		worst = maxi(worst, int(e[1]))
	text = g.net_client.meter.line(now, paint, Engine.get_frames_per_second()) + " | longest frame %d ms\n" % worst + g.net_client.meter.poll_line().trim_prefix(" | ")
