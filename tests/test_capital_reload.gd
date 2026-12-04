extends SceneTree

const Lobby = preload("res://net/net_lobby_model.gd")

class ReloadLobby extends Lobby:
	func _saved_match_token() -> String:
		return "a".repeat(64)

class Connection extends Node:
	signal entered
	signal rejected(reason: String)
	signal result(data: Dictionary)

class TitleGame:
	var state := "menu"
	var save := {}
	var net_hello := {"ranked": true}
	var attempts := []
	var connection: Connection

	func net_join(_url, _player, _token, _enet, _party, mode, ranked, resume := ""):
		attempts.append([mode, ranked, resume])
		connection = Connection.new()
		return connection

	func notify(_message, _kind):
		pass

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var game := TitleGame.new()
	var lobby := ReloadLobby.new(game)
	var joined := []
	lobby.match_starting.connect(func(data: Dictionary) -> void: joined.append(data))
	lobby.resume_from_title()
	var ok: bool = game.attempts == [["", false, "a".repeat(64)]]
	game.connection.rejected.emit("resume_expired")
	await process_frame
	for info in [["ffa", false], ["ffa", true], ["world", false], ["teams", false]]:
		lobby._connect(info[1], "", info[0])
		ok = game.attempts.back() == [info[0], info[1], ""] and ok
	lobby.leave()
	lobby.resume_from_title()
	game.connection.entered.emit()
	ok = joined.size() == 1 and bool(joined[0].ranked) and ok
	ok = game.attempts.back() == ["", false, "a".repeat(64)] and ok
	game.connection.queue_free()
	print("CAPITAL_RELOAD ", "PASS" if ok else "FAIL: title resume or normal join routing")
	quit(0 if ok else 1)
