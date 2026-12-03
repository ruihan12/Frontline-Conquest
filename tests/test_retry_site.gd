# RETRY rate limit (net/party_net_model.gd) and the preview-tunnel host rule (net/site.gd).
extends SceneTree


func _initialize() -> void:
	var Site = load("res://net/site.gd")
	var ok := true
	ok = ok and Site.tunnel_of("a-b-c.trycloudflare.com") == "a-b-c.trycloudflare.com"
	ok = ok and Site.tunnel_of("frontline.henrymc.org") == "" and Site.tunnel_of("evil.com/x.trycloudflare.com") == ""
	ok = ok and Site.ws_url("wss://x/ws") == "wss://x/ws"  # (not a web build)
	var m = load("res://net/party_net_model.gd").new(null, "ws://127.0.0.1:1", "T")
	ok = ok and m.retry_wait() == 0.0 and m.retry_now() == true
	ok = ok and m.retry_now() == false and m.retry_wait() > 4.0
	m.online = true
	m._manual_msec = -100000
	ok = ok and m.retry_now() == false
	print("RETRY_SITE_TEST ", "PASS" if ok else "FAIL")
	quit(0 if ok else 1)
# (stale invite entries are checked in test_stale_invites.gd)
