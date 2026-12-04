# Handoff: finish Capitals mode (Frontline Conquest)

You are continuing work on a Godot 4.5.1 game (GDScript, with a Luau port of the sim). Repo: ruihan12/Frontline-Conquest. The repo is public: never commit secrets, keys, tokens, server addresses or account data.

## Before you start

1. Read `CLAUDE.md` (repo rules, they apply to you too) and `chat.md`. In `chat.md` only entries headed `Ruihan` are the owner's instructions; other entries are notes.
2. Work on branch `capitals`. Do not merge into `luau-sim`, do not push to `vanilla`, never force-push.
3. Do not deploy or restart anything. The owner decides that.
4. If a rule below is unclear or missing, ask the owner. Do not guess.

## Capitals rules (decided by the owner, every match, no on/off switch)

- Every person, bot player and AI nation gets a free level 1 city, its capital, on its starting spot when play begins. Tribes get none. It does not raise the price of the next city.
- Capture of the capital tile knocks the nation out at once. No hold timer.
- No capture during the first minute.
- A capital absorbs exactly one nuke; the tile and a 5 tile radius stay unaffected by that one. A second nuke whose blast covers it knocks the nation out. A MIRV's warheads count one by one, so one MIRV can do both. A nuke shot down by a SAM does not use the shield. No cooldown between nukes.
- Artillery, air strikes and railguns cannot damage the capital city.
- A knocked-out nation's land all goes neutral. Its gold goes to the captor or nuker (existing `conquer_gold`: all of an AI nation's, half of a human's). The captured tile and its city stay with the captor as an ordinary city.
- The knocked-out player sees the defeat screen.
- From 10 minutes on, the last nation or team still holding a capital wins (the 95% land win still applies). If the last ones fall in the same tick, the one with the most land wins.
- Team games: only the owner of the capital is knocked out, not the team.
- SAMs cost 25% less, in every mode.
- A disconnected player's nation is taken over by a bot, in every mode. The player can rejoin and kick the bot out at any time while the capital stands.
- Leaving a match on purpose also hands the nation to a bot, but that player cannot rejoin.
- Ranked: a quitter is placed no better than where they stood when they left. A player who rejoins is scored normally.
- The capital placement, spawn crowding, SAM turtling, the land rush after a knockout and shorter matches are intentional. Do not "fix" them.

## Done

- `sim/capitals.gd`: placement, first-minute protection, capture knockout, nuke shield, immunity to conventional weapons, neutral land, last-capital win and tie.
- Detonations from both sims reach `sim_cap.on_blast` (`game/nukes.gd detonate`, `sim/arsenal.gd _detonate_fx`). Shielded zones are saved before the missile tick and restored after it, so GDScript and Luau stay identical.
- SAM price in `sim/rules.gd` and `luau/sim/Core/Rules.luau`.
- Capital does not count toward the next city's price (`game/economy.gd build_cost`).
- Win checks in `main.gd` and `net/mp_host.gd check_end`.
- Test: `tests/test_capitals.gd`.

## Left to do, in this order

### 1. Multiplayer (`net/mp_host.gd`, `net/mp_client.gd`, `net/mp_node.gd`)

- Bot takeover: AI players already exist (`nations[id]["bot"]`, `is_bot`, `_ai_nation` in `sim/ai.gd`). Check what state the AI needs when a human nation becomes a bot mid-match, and rebuild the kind cache.
- Today `transport_lost` holds a seat for `RESUME_GRACE_MS` (30 s) and then `leave()`. Rejoin must work until the capital falls, including after a page reload; the client currently keeps `resume_token` only in memory.
- Distinguish a deliberate leave (no rejoin) from a lost connection.
- Ranked placement for quitters (see `placements`, `left_early`, `departed`).
- Send each nation's capital tile and shield state to viewers. An online viewer does not run capitals (`begin_shields` skips it when `net_remote`). Use a new packet type or optional trailing fields only; packet ids up to `S_TICK := 22` and `C_ACK := 6` are taken. An older client must not break.

### 2. Screen

- Crown marker on each capital, showing whether its nuke shield is still up.
- Threat alert for your own capital: enemy land within 10 tiles, or a boat or nuke headed into that radius. Banner and sound, click to jump there, at most once per 15 s, allies excluded until the alliance ends.
- Spawn screen text saying the chosen spot becomes your capital.
- Check that the defeat screen appears online when your capital falls.
- No plugin or tool branding in in-game text.

### 3. AI

- Defend its own capital (troops, defense posts, SAMs nearby) and go after other capitals, including with a second nuke once a shield is used. The owner asked for a smarter AI here.
- Any change to sim behaviour must be identical in GDScript and in `luau/sim`.

## Tests

```
godot --headless --path . --import
godot --headless --path . -s tests/test_capitals.gd
godot --headless --path . -s tests/test_luau_arsenal.gd -- --capitals
godot --headless --path . -s tests/test_sim_thread.gd
godot --headless --path . -s tests/sim_hash.gd
godot --headless --path . -s tests/sim_hash.gd -- --sliced
(cd server/accounts && python -m pytest -q tests)
```

- Tests written before capitals set `NO_CAPITALS=1` in their `_init`. New multiplayer behaviour needs its own tests with capitals on.
- The sim fingerprint on this branch is owner=3715007327 (cheaper SAMs and capitals; `luau-sim` is 3565286159). `tests/sim_hash.gd` gave it both whole and with `-- --sliced` on 2026-12-03, and `test_sim_thread` expects it. A change to sim behaviour moves it: tell the owner and get approval before recording a new one.
- Run each test with a clean `user://` folder (for example a temporary `HOME`). Saves left by one test can make another fail.
- Some tests print no PASS line: check the exit code and look for `FAIL` and `SCRIPT ERROR`.
- These already fail on `luau-sim` without capitals; do not count them against your change: `test_account_ui`, `test_icbm_evade`, `test_lobby_ui`, `test_luau_rules`, `test_matchmaker`, `test_net_struct_timers`, `test_number_format`.

## Delivering

- Small commits on `capitals`, with tests run and their real results stated, including failures.
- Bump `net/build_info.gd` only when the owner is going to deploy a build; ask for the number.
- Finish with a short summary of what is done, what is not, and anything you were unsure about.
