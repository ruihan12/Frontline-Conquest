# Leaving a match closes its connection, so the server frees the seat (over a real local WebSocket).
#   godot --headless --path . -s res://tests/test_leave_socket.gd
extends SceneTree

const TransportC = preload("res://net/transport.gd")
const PORT := 18555
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async()
	var m = hs.m
	var server = TransportC.new()
	var open := {}
	var seen := [0]
	server.peer_connected.connect(func(id: int) -> void:
		open[id] = true
		seen[0] += 1)
	server.peer_disconnected.connect(func(id: int) -> void: open.erase(id))
	_ok(server.listen_ws(PORT, "127.0.0.1") == OK, "a server is listening")
	var wait := func(done: Callable) -> void:
		var end := Time.get_ticks_msec() + 6000
		while not done.call() and Time.get_ticks_msec() < end:
			server.poll()
			await process_frame
	for round in 3:
		m.net_join("ws://127.0.0.1:%d" % PORT, "Alice")
		await wait.call(func() -> bool: return seen[0] == round + 1)
		_ok(seen[0] == round + 1, "join %d: connected" % (round + 1))
		m.net_remote = true  # (as once the match's hello arrived)
		m._to_menu()
		await wait.call(func() -> bool: return open.is_empty())
		_ok(open.is_empty(), "leave %d: the server saw it go (open connections: %d)" % [round + 1, open.size()])
	server.close()
	print("LEAVE_SOCKET_TEST ", "PASS" if fails == 0 else "FAIL", " fails=%d" % fails)
	quit(0 if fails == 0 else 1)
