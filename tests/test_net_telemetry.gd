# The game server's telemetry line (net/mp_node.gd _telemetry) with stand-in main and host objects.
#   godot --headless --path . -s res://tests/test_net_telemetry.gd
extends SceneTree

const Node_ = preload("res://net/mp_node.gd")
const Transport = preload("res://net/transport.gd")
var fails := 0

class FakeHost:
	extends RefCounted
	var skipped_closed := 2
	var held_ticks := 0
	var desync_reports := 0
	var humans := 3
	func human_count() -> int:
		return humans

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var n = Node_.new()
	var g := {"prof": {"atk": 0, "ai": 0, "eco": 0}, "ticks_done": 0, "state": "play"}
	n.g = g
	n.role = "server"
	n.transport = Transport.new()
	n.host = FakeHost.new()
	n.tele_secs = 0.2
	_ok(n._telemetry() == "", "first call only opens the window")
	# 0.25 s later: 3 ticks, 9 ms of sim in total, 4000 bytes in 8 packets, 1 drop
	OS.delay_msec(260)
	g.prof.atk = 5000
	g.prof.ai = 3000
	g.prof.eco = 1000
	g.ticks_done = 3
	n.transport.sent_bytes = 4000
	n.transport.sent_packets = 8
	n.transport.dropped_sends = 1
	n.server_peers = {7: true, 8: true}
	var line: String = n._telemetry()
	print(line)
	_ok(line.begins_with("MPSERVER telemetry "), "a line comes when the window ends")
	_ok(line.contains("peers=2 humans=3") and line.contains("state=play"), "peers, humans and state are in it")
	_ok(line.contains("tick_ms=3.0") and line.contains("frame_sim_max_ms=9.0"), "sim ms per tick (9 ms / 3 ticks) and the worst frame")
	_ok(line.contains("tx_b/tick=1333") and line.contains("drops=1") and line.contains("skipped=2"), "bytes per tick, drops and skipped peers")
	# the next window starts from the new totals
	OS.delay_msec(260)
	g.ticks_done = 5
	var line2: String = n._telemetry()
	_ok(line2.contains("drops=0") and line2.contains("skipped=0") and line2.contains("tx_b/tick=0"), "counters are per window")
	# nobody connected: quiet, one line after TELE_IDLE_EVERY windows
	n.server_peers = {}
	var lines := 0
	for _i in Node_.TELE_IDLE_EVERY + 1:
		OS.delay_msec(230)
		if n._telemetry() != "":
			lines += 1
	_ok(lines == 1, "an idle server prints once per %d windows (%d lines in %d)" % [Node_.TELE_IDLE_EVERY, lines, Node_.TELE_IDLE_EVERY + 1])
	n.transport.close()
	n.free()
	print("NET_TELEMETRY_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(fails)
