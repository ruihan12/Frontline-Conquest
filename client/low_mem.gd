# Low-memory mode (owner 2026-12-03: phones crash; "1 2 and 3"): on for phones in the web build, ?lowmem=1 / ?lowmem=0
# force it. It turns off the title's live demo match, renders at most 1.5 device px per CSS px and starts solo games
# with fewer tribes. Online matches keep the server's world.
extends RefCounted

const DPR_CAP := 1.5
const TRIBE_SHARE := 0.35

static var _on := -1


## phone = a touch screen whose short side is under 600 CSS px (tablets and laptops are above), or a touch device
## that says it has 3 GB or less.
static func rule(touch: bool, short_side: float, mem_gb: float, query: String) -> bool:
	if query == "1":
		return true
	if query == "0":
		return false
	return touch and ((short_side > 0.0 and short_side < 600.0) or (mem_gb > 0.0 and mem_gb <= 3.0))


static func on() -> bool:
	if _on < 0:
		_on = 0
		if OS.has_feature("web"):
			var v = JavaScriptBridge.eval("""(function(){try{
				var t=(navigator.maxTouchPoints||0)>0&&matchMedia('(pointer:coarse)').matches;
				return [t?1:0,Math.min(screen.width,screen.height),navigator.deviceMemory||0,new URLSearchParams(location.search).get('lowmem')||''].join('|');
			}catch(e){return '0|0|0|'}})()""", true)
			var p := str(v).split("|")
			if p.size() == 4 and rule(p[0] == "1", float(p[1]), float(p[2]), p[3]):
				_on = 1
	return _on == 1
