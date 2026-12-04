# The online delay readout's numbers (net/net_meter.gd).   godot --headless --path . -s res://tests/test_net_meter.gd
extends SceneTree

var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var meter = load("res://net/net_meter.gd").new()
	meter.order(1, true, 100, 1000)
	meter.mine(0, 100, 1050)
	_ok(meter.order_ms < 0 and meter.land_ms < 0, "nothing measured before the server answers")
	meter.mine(1, 100, 1120)
	_ok(meter.order_ms == 120, "order to server answer: 120 ms (got %d)" % meter.order_ms)
	meter.mine(1, 130, 3400)
	_ok(meter.land_ms == 2400, "attack to land growing: 2400 ms (got %d)" % meter.land_ms)
	for i in 21:  # ticks arriving on time, 10 a second
		meter.tick(i, 5000 + i * 100)
	_ok(meter.behind_ms(7000) == 0 and meter.gap_ms == 100, "on time: not behind, gap 100 ms")
	meter.tick(21, 10100)  # three seconds late
	_ok(meter.behind_ms(10100) == 3000 and meter.gap_ms == 3100, "late updates: 3000 ms behind (got %d, gap %d)" % [meter.behind_ms(10100), meter.gap_ms])
	_ok(meter.rate(10100) >= 0 and meter.line(10100, "gpu 0", 60).contains("order 120 ms"), "the readout line")
	meter.poll_sample(1500, 3100, 12, 24, 1)
	meter.poll_sample(100, 500, 2, 0, 1)
	_ok(meter.poll_line().contains("read 1.5 ms, apply + ACK 3.1 ms, 12 packets | sending 24 B, 1 drops"), "poll diagnostics retain the peak for the reporting window")
	_ok(meter.poll_line().contains("0 packets"), "the next reporting window starts empty")
	meter.reset()
	_ok(meter.order_ms < 0 and meter.behind_ms(10100) == 0, "a new match starts clean")
	print("NET_METER_TEST ", "PASS" if fails == 0 else "FAIL", " fails=%d" % fails)
	quit(0 if fails == 0 else 1)
