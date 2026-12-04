extends SceneTree

const AI = preload("res://sim/ai.gd")

class Game:
	var W := 51
	var H := 51
	var owner_map := PackedInt32Array()
	var rng := RandomNumberGenerator.new()
	var sim_cap := {"caps": {2: {"tile": 1300, "shield": false}}}
	var sim_atk := {"tick": 9000}
	var nations := [{}, {"grudge_2": 9999}, {}, {}]
	var missiles := []
	var elapsed := 900.0
	var NUKE_R := {7: 10.0}
	var launches := 0
	var teammate := true
	func allied(a, b) -> bool:
		return a == 1 and b == 3 and teammate
	func kind_of(_id) -> int:
		return SimRules.KIND_NATION
	func launch_nuke(_id, _kind, _tile) -> bool:
		launches += 1
		return true

func _initialize() -> void:
	var game := Game.new()
	game.owner_map.resize(game.W * game.H)
	game.owner_map.fill(3)
	game.owner_map[1300] = 2
	var ai := AI.new(game, SimRules.new())
	ai.st[1] = {}
	var hit := ai._finish_exposed_capital(1, 9000)
	var ok := not hit and game.launches == 0
	game.owner_map.fill(2)
	ok = ai._finish_exposed_capital(1, 9000) and game.launches == 1 and ok
	print("AI_CAPITAL_SAFETY ", "PASS" if ok else "FAIL: AI fired into teammate territory")
	quit(0 if ok else 1)
