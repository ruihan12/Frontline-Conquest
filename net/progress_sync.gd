extends Node
# Registered accounts keep their progress (stars, skins and flag ownership, unlocked arsenal, stats) on the account
# server: pulled when the game starts and after a login, pushed a few seconds after it changes. Guests (and anyone
# signed out) keep it in the local browser save only. The server's copy wins on login; a new account with nothing
# stored yet starts from this browser's progress only if that progress is not another account's.
# Local copy: user://save.json is still written, it is just a cache for a registered account.
# Stars and Arsenal unlocks are the account server's (its wallet, server/accounts/accounts/wallet.py): they are not
# pushed with the progress. Earning (solo, capped per UTC day), buying and opening crates send a wallet operation
# (wallet_op); the local numbers change at once and the server's answer replaces them. Operations wait in
# save.wallet_q until the server has answered, so a reload or a lost connection doesn't drop them.

const API := preload("res://net/api.gd")
const KEYS := ["stars", "cosmetics", "stats", "unlocked"]
const PUSH_KEYS := ["cosmetics", "stats"]  # stars and unlocked belong to the server's wallet
const PUSH_DELAY_S := 4.0
const RETRY_S := 30.0

signal applied
signal wallet_changed(result: Dictionary)

var g
var api
var _dirty := false
var _wait := 0.0
var _busy := false
var _pulling := false
var _pulled := false  # this session's progress was loaded from the server (nothing is pushed before that)
var _last_sent := ""
var _op_busy := false
var _op_wait := 0.0
var _has_wallet := false  # the server answered with a wallet (an older server without one keeps the old behaviour)
# Stars can change from outside (the owner console's "stars +N *"): read the wallet again this often and on coming back.
const WALLET_EVERY := 30.0
var _wallet_t := 0.0


func setup(main, transport := Callable()) -> void:
	g = main
	api = API.new(self, g.save, Callable(g, "write_save_file"), transport)


func active() -> bool:
	return api != null and api.signed_in()


## Called by game.write_save: a push is due if the account's progress changed.
func mark_dirty() -> void:
	if _pulled and active():
		_dirty = true
		_wait = maxf(_wait, 0.0)


func _payload() -> Dictionary:
	var p := {}
	for k in (PUSH_KEYS if _has_wallet else KEYS):
		if g.save.has(k):
			p[k] = g.save[k]
	return p


static func _defaults() -> Dictionary:
	return {"cosmetics": {"owned": {}, "skin": "", "flag": "", "opened": 0, "last": ""}, "stars": 0,
		"unlocked": ["mega", "reinf"]}


func _reset_local() -> void:
	var d := _defaults()
	for k in KEYS:
		g.save.erase(k)
	for k in d:
		g.save[k] = d[k]


func _apply(d: Dictionary) -> void:
	var s: Dictionary = g.save
	if d.has("stars"):
		s.stars = maxi(0, int(d.stars))
	if d.get("unlocked") is Array:
		var u: Array = d.unlocked.duplicate()
		for need in ["mega", "reinf"]:
			if not need in u:
				u.append(need)
		s.unlocked = u
	if d.get("cosmetics") is Dictionary:
		var c: Dictionary = _defaults().cosmetics
		for k in d.cosmetics:
			c[k] = d.cosmetics[k]
		s.cosmetics = c
	if d.has("stats"):
		s["stats"] = d.stats


## The server's wallet replaces the local Stars and unlocks, unless operations are still waiting to go (their answer
## brings the newer wallet).
func _apply_wallet(w) -> void:
	if not (w is Dictionary) or not w.has("stars"):
		return
	_has_wallet = true
	if not _queue().is_empty():
		return
	_apply({"stars": w.stars, "unlocked": w.get("unlocked", ["mega", "reinf"])})


func _queue() -> Array:
	if not (g.save.get("wallet_q") is Array):
		g.save["wallet_q"] = []
	return g.save.wallet_q


## A registered account's Stars change: {"op": "solo", "stars": n} | {"op": "buy", "id": x} | {"op": "crates", "count": n}.
## The owner console sends {"op": "admin", "stars": n, "unlocked": [...]}; the server takes it from ADMIN_USERS only.
## False for a guest (their Stars stay local) or before the account's progress was loaded.
## An owner console edit ("admin" op) did not go through: status 0 = no answer, else the server's HTTP status.
signal admin_failed(status: int)


## Owner console: edit or undo every saved wallet (POST /admin/wallets). Adds the op_id to the answer and applies
## this account's own new wallet.
func admin_wallets(body: Dictionary) -> Dictionary:
	var o := body.duplicate()
	o["op_id"] = "%x-%x" % [Time.get_unix_time_from_system() * 1000.0, randi()]
	var r: Dictionary = await api.admin_wallets(o)
	r["op_id"] = o.op_id
	var d = r.get("data", {})
	if r.get("ok", false) and d is Dictionary and d.get("wallet") is Dictionary:
		_apply_wallet(d.wallet)
	return r


func wallet_op(op: Dictionary) -> bool:
	if not active():
		return false
	var q := _queue()
	if q.size() >= 64:
		return false
	var o := op.duplicate()
	o["op_id"] = "%x-%x" % [Time.get_unix_time_from_system() * 1000.0, randi()]
	q.append(o)
	g.write_save_file()
	_op_wait = 0.0
	_send_ops()
	return true


func _send_ops() -> void:
	if _op_busy or not active():
		return
	var q := _queue()
	if q.is_empty():
		return
	_op_busy = true
	var o: Dictionary = q[0]
	var r: Dictionary = await api.wallet_op(o)
	_op_busy = false
	var status := int(r.get("status", 0))
	if str(o.get("op", "")) == "admin" and not r.get("ok", false):
		admin_failed.emit(status)
	if r.get("ok", false) or (status >= 400 and status < 500 and status != 401 and status != 429):
		q.pop_front()  # answered (or refused for good: a bad request is not retried)
		g.write_save_file()
		var d = r.get("data", {})
		if r.get("ok", false) and d is Dictionary:
			_apply_wallet(d)
			if d.get("result") is Dictionary:
				wallet_changed.emit(d.result)
			if q.is_empty():
				applied.emit()
		_send_ops()
	else:
		_op_wait = RETRY_S  # offline or busy: try again later
		if status == 401:
			api.clear_session()


## Ask the server for the wallet again (after an online match the match server pays the Stars).
func refresh_wallet() -> void:
	if not active():
		return
	_wallet_t = 0.0
	var r: Dictionary = await api.get_wallet()
	if r.get("ok", false):
		var before := [g.save.get("stars"), JSON.stringify(g.save.get("unlocked"))]
		_apply_wallet(r.get("data", {}))
		if [g.save.get("stars"), JSON.stringify(g.save.get("unlocked"))] != before:
			applied.emit()  # (only on a change: this runs every half minute)


## After startup or a login: the account's stored progress replaces this browser's. Offline: keep playing locally,
## nothing is pushed until a pull has worked.
func pull() -> void:
	if _pulling or not active():
		return
	_pulling = true
	_pulled = false
	var me: Dictionary = await api.me()
	var got: Dictionary = {}
	if me.get("ok", false):
		got = await api.get_progress()
	_pulling = false
	if not me.get("ok", false) or not got.get("ok", false):
		if int(me.get("status", 0)) == 401:
			api.clear_session()
		_wait = RETRY_S
		_dirty = false
		return
	var name := str(me.data.get("username", ""))
	var stored = got.data.get("data", {})
	if got.data.get("wallet") is Dictionary:
		_has_wallet = true
	var owner := str(g.save.settings.get("progress_owner", ""))
	if owner != "" and owner != name:
		g.save["wallet_q"] = []  # another account's waiting operations never go out under this one
	if stored is Dictionary and not (stored as Dictionary).is_empty():
		_apply(stored)
	else:
		if owner != "" and owner != name:
			_reset_local()  # the progress here belongs to another account
	_apply_wallet(got.data.get("wallet", null))
	g.save.settings["progress_owner"] = name
	g.write_save_file()
	_pulled = true
	_last_sent = ""
	_dirty = true  # (sends the baseline when the server had nothing, and is a no-op when it matches)
	_wait = 0.0
	applied.emit()
	_send_ops()  # operations left from an earlier session


## Signed out of an account: the progress goes back to a fresh guest's (it lives on the server).
func on_logout() -> void:
	_pulled = false
	_dirty = false
	_last_sent = ""
	g.save["wallet_q"] = []
	if str(g.save.settings.get("progress_owner", "")) != "":
		_reset_local()
		g.save.settings.erase("progress_owner")
		g.write_save_file()
		applied.emit()


func flush() -> void:
	if not _queue().is_empty() and not _op_busy:
		await _send_ops()
	if _dirty and _pulled and active() and not _busy:
		await _push()


func _process(dt: float) -> void:
	if not _op_busy and _op_wait > 0.0:
		_op_wait -= dt
		if _op_wait <= 0.0:
			_send_ops()
	if _has_wallet and _pulled and active():
		_wallet_t += dt
		if _wallet_t >= WALLET_EVERY:
			refresh_wallet()
	if not _dirty or not _pulled or _busy or api == null:
		return
	_wait -= dt
	if _wait > 0.0:
		return
	if not active():
		_dirty = false
		return
	_push()


func _push() -> void:
	var p := _payload()
	var enc := JSON.stringify(p)
	if enc == _last_sent:
		_dirty = false
		return
	_busy = true
	var r: Dictionary = await api.put_progress(p)
	_busy = false
	if r.get("ok", false):
		_last_sent = enc
		_dirty = enc != JSON.stringify(_payload())  # changed while it was sending
		_wait = PUSH_DELAY_S
	else:
		_wait = RETRY_S  # offline / server busy: try again later
		if int(r.get("status", 0)) == 401:
			api.clear_session()
			_dirty = false


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_WINDOW_FOCUS_IN or what == NOTIFICATION_APPLICATION_RESUMED:
		_wallet_t = WALLET_EVERY
	if what == NOTIFICATION_WM_WINDOW_FOCUS_OUT or what == NOTIFICATION_APPLICATION_PAUSED or what == NOTIFICATION_WM_CLOSE_REQUEST:
		flush()
