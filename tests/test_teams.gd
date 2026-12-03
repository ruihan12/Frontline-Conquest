extends SceneTree
const T = preload("res://net/teams.gd")
var fails := 0
func _ok(c: bool, m: String) -> void:
	if not c:
		fails += 1
		print("FAIL ", m)
func _init() -> void:
	_ok(T.resolve("Duos", 5).size() == 3 and T.resolve("Duos", 5)[0] == "Red", "5 players in Duos -> 3 teams")
	_ok(T.resolve("Quads", 3).size() == 2, "at least 2 teams")
	_ok(T.resolve(9, 9)[8] == "Team 9", "numbered teams")
	# packing: 5 players, Duos (3 teams, cap 2): teams fill one by one 2,2,1
	var ps := []
	for i in 5: ps.append({"id": i + 1})
	var a := T.assign(ps, 3, true)
	var cnt := [0, 0, 0]
	for id in a: cnt[a[id] - 1] += 1
	_ok(cnt == [2, 2, 1], "packing duos 2/2/1: %s" % str(cnt))
	# even fill for a plain number of teams: 6 players in 2 teams -> 3/3
	var ps6 := []
	for i in 6: ps6.append({"id": i + 1})
	var b := T.assign(ps6, 2, false)
	var c2 := [0, 0]
	for id in b: c2[b[id] - 1] += 1
	_ok(c2 == [3, 3], "even 3/3: %s" % str(c2))
	# a party of 2 stays together
	var pp := [{"id": 1, "group": "p"}, {"id": 2}, {"id": 3}, {"id": 4, "group": "p"}]
	var d := T.assign(pp, 2, false)
	_ok(d[1] == d[4], "party on one team")
	# colours: base is the team colour, shades differ and stay valid
	_ok(T.color("Red", 1, 0) == Color("#eb3333"), "shade 0 is the base")
	var s1 := T.color("Red", 1, 1)
	_ok(s1 != Color("#eb3333") and s1.r >= 0.0 and s1.r <= 1.0, "shade 1 differs")
	# every team list RoWorld's public team games draw (upstream LobbyRules.team_config) and nothing else
	var seen := {}
	for i in 400:
		seen[T.team_config("world", 0.9, (i + 0.5) / 400.0)] = true
	var want := ["2", "3", "4", "5", "6", "7", "Duos", "Trios", "Quads", "Humans Vs Nations"]
	_ok(seen.size() == want.size(), "all upstream team lists drawn: %s" % str(seen.keys()))
	for k in want:
		_ok(seen.has(k), "drawn: " + k)
	_ok(T.team_config("world", 0.0, 0.05) == "2" and T.team_config("world", 0.0, 0.62) == "Duos", "weights in upstream order")
	_ok(T.team_config("world", 0.0, 0.85) == "Humans Vs Nations", "Humans Vs Nations is the last 20%")
	var hv := 0
	for i in 400:
		if T.team_config("world", 0.9, (i + 0.5) / 400.0, true) == "Humans Vs Nations": hv += 1
	_ok(hv == 0, "a ranked room never draws Humans Vs Nations")
	_ok(T.team_config("of_korea", 0.5, 0.99) == "2" and T.team_config("of_korea", 0.8, 0.99) == "Humans Vs Nations", "a special map keeps its count 3 times in 4")
	_ok(T.team_config("of_irishsea", 0.1, 0.0) == "3", "Irish Sea: 3 teams")
	# slots (upstream LobbyRules.team_slots)
	_ok(T.team_slots(6, "Humans Vs Nations") == [3, "Humans Vs Nations"], "HvN: half the places are people")
	_ok(T.team_slots(6, "Quads") == [8, "Quads"] and T.team_slots(7, "Duos") == [6, "Duos"], "a multiple of the team size, 2 teams at least")
	_ok(T.team_slots(6, "4") == [6, "3"], "too many teams for 2 each: as many as fit")
	_ok(T.team_slots(12, "4") == [12, "4"] and T.team_slots(7, "2") == [6, "2"], "a number of teams: a multiple of it")
	_ok(T.resolve("Humans Vs Nations", 0) == ["Humans", "Nations"], "HvN teams")
	_ok(T.resolve("3", 9) == ["Red", "Blue", "Yellow"], "a number of teams as text")
	_ok(T.label("3") == "3 Teams" and T.label(5) == "5 Teams" and T.label("Duos") == "Duos" and T.label("Humans Vs Nations") == "Humans Vs Nations", "labels")
	_ok(T.wire("4") is int and T.wire("Trios") == "Trios", "a number goes on the wire as a number")
	_ok(T.packs("Trios") and not T.packs("3") and not T.packs("Humans Vs Nations"), "only Duos / Trios / Quads pack")
	_ok(T.color("Humans", 1, 0) == Color("#2962ff") and T.color("Nations", 2, 0) == Color("#eb3333"), "Humans blue, Nations red")
	print("TEAMS_TEST ", "PASS" if fails == 0 else "FAIL", " fails=", fails)
	quit(fails)
