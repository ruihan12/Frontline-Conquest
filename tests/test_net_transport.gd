# Real WebSocket sockets in one process: the send guard drops packets to a peer that is closing, and counts them.
#   godot --headless --path . -s res://tests/test_net_transport.gd
extends SceneTree

const Transport = preload("res://net/transport.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _pump(srv, cli, secs: float, until: Callable) -> void:
	var t := 0.0
	while t < secs and not until.call():
		srv.poll()
		if cli.peer != null:
			cli.poll()
		await create_timer(0.02).timeout
		t += 0.02

func _init() -> void:
	var srv = Transport.new()
	var cli = Transport.new()
	var port := 18971
	_ok(srv.listen_ws(port, "127.0.0.1") == OK, "server listens on %d" % port)
	var ids := []
	var got := []
	srv.peer_connected.connect(func(id: int) -> void: ids.append(id))
	srv.packet.connect(func(_id: int, d: PackedByteArray) -> void: got.append(d))
	_ok(cli.connect_ws("ws://127.0.0.1:%d" % port) == OK, "client starts connecting")
	await _pump(srv, cli, 5.0, func() -> bool: return ids.size() > 0 and cli.is_up())
	_ok(ids.size() == 1 and cli.is_up(), "client connected")
	if ids.size() != 1:
		print("NET_TRANSPORT_TEST FAIL fails=", fails + 1)
		quit(1)
		return
	var id: int = ids[0]
	_ok(srv.can_send(id), "server can send to the open peer")
	cli.send(1, PackedByteArray([7, 8, 9]))
	await _pump(srv, cli, 2.0, func() -> bool: return got.size() > 0)
	_ok(got.size() == 1 and got[0] == PackedByteArray([7, 8, 9]), "a packet reaches the server")
	srv.send(id, PackedByteArray([1, 2, 3, 4]))
	_ok(srv.sent_bytes == 4 and srv.sent_packets == 1 and srv.dropped_sends == 0, "sent bytes and packets are counted")
	# the client closes: from CLOSING on, sends are dropped quietly (no engine error) and counted
	cli.peer.close()
	await _pump(srv, cli, 0.0, func() -> bool: return true)
	var dropped_before: int = srv.dropped_sends
	var tries := 0
	while srv.can_send(id) and tries < 200:
		srv.poll()
		cli.poll()
		await create_timer(0.02).timeout
		tries += 1
	srv.send(id, PackedByteArray([5]))
	_ok(not srv.can_send(id), "server sees the closing peer as not open")
	_ok(srv.dropped_sends == dropped_before + 1 and srv.sent_packets == 1, "a send to the closing peer is dropped and counted")
	srv.send(9999, PackedByteArray([5]))
	_ok(srv.dropped_sends == dropped_before + 2, "a send to an unknown peer is dropped too")
	srv.close()
	_ok(not srv.can_send(id), "a closed transport sends nothing")
	print("NET_TRANSPORT_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(fails)
