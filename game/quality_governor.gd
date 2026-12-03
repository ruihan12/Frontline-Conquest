class_name QualityGovernor
extends RefCounted
## Auto quality for slow machines (owner ask 2026-12-01: a Chromebook or Pentium should play smoothly).
## Pure logic, no engine calls: main.gd feeds it every frame's real delta and applies `level` (main.gd _gov_apply).
##   level 0   as the player set it (the governor never touches a good machine: it only reacts to slow frames)
##   level 1   name plates re-place every 0.25 s (was 0.1 s) and redraw at 10 Hz; effects drop one quality step
##   level 2   plates every 0.5 s, 5 Hz redraw; effects drop two steps
##   level 3   (floor) plates every 1 s, 4 Hz redraw; effects at the lowest step; reduced render size; optional 30 fps cap (web)
## Down: the smoothed frame time stays over SLOW_S for HOLD_DOWN_S. Up: it stays under FAST_S for HOLD_UP_S.
## After any change nothing moves for COOLDOWN_S, so a change can never flap. Frames over SPIKE_S (tab hidden,
## a map load) are ignored. It saves nothing: the player's own quality setting is untouched.
## Never during a match (owner, 2026-12-02: "auto quality shouldn't change during matches"): main.gd freezes it from
## the spawn phase to the end screen, so a match keeps the level the title screen measured.

const MAX_LEVEL := 3
const SLOW_S := 0.024      # smoothed frame time over this (about 42 fps) counts as slow
const FAST_S := 0.0175     # under this (about 57 fps) counts as comfortable
const HOLD_DOWN_S := 3.0
const HOLD_UP_S := 15.0
const COOLDOWN_S := 6.0
const SPIKE_S := 0.25
const SPIKE_RUN := 3        # this many long frames in a row are real, not a hitch
const CRAWL_S := 0.1        # smoothed frame time over this (under 10 fps): go straight to the floor
const EMA_K := 0.08

var enabled := true
var level := 0
var ema := 0.0166           # smoothed frame time, s
var work_ms := 0.0           # smoothed work time per frame, ms (readout only)
var changes := 0            # how many level changes happened
var _slow_t := 0.0
var _fast_t := 0.0
var _cool := COOLDOWN_S
var hold_floor := false     # true while a 30 fps cap runs at the floor: frame times look better than they are, so never step up
var _primed := false
var _spikes := 0
var frozen := false         # true while a match is played: the level holds and frames are not judged (set_frozen)


## Feed one frame. `dt` is the real frame time in seconds; `work_us` the frame's own work time in us (optional, readout only).
## Returns true when `level` changed on this call.
func feed(dt: float, work_us: int = 0) -> bool:
	if not enabled or frozen:
		return false
	if dt <= 0.0:
		return false
	if dt > SPIKE_S:
		# One long frame (a tab switch, a map load) is ignored; three in a row is a machine running at a few
		# fps, which is exactly what this must react to (a Chromebook measured 0.02 TPS, 2026-12-01).
		_spikes += 1
		if _spikes < SPIKE_RUN:
			return false
		dt = minf(dt, 1.0)
	else:
		_spikes = 0
	if not _primed:
		_primed = true
		ema = dt
	else:
		ema += (dt - ema) * EMA_K
	if work_us > 0:
		work_ms += (float(work_us) / 1000.0 - work_ms) * EMA_K
	_cool = maxf(0.0, _cool - dt)
	if ema > SLOW_S:
		_slow_t += dt
		_fast_t = 0.0
	elif ema < FAST_S and not hold_floor:
		_fast_t += dt
		_slow_t = 0.0
	else:
		_slow_t = 0.0
		_fast_t = 0.0
	if ema > CRAWL_S and _slow_t >= 1.0 and level < MAX_LEVEL:
		return _step_to(MAX_LEVEL)
	if _cool > 0.0:
		return false
	if _slow_t >= HOLD_DOWN_S and level < MAX_LEVEL:
		return _step_to(level + 1)
	if _fast_t >= HOLD_UP_S and level > 0:
		return _step_to(level - 1)
	return false


func _step_to(l: int) -> bool:
	level = clampi(l, 0, MAX_LEVEL)
	_slow_t = 0.0
	_fast_t = 0.0
	_cool = COOLDOWN_S
	changes += 1
	return true


## Turn it off (level back to 0) or on. The caller re-applies level 0 when this returns true.
func set_enabled(on: bool) -> bool:
	if on == enabled:
		return false
	enabled = on
	var was := level
	_slow_t = 0.0
	_fast_t = 0.0
	if not on:
		level = 0
	return level != was


## Hold the level (a match is being played) or let it move again (title, menus, end screen). Either way the
## frame history starts over, and after a hold the settle time runs again before the first change.
func set_frozen(on: bool) -> void:
	if on == frozen:
		return
	frozen = on
	_slow_t = 0.0
	_fast_t = 0.0
	_spikes = 0
	_primed = false
	if not on:
		_cool = COOLDOWN_S


func reset() -> void:
	level = 0
	_slow_t = 0.0
	_fast_t = 0.0
	_cool = COOLDOWN_S
	_primed = false
	_spikes = 0


## The effects quality cap (0..3) for a level: draw_helpers _q() uses min(saved quality, this).
static func qual_cap(lvl: int) -> int:
	return clampi(3 - lvl, 0, 3) if lvl > 0 else 3


## Name plate placement interval (s, real time) and redraw interval for a level.
static func names_place_s(lvl: int) -> float:
	return [0.1, 0.25, 0.5, 1.0][clampi(lvl, 0, MAX_LEVEL)]


static func names_redraw_s(lvl: int) -> float:
	return [0.05, 0.1, 0.2, 0.25][clampi(lvl, 0, MAX_LEVEL)]


func label() -> String:
	return "auto q%d" % level if enabled else "auto off"


## The sim's per-frame slice when frames are very slow. The normal slice is 40% of a 2-100 ms frame, capped at
## `cap` (8 ms on the web): at 2 s a frame that is 8 ms of sim per 2 s, so a machine that draws at 0.5 fps ticked
## at 0.02 a second. A frame that long is the renderer's doing, so the sim may take up to half of it.
static func slow_frame_budget_us(raw_frame_s: float, cap_us: int) -> int:
	if raw_frame_s <= 0.1:
		return cap_us
	return clampi(int(raw_frame_s * 1.0e6 * 0.5), cap_us, 600000)
