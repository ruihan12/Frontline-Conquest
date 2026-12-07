# The client's Session: upstream's Session surface (src/client/Session.luau as the UI uses it) over
# main.gd. Solo only: an intent is applied to the local simulation at once.
class_name RWSession
extends RefCounted

const NetIntentsC = preload("res://net/intents.gd")
const SoloLogC = preload("res://client/solo_log.gd")

const MP_TIME_LIMIT_S := 2400.0

var g  # main.gd
var lobby := {}
## The last match's Stars: {total, balance, lines} (GameOver shows it).
var last_award = null
## 0 Relaxed, 1 Standard, 2 Brutal
var difficulty: int:
	get:
		return int(g.diff_i)
## UICtx.MODE_*
var mode: int:
	get:
		return UICtx.MODE_TITLE if g.state == "menu" else UICtx.MODE_SOLO


func _init(main) -> void:
	g = main


## Orders warship `uid` to `tile`; "" when the order was taken, else why not.
func move_warship(uid: int, tile: int) -> String:
	for ws in g.warships:
		if int(ws.get("uid", 0)) == uid:
			if int(ws.o) != int(g.PLAYER):
				return "Not your warship"
			if g.net_client != null:
				# online: the host moves it (the replicated list shows the new course); same uid on both sides
				g.net_client.send_intent({"type": "move_warship", "uid": uid, "tile": tile})
				return ""
			return g.order_warship(ws, tile)
	return "That warship is gone"


func send_intent(intent: Dictionary) -> void:
	if g.net_client != null:
		g.net_client.send_intent(intent)
		return
	SoloLogC.intent(g, intent)  # (only with ?singlelog=1)
	NetIntentsC.apply(g, int(g.PLAYER), intent)


## Unlock Arsenal item `key` with Stars; true when it was taken (the Shop's own rule).
func buy_unlock(key: String) -> bool:
	var it = ArsenalData.item(key)
	if it == null:
		return false
	return bool(g.unlock_arsenal_item(it.local_id))


## Solo only: there is no server to ask, so the account calls say "unavailable".
func multiplayer_available() -> bool:
	return false


## "connected", "connecting" or "offline" (the title card's multiplayer line).
func multiplayer_status() -> String:
	return "offline"


func join_multiplayer() -> void:
	g.notify("Multiplayer is unavailable right now. Try again in a moment.", "warn")


func join_lobby(_id: String) -> void:
	join_multiplayer()


func join_public(_mode: String) -> void:
	join_multiplayer()


func spectate_lobby(_id: String) -> void:
	join_multiplayer()


func leave_line() -> void:
	pass


func vote_start() -> void:
	pass


func party_action(_action: String, _user_id := 0) -> void:
	pass


## (in a party?, leader?)
func in_party() -> Array:
	return [false, false]


## Analytics and the account's credit and crate calls need a server: false.
func report(_kind: String, _a = null, _b = null, _c = null) -> bool:
	return false


func use_credit(_kind: String, _target := 0) -> bool:
	return false


## A crate costs Stars here (upstream: Robux). Takes the Stars, rolls an item the player doesn't own and
## keeps it (its id is in last_crate_item). False when the Stars fall short or everything is owned.
var last_crate_item := ""
var _crate_rng := RandomNumberGenerator.new()


func cosmetics() -> Dictionary:
	return g.save.cosmetics


func crate_cost() -> int:
	return CosmeticsRules.CRATE_COST


func crate_owned() -> Dictionary:
	return g.save.cosmetics.owned


func open_crate() -> bool:
	if not _open_one():
		return false
	_charge_server(1)
	return true


## A registered account pays for crates on the server too (its wallet; the items rolled here stay cosmetic).
func _charge_server(count: int) -> void:
	if count > 0 and g.progress_sync != null:
		g.progress_sync.wallet_op({"op": "crates", "count": count})


func _open_one() -> bool:
	var co: Dictionary = g.save.cosmetics
	if int(g.save.stars) < CosmeticsRules.CRATE_COST:
		return false
	_crate_rng.randomize()
	var id := CosmeticsRules.roll(co.owned, _crate_rng.randf(), _crate_rng.randf())
	if id == "":
		return false
	g.save.stars = int(g.save.stars) - CosmeticsRules.CRATE_COST
	co.owned[id] = true
	co.opened = int(co.opened) + 1
	co.last = id
	last_crate_item = id
	g.write_save()
	return true


## Open up to n crates in a row (stops when the Stars or the items run out). The item ids, in order.
func open_crates(n: int) -> Array:
	var out: Array = []
	if n == CosmeticsRules.PACK_SIZE:
		# the x10 pack: one price for all ten (CosmeticsRules.PACK_COST), charged up front
		if int(g.save.stars) < CosmeticsRules.PACK_COST:
			return out
		var paid := CosmeticsRules.PACK_COST
		g.save.stars = int(g.save.stars) + CosmeticsRules.CRATE_COST * n - paid  # open_crate takes 3000 each: give the discount back first
		for _i in n:
			if not _open_one():
				break
			out.append(last_crate_item)
		if out.size() < n:  # the items ran out: only the crates opened are paid for
			g.save.stars = int(g.save.stars) - (CosmeticsRules.CRATE_COST * n - paid)  # no pack discount for a part pack
			g.write_save()
		_charge_server(out.size())  # (the server prices a full 10 as the pack, a part pack per crate)
		return out
	for _i in n:
		if not _open_one():
			break
		out.append(last_crate_item)
	_charge_server(out.size())
	return out


## Put an owned item on ("skin" or "flag"); "" takes it off. True when done.
func equip(slot: String, id) -> bool:
	var co: Dictionary = g.save.cosmetics
	var sid := str(id) if id != null else ""
	if slot != "skin" and slot != "flag":
		return false
	if sid != "":
		var it = CosmeticsRules.item(sid)
		if it == null or it.kind != slot or not co.owned.has(sid):
			return false
	co[slot] = sid
	g.write_save()
	if slot == "skin" and g.surface != null:
		# only the player's territory changes with a skin: repaint it over a few frames (the terrain
		# recolour of the whole map froze the game for about 4 s)
		g.surface._pal.clear()
		g.surface._sweep(int(g.PLAYER), true)
	return true


func starter_seen() -> bool:
	return false


func new_player() -> bool:
	return false


func hop_solo(_difficulty: int, _map_id = null) -> bool:
	return false


## The player touched the controls (only multiplayer listens).
func note_activity() -> void:
	pass


func is_building() -> bool:
	return bool(g.get("_map_building")) if g.get("_map_building") != null else false


## A fallen player may take over a living nation (the game has no take-over rule yet: never).
func can_take_over(_target: int) -> bool:
	return false


func take_over(_target: int) -> bool:
	return false


## Back to the title.
func leave_match() -> void:
	g._to_menu()


func local_sim():
	return g.sim_atk


func has_unlock(key: String) -> bool:
	var it = ArsenalData.item(key)
	if it == null:
		return true
	return bool(g.unlocked(it.local_id))


## Stars the item costs in this port's Arsenal (0: free or unknown).
func unlock_cost(key: String) -> int:
	var it = ArsenalData.item(key)
	if it == null:
		return 0
	for a in g.ARSENAL:
		if a.id == it.local_id:
			return int(a.cost)
	return 0


func set_paused(on: bool) -> void:
	g.sim_paused = on


func local_display_name() -> String:
	return "Commander"


func load_settings(section: String):
	var cf := ConfigFile.new()
	if cf.load("user://rw_client.cfg") != OK or not cf.has_section(section):
		return {}
	var out := {}
	for k in cf.get_section_keys(section):
		out[k] = cf.get_value(section, k)
	return out


func save_settings(section: String, values: Dictionary) -> void:
	var cf := ConfigFile.new()
	cf.load("user://rw_client.cfg")
	for k in values:
		cf.set_value(section, k, values[k])
	cf.save("user://rw_client.cfg")
