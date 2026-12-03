# A guest's name (owner 2026-12-03: "expanded to 5 digit letters and numbers"): "Guest_" and five of A-Z / 2-9, without
# the look-alikes I, O, 0 and 1. The account service makes the same (server/accounts/accounts/service.py guest()).
extends RefCounted

const CHARS := "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


static func make(rng: RandomNumberGenerator) -> String:
	var s := "Guest_"
	for i in 5:
		s += CHARS[rng.randi_range(0, CHARS.length() - 1)]
	return s
