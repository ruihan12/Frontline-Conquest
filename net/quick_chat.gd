# Quick chat (owner request 2026-12-07; upstream OpenFront has emoji and quick-chat executions, RoWorld neither).
# Preset phrases only, so there is no free text to filter. A phrase goes to allies and teammates, or to everybody
# when `all`; a `ping` phrase may carry the sender's cursor tile, shown as a floating marker on the map.
# Wire: C_QCHAT {id, tile} to the host (net/mp_host.gd qchat_from validates, rate-limits and fans out), S_EVENT
# {type: qchat, actor, id, tile} to each recipient (an older client ignores the unknown event type).
class_name QuickChat
extends RefCounted

const PHRASES := [
	{"text": "Help!", "all": false, "ping": true},
	{"text": "Attack here", "all": false, "ping": true},
	{"text": "Need troops", "all": false, "ping": false},
	{"text": "Nuke incoming!", "all": false, "ping": true},
	{"text": "Defend this spot", "all": false, "ping": true},
	{"text": "Target them", "all": false, "ping": true},
	{"text": "Retreat!", "all": false, "ping": false},
	{"text": "Hold the line", "all": false, "ping": false},
	{"text": "Wait for me", "all": false, "ping": false},
	{"text": "Thanks", "all": true, "ping": false},
	{"text": "Sorry", "all": true, "ping": false},
	{"text": "Ally?", "all": true, "ping": false},
	{"text": "Let's trade", "all": true, "ping": false},
	{"text": "Stop attacking me", "all": true, "ping": false},
	{"text": "Good game", "all": true, "ping": false},
	{"text": "Well played", "all": true, "ping": false},
]

const GAP_MS := 2000   # one phrase per this long, with a burst of BURST
const BURST := 3


static func valid(id) -> bool:
	return id is int and id >= 0 and id < PHRASES.size()


static func text_of(id: int) -> String:
	return str(PHRASES[id].text) if valid(id) else ""


static func is_all(id: int) -> bool:
	return valid(id) and bool(PHRASES[id].all)


static func is_ping(id: int) -> bool:
	return valid(id) and bool(PHRASES[id].ping)


## Shows a received phrase on this screen: a note "<name>: <phrase>" and, for a ping, a marker over the tile.
static func show(g, actor: int, id: int, tile: int) -> void:
	if not valid(id) or actor <= 0 or actor >= g.nations.size():
		return
	if bool(g.save.get("settings", {}).get("qchat_off", false)):
		return
	var who: String = str(g.nations[actor].name)
	g.notify("%s: %s" % [who, text_of(id)], "info")
	if tile >= 0 and is_ping(id) and tile < g.W * g.H:
		g.add_float(Vector2(tile % g.W, tile / g.W) * g.TS, "! " + text_of(id), Color(1.0, 0.85, 0.3))
