# Delay readout for an online viewer (?netmeter=1 or --netmeter; owner report 2026-12-04: captures 1-15 s late early
# in a match). Times are the caller's Time.get_ticks_msec().
extends RefCounted

var order_ms := -1     # last order -> the server says it took it
var land_ms := -1      # last attack order -> my land grew
var gap_ms := 0        # longest wait between two updates in the last 10 s
var _orders := {}      # seq -> sent at
var _atk := []         # [sent at, my land then] of the attack being timed
var _ticks := []       # [arrived at, gap before it]
var _base := -1        # the earliest "arrival - tick x 100 ms" seen: an update that is on time
var _last := -1
var _off := 0


func reset() -> void:
	order_ms = -1; land_ms = -1; gap_ms = 0; _base = -1; _last = -1; _off = 0
	_orders.clear(); _atk = []; _ticks.clear()


func order(seq: int, attack: bool, land: int, now: int) -> void:
	_orders[seq] = now
	if attack and _atk.is_empty():
		_atk = [now, land]


## The server's own-state packet: `ack` is the last order number it took, `land` my tiles.
func mine(ack: int, land: int, now: int) -> void:
	for seq in _orders.keys():
		if seq <= ack:
			order_ms = now - int(_orders[seq])
			_orders.erase(seq)
	if not _atk.is_empty() and land > int(_atk[1]):
		land_ms = now - int(_atk[0])
		_atk = []
	elif not _atk.is_empty() and now - int(_atk[0]) > 30000:
		_atk = []


## An update (one server tick, 100 ms of game time) has been applied.
func tick(t: int, now: int) -> void:
	var off := now - t * 100
	if _base < 0 or off < _base:
		_base = off
	_off = off
	_ticks.append([now, 0 if _last < 0 else now - _last])
	_last = now
	while not _ticks.is_empty() and now - int(_ticks[0][0]) > 10000:
		_ticks.pop_front()
	gap_ms = 0
	for e in _ticks:
		gap_ms = maxi(gap_ms, int(e[1]))


## How far the newest update is behind an on-time one.
func behind_ms(_now: int) -> int:
	return 0 if _base < 0 else _off - _base


func rate(now: int) -> int:
	var n := 0
	for e in _ticks:
		if now - int(e[0]) <= 1000:
			n += 1
	return n


func _s(ms: int) -> String:
	return "-" if ms < 0 else "%d ms" % ms


func line(now: int, paint: String, fps: int) -> String:
	return "order %s | attack to land %s | updates %d/s, longest gap %d ms, behind %d ms | repaint %s | fps %d" % [
		_s(order_ms), _s(land_ms), rate(now), gap_ms, behind_ms(now), paint, fps]

# Largest poll costs in the current reporting window. Read includes Godot's socket poll
# and packet copies. Apply includes replication callbacks and C_ACK submission.
var _poll_peak := [0, 0, 0, 0, 0]


func poll_sample(read_us: int, apply_us: int, packets: int, queued: int, drops: int) -> void:
	_poll_peak[0] = maxi(_poll_peak[0], read_us)
	_poll_peak[1] = maxi(_poll_peak[1], apply_us)
	_poll_peak[2] = maxi(_poll_peak[2], packets)
	_poll_peak[3] = maxi(_poll_peak[3], queued)
	_poll_peak[4] = drops


func poll_line() -> String:
	var line := " | poll read %.1f ms, apply + ACK %.1f ms, %d packets | sending %d B, %d drops" % [
		_poll_peak[0] / 1000.0, _poll_peak[1] / 1000.0, _poll_peak[2], _poll_peak[3], _poll_peak[4]]
	_poll_peak = [0, 0, 0, 0, 0]
	return line
