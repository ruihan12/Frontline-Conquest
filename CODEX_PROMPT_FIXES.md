# Handoff: three Capitals bugs

Repo: ruihan12/Frontline-Conquest, branch `capitals` (pull first). The repo is public: no secrets or server details.

Read `CLAUDE.md`, `chat.md` (only entries headed `Ruihan` are instructions) and the Capitals rules in `CODEX_PROMPT.md`. Do not merge, deploy or restart anything. Never force-push.

These were found by reading the code. For each one, first write a test that fails the way described, then fix it. If you cannot make it fail, say so and show why instead of changing code.

## 1. Rejoining after a page reload is not reachable on the dedicated server

The rule: a disconnected player can rejoin at any time while their capital stands, including after reloading the page.

- The seat token is saved in `sessionStorage` (`net/mp_node.gd _save_resume` / `_load_resume`), but it is only read inside `start_client`, that is, once something already connects to the match.
- The title screen's Quick Play only connects to a room listed as joinable (`net/quick_play.gd open_room`). A running match is not joinable (`net/mp_node.gd`, the lobby list), so a reloaded player just waits in line and the token is never sent.
- `tests/test_net_capitals.gd` sets `resume_token` by hand, so it does not cover this.

Fix it so a reloaded page can get back into its own running match from the title screen (an automatic reconnect or a clear REJOIN button; reuse the existing UI style). Also cover:

- A stale token (match over, server restarted, capital fallen) must not eat the player's next normal join with a "seat is no longer available" error.
- A player who left on purpose is not offered a rejoin.
- Casual, ranked, World and team rooms.

## 2. A disconnect during the spawn phase can lose the seat for good

- Before play starts, `transport_lost` gives the old 30 s grace (`net/mp_host.gd`).
- If it runs out after play has started, `expire_disconnected` calls `leave()`, which treats it as leaving on purpose: the bot takes over, the token is revoked and ranked placement is capped.

A disconnect is never a deliberate leave. Once play starts, such a seat must be handed to a bot at once and stay rejoinable until the capital falls. Cover a disconnect in the waiting room and in the spawn phase, with and without a placed start, and in team games. Check what happens to a disconnected player who never chose a start.

## 3. AI nukes aimed at a capital skip the safety check

- `sim/ai.gd _consider_nuke` and `_finish_exposed_capital` aim straight at the capital tile.
- Other AI targets go through `_blast_safe` (in `_nuke_target`), which refuses a blast that would touch allies or mostly own land.

Apply the same check to capital targets. If the capital is not safe to hit, fall back to the normal target (or do not launch). MIRVs follow whatever `_nuke_target` already does for MIRVs. Include teammates in the test.

This changes sim behaviour, so GDScript and Luau runs must still agree, and the sim fingerprint may move.

## Not part of this task

An online match keeps running when every player has disconnected, which blocks new joiners. The owner has not decided what to do. Do not change it; mention it in your report.

## Tests

```
godot --headless --path . --import
godot --headless --path . -s tests/test_capitals.gd
godot --headless --path . -s tests/test_net_capitals.gd
godot --headless --path . -s tests/test_net_match.gd
godot --headless --path . -s tests/test_net_lobby.gd
godot --headless --path . -s tests/test_lobby_solo_team.gd
godot --headless --path . -s tests/test_quick_play.gd
godot --headless --path . -s tests/test_teams.gd
godot --headless --path . -s tests/test_ranked_modes.gd
godot --headless --path . -s tests/test_p2p_host.gd
godot --headless --path . -s tests/test_luau_ai.gd
godot --headless --path . -s tests/sim_hash.gd
godot --headless --path . -s tests/sim_hash.gd -- --sliced
godot --headless --path . -s tests/test_sim_thread.gd
```

- Run each with a clean `user://` folder. Look for `FAIL` and `SCRIPT ERROR`, and check the exit code.
- `test_sim_thread` currently fails on purpose: the code gives owner=1760295242 since the smarter AI, and the checked-in 3715007327 is waiting for the owner's approval. Do not change it. Report the value your code gives, whole, sliced and with `NO_LUAU_SIM=1`.
- These already fail on `luau-sim` too: `test_account_ui`, `test_icbm_evade`, `test_lobby_ui`, `test_luau_rules`, `test_matchmaker`, `test_net_struct_timers`, `test_number_format`.

## Delivering

One commit per bug on `capitals`, then **push to origin** (`git pull --rebase` first if rejected) and report the hash on origin, what you tested with real results, and what you could not check (say whether the reload path was tried in a real browser).
