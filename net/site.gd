# Which host the web build talks to. Served from a temporary *.trycloudflare.com preview tunnel it uses that same
# host for the game socket and the account API (the tunnel proxies /ws and /api/v1), so a network that can't reach
# frontline.henrymc.org still gets multiplayer; everywhere else, the fixed addresses (owner 2026-12-03: "the
# cloudflare link's multiplayer isn't working").
extends RefCounted


## "x-y-z.trycloudflare.com" when `host` is a preview tunnel, else "".
static func tunnel_of(host: String) -> String:
	var h := host.strip_edges().to_lower()
	if not h.ends_with(".trycloudflare.com"):
		return ""
	for c in h:
		if not "abcdefghijklmnopqrstuvwxyz0123456789-.".contains(c):
			return ""
	return h


static func _tunnel() -> String:
	if not OS.has_feature("web"):
		return ""
	var v = JavaScriptBridge.eval("String(window.location.hostname||'')", true)
	return tunnel_of(str(v)) if v != null else ""


static func ws_url(fallback: String) -> String:
	var t := _tunnel()
	return fallback if t == "" else "wss://%s/ws" % t


static func api_base(fallback: String) -> String:
	var t := _tunnel()
	return fallback if t == "" else "https://%s/api/v1" % t
