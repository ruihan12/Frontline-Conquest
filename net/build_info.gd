# The build id a client sends in C_JOIN and the server logs (log only: a mismatch never rejects anyone).
# Release tools overwrite ID, e.g. `sed -i 's/^const ID := .*/const ID := "6ebfeb7"/' net/build_info.gd`
# (tools/build_web.sh and the Server Pack export are the places to do it).
extends RefCounted

const ID := "dev"
## The version players see (title screen, bottom right). Scheme, owner 2026-12-03: v1.<major update>.<minor
## update>.<patch>, starting at v1.0; every deployed build raises one of them.
const VERSION := "v1.2.3.10"


## The id as the wire carries it: letters, digits, dot, dash, underscore, at most 24 characters.
static func clean(v) -> String:
	var out := ""
	for c in str(v):
		var code: int = c.unicode_at(0)
		if (code >= 48 and code <= 57) or (code >= 65 and code <= 90) or (code >= 97 and code <= 122) or code == 46 or code == 45 or code == 95:
			out += c
		if out.length() >= 24:
			break
	return out
