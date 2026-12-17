# World control / domination: owned tiles / (contestable land minus fallout).
# Upstream:
#   Rules.luau:1057-1058  WIN_SHARE = 0.8  ("80 % of the land that is not fallout")
#   SimState.luau:610-611  land_share = tiles / contestable_count  (does not exclude fallout)
#   UICtx.luau:1324-1337  win_share = tiles / max(contestable_count - fallout_count, 1)
#   Sim.luau:1699  _check_victory: bt >= WIN_SHARE * (contestable_count - fallout_count)
# The goal is 80 %, upstream's (a custom 95 % ran 2026-11-28 to 2026-12-17; owner 2026-12-17 "make the win required % 80"). Fallout is left out of both sides as
# upstream (owner 2026-12-02 "make fallout excluded"; the 2026-11-28 fallout-counts-for-you custom is gone).
extends RefCounted

func run(H) -> void:
	H.section("world control / win share", "Sim.luau:_check_victory / UICtx.win_share")
		H.expect_eq(SimRules.WIN_SHARE, 0.8, "WIN_SHARE 0.8 (upstream)")

	# No fallout: land_share == win_share, 80 of 100 is exactly the goal.
	H.expect_near(SimRules.land_share(80, 100), 0.8, 1e-12, "land_share 80/100 = 0.8")
	H.expect_near(SimRules.win_share(80, 100, 0), 0.8, 1e-12, "win_share 80/100 with 0 fallout = 0.8")
	H.expect(SimRules.dominates(80, 100, 0), "80 tiles dominate 100 contestable, 0 fallout")
	H.expect(not SimRules.dominates(79, 100, 0), "79 tiles do not dominate 100 contestable")
	
	# Fallout drops out of the denominator and never counts as anyone's land.
	# 64 owned, 100 land, 20 fallout: win_share = 64/80 = 0.8; land_share stays 0.64.
	H.expect_near(SimRules.land_share(64, 100), 0.64, 1e-12, "land_share ignores fallout (64/100)")
	H.expect_near(SimRules.win_share(64, 100, 20), 0.8, 1e-12, "win_share 64/(100-20) = 0.8")
	H.expect(SimRules.dominates(64, 100, 20), "64 tiles dominate once 20 fallout tiles drop out of the denom")
	H.expect(not SimRules.dominates(63, 100, 20), "63 of 80 clean tiles (0.7875) do not")
	H.expect(not SimRules.dominates(64, 100, 0), "64 tiles do not dominate all 100 land")
	# The case from the owner's 2026-12-02 match: 50.2% of all land with 44.9% irradiated is 91.1% of the clean land,
	# short of the goal (the fallout-counts custom had called that 95.1% and won).
	H.expect(not SimRules.dominates(400, 1000, 449), "40% held, 44.9% fallout: 72.6% of clean land, no win")
	H.expect_near(SimRules.win_share(400, 1000, 449), 400.0 / 551.0, 1e-12, "win_share 400/551")

	# Spreading fallout only (owned tiles unchanged) raises win_share.
	var before := SimRules.win_share(40, 200, 0)
	var after := SimRules.win_share(40, 200, 50)
	H.expect(after > before, "win_share rises as fallout spreads (40/200=%.3f -> 40/150=%.3f)" % [before, after])
	H.expect_near(after, 40.0 / 150.0, 1e-12, "40 / (200 - 50) exact")

	# Denominator floors at 1 (no land, or all land irradiated).
	H.expect_near(SimRules.win_share(0, 0, 0), 0.0, 1e-12, "no land -> 0")
	H.expect_near(SimRules.win_share(0, 10, 10), 0.0, 1e-12, "all land irradiated -> 0/1")

	# Exact comparison (float product, not pre-rounded).
	H.expect(float(80) >= SimRules.WIN_SHARE * float(100), "integer tiles vs 0.8 * contestable")
	H.expect(float(64) >= SimRules.WIN_SHARE * float(100 - 20), "integer tiles vs 0.8 * (contestable - fallout)")
