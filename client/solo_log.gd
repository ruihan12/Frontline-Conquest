## Singleplayer log (owner request 2026-12-07, "?singlelog=1 turns on singleplayer logging"). Off unless the page has
## ?singlelog=1 (or the game runs with --singlelog). A solo game is then written down as it is played: the start
## (map, bots, difficulty, sim state), every order the player gives with the tick it was given on, a map checkpoint
## at each order, and the result. At the end it is kept in the browser (localStorage "frontline.singlelog", newest
## 10) or in user://singlelog/, and a web page also downloads it as a .json file.
extends RefCounted

const KEEP := 10
const MAX_EVENTS := 20000
static var _log := {}


static func enabled() -> bool:
	if "--singlelog" in OS.get_cmdline_user_args() or OS.get_environment("FRONTLINE_SINGLELOG") == "1":
		return true
	return OS.has_feature("web") and bool(JavaScriptBridge.eval("String(window.location.search||'').indexOf('singlelog=1')>=0", true))


static func active() -> bool:
	return not _log.is_empty()


static func _snap(g) -> Dictionary:
	return {"tick": int(g.sim_atk.tick) if g.sim_atk != null else 0, "map_hash": hash(g.owner_map), "land": int(g.nations[g.PLAYER].land) if g.nations.size() > 1 else 0}


## A solo order (client/session.gd send_intent). The first one opens the log.
static func intent(g, i: Dictionary) -> void:
	if g.net_client != null or g.net_host != null or g.net_remote:
		return
	if _log.is_empty():
		if not enabled():
			return
		_log = {"v": 1, "game": "frontline-conquest", "started": Time.get_datetime_string_from_system(true) + "Z",
			"map_tab": int(g.map_tab), "map_i": int(g.map_i), "bots": int(g.bot_players), "diff": int(g.diff_i),
			"rng_seed": int(g.rng.seed), "rng_state": int(g.rng.state), "capitals": not OS.has_environment("NO_CAPITALS"),
			"events": [], "result": {}}
	var events: Array = _log.events
	if events.size() < MAX_EVENTS:
		var e := _snap(g)
		e["intent"] = i.duplicate()
		events.append(e)


## The game ended (game/ui_anim.gd _game_over): close the log and keep it.
static func finish(g, win: bool) -> void:
	if _log.is_empty():
		return
	var snap := _snap(g)
	_log["result"] = {"win": win, "secs": int(g.elapsed), "tick": snap.tick, "map_hash": snap.map_hash, "land": snap.land}
	_log["ended"] = Time.get_datetime_string_from_system(true) + "Z"
	var text := JSON.stringify(_log)
	var stamp: String = str(_log.started).replace(":", "-")
	_log = {}
	if OS.has_feature("web"):
		var js := "(function(t,n){try{var k='frontline.singlelog',a=JSON.parse(localStorage.getItem(k)||'[]');a.push(JSON.parse(t));while(a.length>%d)a.shift();localStorage.setItem(k,JSON.stringify(a));}catch(e){}" % KEEP
		js += "try{var b=new Blob([t],{type:'application/json'}),u=URL.createObjectURL(b),l=document.createElement('a');l.href=u;l.download=n;document.body.appendChild(l);l.click();l.remove();}catch(e){}console.log('[singlelog] saved '+n);})(%s,%s)" % [JSON.stringify(text), JSON.stringify("frontline-solo-" + stamp + ".json")]
		JavaScriptBridge.eval(js, true)
	else:
		DirAccess.make_dir_recursive_absolute("user://singlelog")
		var f := FileAccess.open("user://singlelog/solo-%s.json" % stamp, FileAccess.WRITE)
		if f != null:
			f.store_string(text)
			f.close()
