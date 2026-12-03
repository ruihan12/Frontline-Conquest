# Low-memory mode (owner 2026-12-03: phones crash; "1 2 and 3", then "all of the mem changes should be applied when
# auto quality is on" = phones plus slow devices): only with the Auto quality switch on, for phones and for any device
# where auto quality has had to lower the quality (remembered until the switch is toggled). ?lowmem=1 / ?lowmem=0 force
# it. It turns off the title's live demo match, renders at most 1.5 device px per CSS px and starts solo games with
# fewer tribes. Online matches keep the server's world.
extends RefCounted

const DPR_CAP := 1.5
const TRIBE_SHARE := 0.35

static var auto := true   # the Auto quality switch (configure)
static var slow := false  # auto quality has had to step down on this device (save.settings.low_mem_slow)
static var _phone := -1
static var _forced := ""  # ?lowmem


## phone = a touch screen whose short side is under 600 CSS px (tablets and laptops are above), or a touch device
## that says it has 3 GB or less.
static func rule(touch: bool, short_side: float, mem_gb: float, query: String) -> bool:
	if query == "1":
		return true
	if query == "0":
		return false
	return touch and ((short_side > 0.0 and short_side < 600.0) or (mem_gb > 0.0 and mem_gb <= 3.0))


## The saved switches: save.settings.quality_auto (default on) and low_mem_slow.
static func configure(settings: Dictionary, auto_allowed := true) -> void:
	auto = auto_allowed and bool(settings.get("quality_auto", true))
	slow = bool(settings.get("low_mem_slow", false))


static func on() -> bool:
	if _phone < 0:
		_phone = 0
		if OS.has_feature("web"):
			var v = JavaScriptBridge.eval("""(function(){try{
				var t=(navigator.maxTouchPoints||0)>0&&matchMedia('(pointer:coarse)').matches;
				return [t?1:0,Math.min(screen.width,screen.height),navigator.deviceMemory||0,new URLSearchParams(location.search).get('lowmem')||''].join('|');
			}catch(e){return '0|0|0|'}})()""", true)
			var p := str(v).split("|")
			if p.size() == 4:
				_forced = p[3]
				if rule(p[0] == "1", float(p[1]), float(p[2]), ""):
					_phone = 1
	if _forced == "1":
		return true
	if _forced == "0" or not auto:
		return false
	return _phone == 1 or slow
