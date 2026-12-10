# Online waiting room: upstream TitleScreen's queue card (_build_queue, the "match" branch of _refresh_mp, and
# _countdown_ticks), shown over the match's map while a public match's room is open, before the shared spawn phase.
# PUBLIC MATCH · WORLD (TEAM GAME · QUADS · ...), "Match starts in 0:42", "3 / 8 players:  a, b, c", Vote to start
# (two thirds of the players start it in 10 s; a press takes the vote back), Leave match. The queue sound plays as
# it opens, BedWars' countdown ticks over the last 10 s.
# Fed by the server's S_LOBBY packets (g.net_lobby, net/mp_host.gd _lobby_dict); Vote and Leave act through main.gd
# (net_client.send_vote, _to_menu).
# Port's own: it sits over the match's map (a join opens the round here at once), and CUSTOM (owner 2026-11-29,
# "Should be at least 2 people for matches") "Waiting for another player" while the server holds the countdown.
class_name WaitingRoom
extends Control

const TeamsC = preload("res://net/teams.gd")
const LOBBY_SECS := 60.0
## BedWars' countdown: its tick each second over the last TICK_FROM_S before the match starts.
const TICK_FROM_S := 10

var ctx: UICtx
var g
var panel: GlassPanel
var _title: Label
var _status: Label
var _players: Label
var _commander = preload("res://client/ui/top_commander_card.gd").new()
var _vote: Button
var _leave: Button
var _accum := 0.0
var _tick_sec := -1
var _was_open := false
## (local clock) when the last S_LOBBY arrived, to count down between packets
var _lb_ref = null
var _lb_msec := 0


func _init(c: UICtx, game) -> void:
	ctx = c
	g = game
	name = "WaitingRoom"
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var T := UITheme
	panel = GlassPanel.new(26.0, 22.0, 18, true, 28)
	add_child(panel)
	var v := T.vbox(10)
	panel.add_child(v)
	var h := T.hbox(12)
	var uic := T.icon_rect("users", 26.0, T.CYAN)
	uic.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	h.add_child(uic)
	_title = T.label("JOINING MULTIPLAYER", 18, 800, T.TEXT, 2)
	_title.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	h.add_child(_title)
	v.add_child(h)
	_status = T.label("Contacting the server…", 14, 600, T.AMBER)
	v.add_child(_status)
	_players = T.label("", 12, 500, T.TEXT_2)
	_players.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_players.custom_minimum_size = Vector2(340, 0)
	v.add_child(_players)
	v.add_child(_commander)
	_vote = T.button("Vote to start", "PrimaryButton", "play", 44.0)
	_vote.pressed.connect(_on_vote)
	_vote.visible = false
	v.add_child(_vote)
	_leave = T.button("Leave match", "GlassButton", "exit", 44.0)
	_leave.pressed.connect(func() -> void: g._to_menu())
	v.add_child(_leave)
	visible = false
	visibility_changed.connect(func() -> void:
		if visible and not _was_open:
			ctx.sfx("queue_start")  # (Airship BedWars' queue sound: the waiting room opens)
		_was_open = visible
		if not visible:
			_tick_sec = -1)


## The top verified commander on this hub (party model), shown in the room; empty hides the card.
func set_top_commander(row: Dictionary) -> void:
	_commander.show_inline(row)


func _lobby() -> Dictionary:
	var lb = g.net_lobby
	if not is_same(lb, _lb_ref):
		_lb_ref = lb
		_lb_msec = Time.get_ticks_msec()
	return lb if lb is Dictionary else {}


func _on_vote() -> void:
	var lb := _lobby()
	if g.net_client != null:
		g.net_client.send_vote(not bool(lb.get("voted", false)))


## Is the room up: online viewer, spawn stage, the server says the lobby is open.
func should_show() -> bool:
	return g.net_remote and g.state == "pick" and bool(_lobby().get("on", false))


## Seconds left on the room's countdown, counted down between the server's packets.
func countdown() -> float:
	var lb := _lobby()
	var left := maxf(0.0, float(lb.get("left", 0.0)))
	if bool(lb.get("waiting", false)):
		return left
	return maxf(0.0, left - float(Time.get_ticks_msec() - _lb_msec) / 1000.0)


func refresh() -> void:
	var lb := _lobby()
	var T := UITheme
	# a team game says so: "TEAM GAME · QUADS · FOUR ISLANDS", "TEAM GAME · 3 TEAMS · ..."
	var kind := "PUBLIC MATCH"
	if bool(lb.get("team", false)):
		var tm := TeamsC.label(lb.get("teams", "")) if lb.get("teams") != null else ""
		kind = "TEAM GAME" + ("  ·  " + tm.to_upper() if tm != "" else "")
	# port's own: a rated room says so ("RANKED MATCH", "RANKED TEAM GAME · DUOS")
	if bool(lb.get("ranked", false)):
		kind = "RANKED " + ("MATCH" if kind == "PUBLIC MATCH" else kind)
	_title.text = kind + "  ·  " + UIMaps.name_of(g).to_upper()
	var n := int(lb.get("players", 0))
	var maxp := int(lb.get("max", 0))
	var votes := int(lb.get("votes", 0))
	var need := maxi(int(lb.get("need", 1)), 1)
	var started := bool(lb.get("vote_started", false))
	var waiting := bool(lb.get("waiting", false))
	var cd := T.fmt_time(ceilf(countdown()))
	if waiting:
		_status.text = "Waiting for another player"  # (a team game: it needs two people; a free-for-all counts down from the first)
	elif started:
		_status.text = "Voted to start  ·  starting in " + cd
	else:
		_status.text = "Match starts in " + cd
	var names: Array = lb.get("names", []) if lb.get("names") is Array else []
	var head := ("%d / %d players" % [n, maxp]) if maxp > 0 else ("%d players" % n)
	var listed := ", ".join(names.map(func(x) -> String: return str(x)))
	if names.size() < n and names.size() > 0:
		listed += " +%d" % (n - names.size())
	_players.text = (head + ":  " + listed) if n > 0 and listed != "" else head
	# vote to start: two thirds of the players here start the match in 10 s (MPHost.VOTE_SHARE)
	_vote.visible = true
	var tally := "%d / %d" % [mini(votes, need), need]
	var min_players := int(lb.get("vote_min", 2))
	var humans := int(lb.get("humans", n))  # (n also counts the bot players shown joining)
	var solo_in := float(lb.get("solo_in", -1.0))
	var lonely := humans < min_players
	if started:
		_vote.text = "Starting…"
	elif lonely:
		_vote.text = ("Vote to start needs %d players  ·  or alone in %ds" % [min_players, int(ceil(solo_in))]) if solo_in > 0.0 else ("Vote to start needs %d players" % min_players)
	elif bool(lb.get("voted", false)):
		_vote.text = "Voted  ·  " + tally + "  (tap to undo)"
	else:
		_vote.text = "Vote to start  ·  " + tally
	_vote.disabled = started or (lonely and not bool(lb.get("voted", false)))
	_place()


func _place() -> void:
	var bottom := (40.0 if not ctx.compact else 20.0) + ctx.insets.w
	panel.custom_minimum_size = Vector2(minf(ctx.vp.x - 24.0, 560.0) if ctx.compact else 0.0, 0)
	panel.anchor_left = 0.5
	panel.anchor_right = 0.5
	panel.anchor_top = 1.0
	panel.anchor_bottom = 1.0
	panel.grow_horizontal = Control.GROW_DIRECTION_BOTH
	panel.grow_vertical = Control.GROW_DIRECTION_BEGIN
	panel.offset_left = 0.0
	panel.offset_right = 0.0
	panel.offset_top = -bottom
	panel.offset_bottom = -bottom
	panel.reset_size()


func apply_layout() -> void:
	_place()


## BedWars' countdown: its tick each second over the last TICK_FROM_S, its numbered ticks over the last five,
## its start sound at zero (upstream TitleScreen._countdown_ticks).
func _countdown_ticks() -> void:
	var lb := _lobby()
	if not visible or bool(lb.get("waiting", false)):
		_tick_sec = -1
		return
	var sec := ceili(countdown())
	var prev := _tick_sec
	if sec == prev:
		return
	_tick_sec = sec
	# (the first reading only arms it; a countdown that jumps back up doesn't tick)
	if prev < 0 or sec >= prev or sec > TICK_FROM_S:
		return
	if sec <= 0:
		ctx.sfx("countdown_gamestart", -2.0, 0.0)
	elif sec <= 5:
		ctx.sfx("countdown_tick_%d" % sec, -2.0, 0.0)
	else:
		ctx.sfx("tick", -6.0, 0.0)


func _process(delta: float) -> void:
	if not visible:
		return
	_countdown_ticks()
	_accum += delta
	if _accum >= 0.1:
		_accum = 0.0
		refresh()
