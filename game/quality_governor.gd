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

const MAX_LEVEL := 3
const SLOW_S := 0.024      # smoothed frame time over this (about 42 fps) counts as slow
const FAST_S := 0.0175     # under this (about 57 fps) counts as comfortable
const HOLD_DOWN_S := 3.0
const HOLD_UP_S := 15.0
const COOLDOWN_S := 6.0
const SPIKE_S := 0.25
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


## Feed one frame. `dt` is the real frame time in seconds; `work_us` the frame's own work time in us (optional, readout only).
## Returns true when `level` changed on this call.
func feed(dt: float, work_us: int = 0) -> bool:
	if not enabled:
		return false
	if dt <= 0.0 or dt > SPIKE_S:
		return false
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


func reset() -> void:
	level = 0
	_slow_t = 0.0
	_fast_t = 0.0
	_cool = COOLDOWN_S
	_primed = false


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
