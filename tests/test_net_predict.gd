# Online attack prediction under spam (owner report 2026-12-02: "when you spam armies sometimes it say troops not
# availiable then gives you troops"). A host with one remote viewer; the viewer sends several attacks on the same
# target a tick apart. The server spends each order once; the viewer must show the server's troops as soon as the
# server's own-state packet (S_MINE) acknowledges an order, never subtract a merged order a second time, and never
# show troops coming back later.
#   godot --headless --path . -s res://tests/test_net_predict.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const NetRep = preload("res://net/rep.gd")
var fails := 0

func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)

func _init() -> void:
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void: clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	clients[1] = ca
	ca.join("Alice")
	_ok(ca.started, "viewer started")
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 2, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(50)
	var W: int = hs.m.W
	var edge := -1
	# an unclaimed tile a little way off: every order is a land attack on unclaimed land along her whole border, and the
	# clicked tile stays unclaimed while she spams (a tile right at her edge is hers after the first tick)
	for r in range(40, 200):
		var t: int = ta + r
		if t < W * hs.m.H and hs.m.owner_map[t] == 0:
			edge = t
			break
	_ok(edge >= 0, "found unclaimed land near Alice")
	# give her a big army so every order is well over one troop
	hs.m.nations[1].troops = 50000.0
	hs.step(1)

	# --- spam: 6 orders on the same target, one tick apart (the 2nd..6th merge into the running attack) ---
	var worst_gap := 0.0
	var went_up := false
	var last_shown: float = float(ha.m.nations[1].troops)
	var spent := 0.0
	for k in 6:
		var home: float = float(hs.m.nations[1].troops)
		if hs.m.owner_map[edge] != 0:
			edge = _unclaimed_far(hs, ta)  # (her attack or a tribe took the clicked tile meanwhile; the order still means "unclaimed land")
		ca.send_intent({"type": "attack", "tile": edge, "ratio": 0.3})
		spent += home - float(hs.m.nations[1].troops)
		_ok(home - float(hs.m.nations[1].troops) > 1.0, "order %d: the server spent troops once (%.0f)" % [k + 1, home - float(hs.m.nations[1].troops)])
		var shown: float = float(ha.m.nations[1].troops)
		_ok(shown <= last_shown + 1.0, "order %d: prediction lowers the shown troops at once (%.0f -> %.0f)" % [k + 1, last_shown, shown])
		hs.step(1)
		var srv: float = float(hs.m.nations[1].troops)
		var cli: float = float(ha.m.nations[1].troops)
		worst_gap = maxf(worst_gap, srv - cli)
		last_shown = cli
	_ok(worst_gap < srv_tol(hs), "after each acknowledged order the viewer shows the server's troops (worst gap %.0f)" % worst_gap)
	var prov := 0
	for at in ha.m.attacks:
		if int(at.aid) < 0: prov += 1
	_ok(prov == 0, "no provisional attack rows left once the server answered")
	# troops never jump back up beyond the server's own growth over the next real second and a half
	var t_end := Time.get_ticks_msec() + 1700
	var prev: float = float(ha.m.nations[1].troops)
	while Time.get_ticks_msec() < t_end:
		hs.step(1)
		var srv: float = float(hs.m.nations[1].troops)
		var cli: float = float(ha.m.nations[1].troops)
		if cli > srv + 1.0:
			went_up = true
		prev = cli
		await process_frame
	_ok(not went_up, "the viewer never shows more troops than the server has (no late 'refund')")

	# --- an order the server refuses (a nation she doesn't border) is given back on its acknowledgement ---
	var far := -1
	for t in range(0, W * hs.m.H, 97):
		var o: int = hs.m.owner_map[t]
		if o > 1 and hs.m.nations[o].alive and not hs.m.shielded(o) and hs.m._frontier(1, o).is_empty():
			far = t
			break
	_ok(far >= 0, "found a nation Alice doesn't border")
	if far >= 0:
		var before: float = float(hs.m.nations[1].troops)
		ca.send_intent({"type": "attack", "tile": far, "ratio": 0.5})
		_ok(absf(float(hs.m.nations[1].troops) - before) < 1.0, "an attack on a nation with no shared border spends nothing on the server")
		hs.step(1)
		_ok(absf(float(ha.m.nations[1].troops) - float(hs.m.nations[1].troops)) < srv_tol(hs), "the refused order's prediction is gone after one tick (%.0f vs %.0f)" % [ha.m.nations[1].troops, hs.m.nations[1].troops])

	# --- an old server (S_MINE without the acknowledgement) still works on the timeout ---
	var mine_old := NetRep.encode_mine(hs.m, 1)
	var arr: Array = bytes_to_var(mine_old)
	_ok(arr.size() >= 3, "S_MINE carries the acknowledged order number")
	arr.resize(2)
	_ok(NetRep.apply_mine(ha.m, var_to_bytes(arr)) == -1, "an S_MINE without it reads as 'no acknowledgement'")

	print("test_net_predict: %s (%d failures)" % ["PASS" if fails == 0 else "FAIL", fails])
	quit(1 if fails > 0 else 0)

# an unclaimed tile well away from Alice's start (a land attack on unclaimed land runs along her whole border)
func _unclaimed_far(hs, ta: int) -> int:
	var W: int = hs.m.W
	for t in range(hs.m.owner_map.size() - 1, -1, -13):
		if hs.m.owner_map[t] == 0 and absi(t % W - ta % W) + absi(t / W - ta / W) > 150:
			return t
	return -1

# troops grow a little per tick on the server; a viewer one packet behind may lag by about that much
func srv_tol(hs) -> float:
	return maxf(50.0, float(hs.m.nations[1].troops) * 0.01)
