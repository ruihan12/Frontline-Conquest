# TURN relay credentials for player-hosted Casual (net/party_service.gd _go_p2p), from Cloudflare Realtime TURN.
# Friends behind strict NATs can't reach the host's browser directly; a TURN relay carries their link instead.
# The TURN key is a long-term secret: it stays on the game server (FRONTLINE_TURN_KEY_ID / FRONTLINE_TURN_KEY_TOKEN
# in /home/opc/frontline-server/server.env, never in the repo, never sent to a browser, never logged). For each p2p go the server
# asks Cloudflare for short-lived credentials (ttl FRONTLINE_TURN_TTL seconds, default 12 h, at most 48 h) and hands
# those to the party with the go; they stop working on their own when the ttl runs out.
#   POST https://rtc.live.cloudflare.com/v1/turn/keys/<key id>/credentials/generate-ice-servers
#   Authorization: Bearer <key token>       {"ttl": 43200}   ->  201 {"iceServers": [{urls, username?, credential?}]}
# If the request fails or takes too long the go goes out with the plain STUN list, as before TURN.
class_name TurnIce
extends Node

const URL := "https://rtc.live.cloudflare.com/v1/turn/keys/%s/credentials/generate-ice-servers"
const TTL_DEFAULT := 43200
const TTL_MAX := 172800  # Cloudflare's limit (48 h)
const TIMEOUT_S := 5.0
const MAX_IN_FLIGHT := 4
const MAX_SERVERS := 8
const MAX_URLS := 12

var key_id := ""
## the endpoint, %s = key id (tools point it at a local stand-in)
var url_fmt := URL
var _token := ""
var ttl := TTL_DEFAULT
var in_flight := 0
## tests: (done: Callable) -> void replaces the HTTP request; done takes the response's code and body text
var request_fn := Callable()


## Reads the key from the environment; false (and TURN off) when it isn't set.
func configure_from_env() -> bool:
	return configure(OS.get_environment("FRONTLINE_TURN_KEY_ID"), OS.get_environment("FRONTLINE_TURN_KEY_TOKEN"),
		int(OS.get_environment("FRONTLINE_TURN_TTL")) if OS.has_environment("FRONTLINE_TURN_TTL") else TTL_DEFAULT)


func configure(id: String, token: String, ttl_s: int = TTL_DEFAULT) -> bool:
	id = id.strip_edges()
	token = token.strip_edges()
	# a Cloudflare key id is 32 hex characters; anything else would be pasted into the URL path
	if id.length() != 32 or not id.is_valid_hex_number() or token.is_empty():
		key_id = ""
		_token = ""
		return false
	key_id = id
	_token = token
	ttl = clampi(ttl_s, 600, TTL_MAX)
	return true


func enabled() -> bool:
	return key_id != "" and _token != ""


## Fresh ICE servers for one party: done.call(servers: Array), [] when TURN is off or the request failed (the caller
## then uses its STUN list).
func fetch(done: Callable) -> void:
	if not enabled() or in_flight >= MAX_IN_FLIGHT:
		done.call([])
		return
	in_flight += 1
	var finish := func(code: int, text: String) -> void:
		in_flight -= 1
		var servers := parse(text) if code >= 200 and code < 300 else []
		if servers.is_empty():
			print("MPSERVER turn credentials failed (HTTP %d): STUN only for this party" % code)
		done.call(servers)
	if request_fn.is_valid():
		request_fn.call(finish)
		return
	var req := HTTPRequest.new()
	req.timeout = TIMEOUT_S
	add_child(req)
	req.request_completed.connect(func(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
		req.queue_free()
		finish.call(code if result == HTTPRequest.RESULT_SUCCESS else 0, body.get_string_from_utf8()))
	var err := req.request(url_fmt % key_id, ["Authorization: Bearer " + _token, "Content-Type: application/json"],
		HTTPClient.METHOD_POST, JSON.stringify({"ttl": ttl}))
	if err != OK:
		req.queue_free()
		finish.call(0, "")


## Cloudflare's answer as ICE servers for WebRTCPeerConnection.initialize: {"iceServers": [...]} (or the older
## generate endpoint's single object). Keeps only well-formed entries and drops the port-53 urls, which browsers
## block (Cloudflare's own note: they time out there). [] when nothing usable is left or no entry is a TURN server.
static func parse(text: String) -> Array:
	var d: Variant = JSON.parse_string(text) if text.length() < 65536 else null
	if not (d is Dictionary):
		return []
	var list: Variant = (d as Dictionary).get("iceServers")
	if list is Dictionary:
		list = [list]
	if not (list is Array):
		return []
	var out: Array = []
	var has_turn := false
	for e in (list as Array).slice(0, MAX_SERVERS):
		if not (e is Dictionary):
			continue
		var urls: Variant = e.get("urls")
		if urls is String:
			urls = [urls]
		if not (urls is Array):
			continue
		var keep: Array = []
		for u in (urls as Array).slice(0, MAX_URLS):
			if u is String and _url_ok(u):
				keep.append(u)
		if keep.is_empty():
			continue
		var turn: bool = keep.any(func(u: String) -> bool: return u.begins_with("turn"))
		var s := {"urls": keep}
		if e.get("username") is String and e.get("credential") is String:
			s["username"] = str(e.username)
			s["credential"] = str(e.credential)
		elif turn:
			continue  # (a TURN url is useless without its credentials)
		has_turn = has_turn or turn
		out.append(s)
	return out if has_turn else []


static func _url_ok(u: String) -> bool:
	if not (u.begins_with("stun:") or u.begins_with("turn:") or u.begins_with("turns:")) or u.length() > 200:
		return false
	var hostport := u.split("?")[0]
	return not hostport.ends_with(":53")
