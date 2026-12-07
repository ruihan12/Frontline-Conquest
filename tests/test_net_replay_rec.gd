# Server-side replay recording (owner roadmap 2026-12-07): the packets the recorded viewer gets are written to a file as the
# match runs; fed back in order to a fresh client they rebuild the same map. The camera moves when its viewer leaves.
#   godot --headless --path . -s res://tests/test_net_replay_rec.gd
extends SceneTree

const Host = preload("res://net/mp_host.gd")
const Client = preload("res://net/mp_client.gd")
const Rec = preload("res://net/replay_rec.gd")
var fails := 0


func _ok(cond: bool, what: String) -> void:
	if not cond:
		fails += 1
	print(("  ok   " if cond else "  FAIL ") + what)


func _init() -> void:
	OS.set_environment("NO_CAPITALS", "1")
	var dir := "user://replay_test"
	DirAccess.make_dir_recursive_absolute(dir)
	for f in DirAccess.get_files_at(dir):
		DirAccess.remove_absolute(dir + "/" + f)
	var hs = load("res://sim/headless_sim.gd").new(self)
	var ha = load("res://sim/headless_sim.gd").new(self)
	var hb = load("res://sim/headless_sim.gd").new(self)
	var hr = load("res://sim/headless_sim.gd").new(self)
	await hs.ready_async(); await ha.ready_async(); await hb.ready_async(); await hr.ready_async()
	var clients := {}
	var host := Host.new(hs.m, func(peer: int, pkt: PackedByteArray) -> void:
		if clients.has(peer): clients[peer].on_message(pkt))
	host.lobby_enabled = false
	host.replay_dir = ProjectSettings.globalize_path(dir)
	var got := []
	host.on_replay = func(info: Dictionary) -> void: got.append(info)
	host.start_match(0, 0, 8, 1)
	var ca := Client.new(ha.m, func(pkt: PackedByteArray) -> void: host.on_message(1, pkt))
	var cb := Client.new(hb.m, func(pkt: PackedByteArray) -> void: host.on_message(2, pkt))
	clients[1] = ca
	clients[2] = cb
	ca.join("Alice")
	cb.join("Bob")
	_ok(host.rec != null and host.rec_peer == 1, "the first person in is the recorded viewer")
	_ok(host.rec_owners.has("g:Alice") and host.rec_owners.has("g:Bob"), "everybody who took a seat owns the replay (%s)" % str(host.rec_owners.keys()))
	var ta: int = hs.m._find_spawn_tile(hs.m.W / 3, hs.m.H / 2)
	var tb: int = hs.m._find_spawn_tile(hs.m.W * 2 / 3, hs.m.H / 2)
	ca.send_intent({"type": "spawn", "tile": ta})
	cb.send_intent({"type": "spawn", "tile": tb})
	hs.m.state = "play"; hs.m.deploy_t = 0.0; hs.m.peace = 0.0
	hs.m.begin_shields()
	hs.step(120)
	# the camera leaves: Bob's view takes over, with his own hello and picture in the file
	var before: int = host.rec.packets
	clients.erase(1)
	host.leave(1)
	_ok(host.rec_peer == 2, "the camera moved to the person still in")
	_ok(host.rec.packets > before + 3, "and his hello and picture went into the file (%d new packets)" % (host.rec.packets - before))
	hs.step(60)
	# end the match
	# everybody still in is wiped out: the match ends (no winner)
	for pr in host.peers.values():
		hs.m.nations[pr.nid].alive = false
		hs.m.nations[pr.nid].land = 0
	hs.m.ticks_done = 1000
	host.check_end()
	_ok(host.ended and got.size() == 1, "the match ended and the replay is ready (%d)" % got.size())
	if got.is_empty():
		quit(1); return
	var info: Dictionary = got[0]
	_ok(int(info.packets) > 100 and int(info.ticks) >= 150 and not bool(info.truncated), "%d packets, %d ticks, %d bytes" % [int(info.packets), int(info.ticks), int(info.size)])
	_ok(info.owners.has("g:Alice") and info.owners.has("g:Bob"), "owners are listed")
	var data := FileAccess.get_file_as_bytes(str(info.path))
	_ok(data.size() == int(info.size), "the file is %d bytes" % data.size())
	var pk: Array = Rec.read_all(data)
	_ok(pk.size() == int(info.packets), "every packet reads back (%d)" % pk.size())
	_ok(pk.size() > 0 and int(pk[0][0]) == Host.S_HELLO, "it starts with a hello")
	_ok(int(pk[pk.size() - 1][0]) == Host.S_END, "and ends with the match's end")
	var by := {}
	for p in pk:
		by[int(p[0])] = int(by.get(int(p[0]), 0)) + p.size()
	print("RAW_BY_TYPE ", by)
	# a fresh client fed the packets rebuilds the map the last viewer had
	var cr := Client.new(hr.m, func(_p: PackedByteArray) -> void: pass)
	for p in pk:
		cr.on_message(p)
	_ok(hash(hr.m.owner_map) == hash(hb.m.owner_map), "the replayed map equals what the viewer saw")
	_ok(cr.winner != -1 or cr.ranks.size() > 0, "the replay reaches the end screen data")
	# a recording that is far too big is cut, not unbounded
	var r2 = Rec.new()
	r2.open(ProjectSettings.globalize_path(dir) + "/big.part")
	var junk := PackedByteArray()
	junk.resize(300000)
	var rg := RandomNumberGenerator.new()
	rg.seed = 7
	for i in 300000:
		junk[i] = rg.randi() & 255
	var pkt := PackedByteArray([99])
	pkt.append_array(junk)
	for i in 200:
		r2.add(pkt)
		if r2.truncated:
			break
	_ok(r2.truncated and r2.bytes <= Rec.MAX_BYTES + 400000, "an over-long recording is cut at the cap (%d bytes)" % r2.bytes)
	r2.finish()
	print("NET_REPLAY_REC ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(1 if fails else 0)
