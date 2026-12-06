# godot --headless --path . -s tests/test_arsenal_start.gd
# Owner 2026-12-06: newcomers no longer own Mega Nuke and Reinforcements; a save from before keeps them.
extends SceneTree

var fails := 0


func _ok(c: bool, label: String) -> void:
	if not c:
		fails += 1
		print("FAIL " + label)


func _load(path: String, text = null) -> Dictionary:
	if text == null:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
	else:
		var f := FileAccess.open(path, FileAccess.WRITE)
		f.store_string(str(text))
		f.close()
	var m = load("res://main.gd").new()
	m.save_path = path
	m.load_save()
	var out := {"unlocked": m.save.unlocked.duplicate(), "mega": m.kind_locked(11), "reinf": m.kind_locked(13)}
	m.free()
	return out


func _init() -> void:
	var path := "user://test_arsenal_start.json"
	var fresh := _load(path)
	_ok(fresh.unlocked.is_empty(), "a brand-new save owns nothing (%s)" % str(fresh.unlocked))
	_ok(fresh.mega == "Mega Nuke" and fresh.reinf == "Reinforcements", "Mega Nuke and Reinforcements are locked for a newcomer")
	var old := _load(path, JSON.stringify({"stars": 5, "settings": {}}))
	_ok(old.unlocked == ["mega", "reinf"], "an existing save with no list keeps both (%s)" % str(old.unlocked))
	_ok(old.mega == "" and old.reinf == "", "and can use them")
	var listed := _load(path, JSON.stringify({"stars": 5, "unlocked": ["mega", "reinf", "art"]}))
	_ok(listed.unlocked == ["mega", "reinf", "art"], "an existing save keeps its own list (%s)" % str(listed.unlocked))
	var bought := _load(path, JSON.stringify({"stars": 5, "unlocked": ["rail"]}))
	_ok(bought.unlocked == ["rail"] and bought.mega != "", "a new save that bought only the Railgun stays without Mega (%s)" % str(bought.unlocked))
	DirAccess.remove_absolute(ProjectSettings.globalize_path(path))

	var g = load("res://main.gd").new()
	var host = load("res://net/mp_host.gd").new(g, func(_peer: int, _pkt: PackedByteArray) -> void: pass)
	_ok(host.clean_unlocked(null).is_empty(), "the match server gives a joiner nothing by default")
	_ok(host.clean_unlocked(["mega", "bogus", "reinf"]) == ["mega", "reinf"], "and keeps what an older save lists")
	host = null
	g.free()

	print("arsenal start: %d failures" % fails)
	quit(1 if fails else 0)
