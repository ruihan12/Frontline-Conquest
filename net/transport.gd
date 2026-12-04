# Packet transport over a Godot MultiplayerPeer, used without SceneMultiplayer (raw packets, no RPC):
# WebSocket for the dedicated server and web clients (nginx proxies wss://.../ws to it), ENet for LAN hosting,
# WebRTC for a match a friend's browser hosts (listen_rtc / connect_rtc; the party hub carries the offers).
# Peer id 1 is always the server. Call poll() every frame.
class_name NetTransport
extends RefCounted

signal peer_connected(id: int)
signal peer_disconnected(id: int)
signal packet(id: int, data: PackedByteArray)

var peer: MultiplayerPeer
var is_server := false
var kind := ""

# counters for the server's telemetry line (net/mp_node.gd); a few integer adds per packet
var sent_bytes := 0
var sent_packets := 0
var dropped_sends := 0
var measure_poll := false
var poll_read_us := 0
var poll_apply_us := 0
var poll_packets := 0
var send_error := OK


func outbound_bytes() -> int:
	if kind != "ws" or not can_send(1):
		return 0
	var socket := (peer as WebSocketMultiplayerPeer).get_peer(1)
	return socket.get_current_outbound_buffered_amount() if socket != null else 0
var _ids := {}  # peers that are connected as far as the engine told us

const BUF := 1 << 22  # 4 MB WebSocket buffers: a full snapshot of a busy map is well below this

# ---- WebRTC (player-hosted Casual; the host's browser runs the sim) ----
# Signaling goes through the party hub (net/party_service.gd on_rtc): the friend offers, the host answers, both send
# their ICE candidates. Each data-channel message carries one frame byte: RTC_WHOLE, or RTC_PART for a piece of a
# packet and RTC_LAST for its last piece (a snapshot is bigger than a data channel takes in one message; 16 kB is the
# size every browser takes). The channel is reliable and ordered, so the pieces come in order.
const RTC_WHOLE := 0
const RTC_PART := 1
const RTC_LAST := 2
const RTC_PIECE := 16000
const RTC_MAX_IN_HOST := 1 << 16   # what a host takes from a friend in one packet (intents are a few hundred bytes)
const RTC_MAX_IN_CLIENT := 1 << 25  # and a friend from the host (a full snapshot)
const RTC_MAX_PEERS := 16
## [{urls: [...], username?, credential?}] for WebRTCPeerConnection.initialize (the hub sends it with the go)
var rtc_ice: Array = []
## (to_hub_uid: int, kind: String, data) -> void: sends one signaling message through the hub
var rtc_signal := Callable()
var rtc_host_uid := 0           # client: the host's hub uid (its WebRTC peer id is 1)
var _rtc_conns := {}            # WebRTC peer id -> WebRTCPeerConnection
var _rtc_rx := {}               # WebRTC peer id -> the pieces of a packet so far
var _rtc_drop := {}             # WebRTC peer id -> true while the rest of an oversized packet is skipped


func listen_ws(port: int, bind := "*") -> int:
	var p := WebSocketMultiplayerPeer.new()
	p.outbound_buffer_size = BUF
	p.inbound_buffer_size = BUF
	var err := p.create_server(port, bind)
	if err == OK:
		_attach(p, true, "ws")
	return err


func connect_ws(url: String) -> int:
	var p := WebSocketMultiplayerPeer.new()
	p.outbound_buffer_size = BUF
	p.inbound_buffer_size = BUF
	p.handshake_timeout = 30.0  # a web page that is still loading can leave the socket unpolled for 10+ s (the default is 3 s)
	var err := p.create_client(url)
	if err == OK:
		_attach(p, false, "ws")
	return err


func listen_enet(port: int, max_clients := 16) -> int:
	var p := ENetMultiplayerPeer.new()
	var err := p.create_server(port, max_clients)
	if err == OK:
		_attach(p, true, "enet")
	return err


func connect_enet(host: String, port: int) -> int:
	var p := ENetMultiplayerPeer.new()
	var err := p.create_client(host, port)
	if err == OK:
		_attach(p, false, "enet")
	return err


## The host's side: peer 1. A friend's offer (rtc_in) adds it as peer <its hub uid>.
func listen_rtc(ice: Array, signal_fn: Callable) -> int:
	if not ClassDB.class_exists("WebRTCMultiplayerPeer"):
		return ERR_UNAVAILABLE
	var p := WebRTCMultiplayerPeer.new()
	var err := p.create_server()
	if err == OK:
		rtc_ice = ice
		rtc_signal = signal_fn
		_attach(p, true, "rtc")
	return err


## A friend's side: peer <my hub uid>, one connection to the host (peer 1), offered at once.
func connect_rtc(my_uid: int, host_uid: int, ice: Array, signal_fn: Callable) -> int:
	if not ClassDB.class_exists("WebRTCMultiplayerPeer"):
		return ERR_UNAVAILABLE
	if my_uid < 2 or host_uid < 1:
		return ERR_INVALID_PARAMETER
	var p := WebRTCMultiplayerPeer.new()
	var err := p.create_client(my_uid)
	if err != OK:
		return err
	rtc_ice = ice
	rtc_signal = signal_fn
	rtc_host_uid = host_uid
	_attach(p, false, "rtc")
	var c = _rtc_conn(1)
	if c == null:
		close()
		return ERR_CANT_CREATE
	err = c.create_offer()
	if err != OK:
		close()
	return err


func _rtc_conn(id: int):
	var c := WebRTCPeerConnection.new()
	if c.initialize({"iceServers": rtc_ice}) != OK:
		return null  # (a native build without the webrtc-native library)
	c.session_description_created.connect(func(type: String, sdp: String) -> void:
		c.set_local_description(type, sdp)
		_rtc_out(id, type, sdp))
	c.ice_candidate_created.connect(func(media: String, index: int, cname: String) -> void:
		_rtc_out(id, "cand", [media, index, cname]))
	if (peer as WebRTCMultiplayerPeer).add_peer(c, id) != OK:
		return null
	_rtc_conns[id] = c
	return c


func _rtc_out(id: int, kind: String, data) -> void:
	if rtc_signal.is_valid():
		rtc_signal.call(rtc_host_uid if not is_server else id, kind, data)


## A signaling message from the hub (S_RTC), from hub uid `from`.
func rtc_in(from: int, kind: String, data) -> void:
	if kind_of_peer() != "rtc":
		return
	var id := from
	if not is_server:
		if from != rtc_host_uid:
			return
		id = 1
	var c = _rtc_conns.get(id)
	if c != null and is_server and kind == "offer":
		# a friend that offers again (its first try failed): start that link over
		_rtc_conns.erase(id)
		if (peer as WebRTCMultiplayerPeer).has_peer(id):
			var was_open := can_send(id)
			(peer as WebRTCMultiplayerPeer).remove_peer(id)
			if was_open:
				peer_disconnected.emit(id)
		_rtc_rx.erase(id)
		_rtc_drop.erase(id)
		(c as WebRTCPeerConnection).close()
		c = null
	if c == null:
		if not is_server or kind != "offer" or not (data is String) or from < 2 or _rtc_conns.size() >= RTC_MAX_PEERS:
			return
		c = _rtc_conn(id)
		if c == null:
			return
	match kind:
		"offer":
			if is_server and data is String:
				c.set_remote_description("offer", data)
		"answer":
			if not is_server and data is String:
				c.set_remote_description("answer", data)
		"cand":
			if data is Array and data.size() == 3 and data[0] is String and data[1] is int and data[2] is String:
				c.add_ice_candidate(data[0], data[1], data[2])


func kind_of_peer() -> String:
	return kind if peer != null else ""


## A friend's link to the host could not be made (no route between the two networks: a TURN relay would be needed).
func rtc_failed() -> bool:
	if kind_of_peer() != "rtc" or is_server:
		return false
	var c = _rtc_conns.get(1)
	return c == null or (c as WebRTCPeerConnection).get_connection_state() == WebRTCPeerConnection.STATE_FAILED


func _rtc_unframe(id: int, data: PackedByteArray) -> void:
	if data.is_empty():
		return
	var f := data[0]
	if _rtc_drop.has(id):  # (the rest of a packet that was too big: skipped up to its last piece)
		if f != RTC_PART:
			_rtc_drop.erase(id)
		return
	if f == RTC_WHOLE and not _rtc_rx.has(id):
		packet.emit(id, data.slice(1))
		return
	if f != RTC_PART and f != RTC_LAST:
		_rtc_rx.erase(id)
		return
	var buf: PackedByteArray = _rtc_rx.get(id, PackedByteArray())
	buf.append_array(data.slice(1))
	if buf.size() > (RTC_MAX_IN_HOST if is_server else RTC_MAX_IN_CLIENT):
		_rtc_rx.erase(id)
		if f == RTC_PART:
			_rtc_drop[id] = true
		if is_server and peer != null:
			peer.disconnect_peer(id)  # (a friend's client never sends this much)
		return
	if f == RTC_LAST:
		_rtc_rx.erase(id)
		packet.emit(id, buf)
	else:
		_rtc_rx[id] = buf


func _rtc_put(data: PackedByteArray) -> void:
	for f: PackedByteArray in rtc_frames(data):
		peer.put_packet(f)


## One packet as data-channel messages: [RTC_WHOLE + data], or pieces of RTC_PIECE bytes (RTC_PART ..., RTC_LAST).
static func rtc_frames(data: PackedByteArray) -> Array[PackedByteArray]:
	var out: Array[PackedByteArray] = []
	if data.size() <= RTC_PIECE:
		var w := PackedByteArray([RTC_WHOLE])
		w.append_array(data)
		out.append(w)
		return out
	var at := 0
	while at < data.size():
		var end := mini(at + RTC_PIECE, data.size())
		var piece := PackedByteArray([RTC_LAST if end == data.size() else RTC_PART])
		piece.append_array(data.slice(at, end))
		out.append(piece)
		at = end
	return out


func _attach(p: MultiplayerPeer, server: bool, k: String) -> void:
	peer = p
	is_server = server
	kind = k
	p.transfer_mode = MultiplayerPeer.TRANSFER_MODE_RELIABLE
	p.peer_connected.connect(func(id: int) -> void:
		_ids[id] = true
		peer_connected.emit(id))
	p.peer_disconnected.connect(func(id: int) -> void:
		_ids.erase(id)
		_rtc_rx.erase(id)
		_rtc_drop.erase(id)
		if _rtc_conns.has(id):
			var c: WebRTCPeerConnection = _rtc_conns[id]
			_rtc_conns.erase(id)
			c.close()
		peer_disconnected.emit(id))


func poll() -> void:
	if peer == null:
		return
	var started := Time.get_ticks_usec() if measure_poll else 0
	poll_packets = 0
	poll_apply_us = 0
	peer.poll()
	poll_read_us = Time.get_ticks_usec() - started if measure_poll else 0
	while peer != null and peer.get_available_packet_count() > 0:
		var read_started := Time.get_ticks_usec() if measure_poll else 0
		var id := peer.get_packet_peer()
		var data := peer.get_packet()
		var apply_started := Time.get_ticks_usec() if measure_poll else 0
		if measure_poll:
			poll_read_us += apply_started - read_started
			poll_packets += 1
		if kind == "rtc":
			_rtc_unframe(id, data)
		else:
			packet.emit(id, data)
		if measure_poll:
			poll_apply_us += Time.get_ticks_usec() - apply_started


## True once a client is connected to the server (always true for a server).
func is_up() -> bool:
	return peer != null and peer.get_connection_status() == MultiplayerPeer.CONNECTION_CONNECTED


## False when a packet to `id` could not go out right now: a WebSocket whose socket is closing or closed (a player
## who just left; the engine would print "ready_state != STATE_OPEN" for every packet).
func can_send(id: int) -> bool:
	if peer == null or not _ids.has(id):
		return false  # (also keeps get_peer from printing an engine error for an id that is already gone)
	if peer is WebSocketMultiplayerPeer:
		var wp: WebSocketPeer = (peer as WebSocketMultiplayerPeer).get_peer(id)
		return wp != null and wp.get_ready_state() == WebSocketPeer.STATE_OPEN
	return true


func send(id: int, data: PackedByteArray) -> void:
	if peer == null:
		return
	if not can_send(id):
		dropped_sends += 1
		return
	peer.set_target_peer(id)
	if kind == "rtc":
		_rtc_put(data)
	else:
		send_error = peer.put_packet(data)
		if send_error != OK:
			dropped_sends += 1
			return
	sent_bytes += data.size()
	sent_packets += 1


func disconnect_peer(id: int) -> void:
	if peer != null:
		peer.disconnect_peer(id)


func close() -> void:
	if peer != null:
		peer.close()
		peer = null
	for c in _rtc_conns.values():
		(c as WebRTCPeerConnection).close()
	_rtc_conns.clear()
	_rtc_rx.clear()
	_rtc_drop.clear()
