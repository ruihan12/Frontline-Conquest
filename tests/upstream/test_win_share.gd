# World control / domination.
# Upstream:
#   Rules.luau:1057-1058  WIN_SHARE = 0.8  ("80 % of the land that is not fallout")
#   SimState.luau:610-611  land_share = tiles / contestable_count  (does not exclude fallout)
#   UICtx.luau:1324-1337  win_share = tiles / max(contestable_count - fallout_count, 1)
#   Sim.luau:1699  _check_victory: bt >= WIN_SHARE * (contestable_count - fallout_count)
# CUSTOM (owner requests 2026-11-28): the goal is 95 % ("make the new win goal 95%"), and fallout counts toward every
# player's share ("also make fallout included in the 95%", "1, counts for me"):
#   win_share = (tiles + fallout) / max(contestable, 1);  dominates: tiles + fallout >= 0.95 * contestable.
# Fallout tiles are never owned (conquering a tile clears its fallout), so nothing is counted twice.
extends RefCounted

func run(H) -> void:
	H.section("world control / win share", "Sim.luau:_check_victory / UICtx.win_share")
	H.intentional("win goal 95% (upstream 0.8) with fallout counted toward the share (upstream: left out of the denominator); owner custom", "checked below")
	H.expect_eq(SimRules.WIN_SHARE, 0.95, "WIN_SHARE 0.95 (upstream 0.8)")

	# No fallout: land_share == win_share, 95 of 100 is exactly the goal.
	H.expect_near(SimRules.land_share(95, 100), 0.95, 1e-12, "land_share 95/100 = 0.95")
	H.expect_near(SimRules.win_share(95, 100, 0), 0.95, 1e-12, "win_share 95/100 with 0 fallout = 0.95")
	H.expect(SimRules.dominates(95, 100, 0), "95 tiles dominate 100 contestable, 0 fallout")
	H.expect(not SimRules.dominates(94, 100, 0), "94 tiles do not dominate 100 contestable")
	H.expect(not SimRules.dominates(80, 100, 0), "80 tiles (upstream's goal) no longer win")

	# Fallout counts toward the share: 75 owned + 20 fallout of 100 land = 0.95; land_share stays 0.75.
	H.expect_near(SimRules.land_share(75, 100), 0.75, 1e-12, "land_share ignores fallout (75/100)")
	H.expect_near(SimRules.win_share(75, 100, 20), 0.95, 1e-12, "win_share (75+20)/100 = 0.95")
	H.expect(SimRules.dominates(75, 100, 20), "75 tiles + 20 fallout dominate 100 land")
	H.expect(not SimRules.dominates(74, 100, 20), "74 tiles + 20 fallout do not")
	H.expect(not SimRules.dominates(75, 100, 0), "75 tiles without fallout do not")
	# (upstream's tiles / (land - fallout) would give 75/80 = 0.9375: the custom is easier with fallout around)
	H.expect(SimRules.win_share(75, 100, 20) > 75.0 / 80.0, "fallout helps more than upstream's denominator")

	# Spreading fallout only (owned tiles unchanged) raises win_share.
	var before := SimRules.win_share(40, 200, 0)
	var after := SimRules.win_share(40, 200, 50)
	H.expect(after > before, "win_share rises as fallout spreads (40/200=%.3f -> 90/200=%.3f)" % [before, after])
	H.expect_near(after, 90.0 / 200.0, 1e-12, "(40 + 50) / 200 exact")

	# Denominator floors at 1 (no land).
	H.expect_near(SimRules.win_share(0, 0, 0), 0.0, 1e-12, "no land -> 0")
	H.expect_near(SimRules.win_share(0, 10, 10), 1.0, 1e-12, "all land irradiated: everyone's share is the fallout (10/10)")

	# Exact comparison (float product, not pre-rounded).
	H.expect(SimRules.dominates(95, 100, 0), "tiles + fallout >= 0.95 * 100")
	H.expect(float(95) >= SimRules.WIN_SHARE * float(100), "integer tiles vs 0.95 * contestable")
