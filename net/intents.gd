# Every intent a player can send, applied to the sim as nation `me` (solo: PLAYER; a server: the
# sender's nation). RWSession.send_intent is the solo entry point and calls this with PLAYER.
class_name NetIntents
extends RefCounted


static func apply(g, me: int, intent: Dictionary) -> void:
	match String(intent.get("type", "")):
		"spawn":
			if g._start_too_close(int(intent.get("tile", -1)), me):
				g.notify_to(me, "Too close to another nation's start", "info")  # (social distancing, owner 2026-12-22)
			else:
				g._place_start(int(intent.get("tile", -1)), me)
		"move_warship":
			move_warship(g, me, int(intent.get("uid", 0)), int(intent.get("tile", -1)))
		"attack":
			g.intent_attack(me, int(intent.get("tile", -1)), float(intent.get("ratio", 0.25)))
		"boat":
			g.launch_boat(me, int(intent.get("tile", -1)), float(intent.get("ratio", 0.25)))
		"build", "nuke":
			var k: int = RWGameState.BUILD_ID.get(String(intent.get("kind", "")), -1)
			if k >= 0 and String(intent.get("type", "")) == "nuke":
				if intent.has("icbm") and me > 0 and me < g.nations.size():
					g.nations[me]["icbm"] = bool(intent.icbm)  # this person's ICBM toggle (game/nukes.gd icbm_on)
				var n_amt := maxi(1, int(intent.get("amount", 1)))
				if g.try_build(k, int(intent.get("tile", -1)), me):
					for j in range(1, n_amt):
						g.queue_nuke(k, int(intent.get("tile", -1)), me, g.sim_atk.tick + j * g.NUKE_GAP_TICKS)
			elif k >= 0:
				for _i in maxi(1, int(intent.get("amount", 1))):
					if not g.try_build(k, int(intent.get("tile", -1)), me):
						break
		"reinforce":
			g.try_build(13, -1, me)
		"move_capital":
			if g.sim_cap != null and g.sim_cap.on:
				var why: String = g.sim_cap.move_capital(me, int(intent.get("tile", -1)))
				if why != "":
					g.notify_to(me, why, "info")
		"delete":
			g.delete_struct(me, int(intent.get("tile", -1)))
		"retreat":
			# upstream Sim.retreat(id, aid): the order names the attack by its id and only its attacker may recall it.
			# (Until 2026-12-02 the attacks panel sent the whole row as "attack", which a server refused for want of
			# attack_id, so its Retreat button did nothing online; owner report "retreat button doesn't work".)
			var aid := int(intent.get("attack_id", 0))
			for at in g.attacks:
				if int(at.get("aid", 0)) == aid and aid > 0 and int(at.a) == me:
					g.retreat(at)
					break
		"ally_request":
			g.propose_alliance(me, int(intent.get("target", 0)))
		"ally_break":
			var other_b := int(intent.get("target", 0))
			if g.allied(me, other_b):
				g.break_alliance(me, other_b)
		"donate":
			var to := int(intent.get("target", 0))
			var mine_t: float = float(g.nations[me].troops)
			if g.allied(me, to) and mine_t > 0:
				g.donate(me, to, clampf(float(intent.get("troops", 0.0)) / mine_t, 0.0, 1.0))
		"donate_gold":
			var to_g := int(intent.get("target", 0))
			if g.allied(me, to_g):
				g.donate_gold(me, to_g, 0.25)
		"ally_reply":
			var who := int(intent.get("target", 0))
			if not g.ally_reply(me, who, bool(intent.get("accept", false))) and bool(intent.get("accept", false)):
				g.notify_to(me, "That alliance request has expired", "info")
		"ally_extend":
			var other := int(intent.get("target", 0))
			if g.allied(me, other):
				var r: String = g.extend_alliance(me, other)
				if r == "asked":
					if g.ai_answers(other):  # (Sim.ally_extend: only an AI ally answers on its own; a person gets the card)
						g.ally_extensions.append([g.sim_atk.tick + (1 if g.kind_of(other) == SimRules.KIND_TRIBE else g.rng.randi_range(20, 45)), me, other])
					g.notify_to(me, "Asked %s to renew the alliance" % g._nname_to(other, me), "info")
				elif r == "":
					g.notify_to(me, "The alliance can't be renewed now", "info")
		_:
			pass


static func move_warship(g, me: int, uid: int, tile: int) -> String:
	for ws in g.warships:
		if int(ws.get("uid", 0)) == uid:
			if int(ws.o) != me:
				return "Not your warship"
			return g.order_warship(ws, tile)
	return "That warship is gone"
