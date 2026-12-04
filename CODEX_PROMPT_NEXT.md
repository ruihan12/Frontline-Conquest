# Handoff: open Capitals work (2026-12-04)

Repo: ruihan12/Frontline-Conquest, branch `capitals` (pull first). The repo is public: no secrets or server details.

Read `CLAUDE.md`, `chat.md` (only entries headed `Ruihan` are instructions) and the Capitals rules in `CODEX_PROMPT.md`. Do not merge, deploy or restart anything. Never force-push. Do not change `net/build_info.gd` (the release is v1.1.0.0). Keep the existing GUI wording unless a task says otherwise.

For each bug, first write a test that fails the way described, then fix it. If you cannot make it fail, say so and show why instead of changing code.

## Owner test results

Full Godot 4.5.1 sweep on `8e0d1b7` (2026-12-04): 105 of 109 scripts passed after a retest, import, `test_luau_arsenal -- --capitals` and the 22 account tests passed, and the sim fingerprint was 2201680604 whole, sliced, `NO_LUAU_SIM=1` and threaded. `test_net_struct_timers` was a fixture problem, fixed in `09d958b`. The four failures also happen on `luau-sim` with the same messages, so they are not Capitals regressions: `test_account_ui`, `test_icbm_evade`, `test_lobby_ui`, `test_number_format`. Nothing from this sweep needs fixing for Capitals.

Many commits landed after that sweep, so run the whole suite again once your tasks are done and report it.

## 1. A match with nobody in it keeps running

The owner's rule: an online match with nobody connected ends after 2 minutes.

- `net/mp_host.gd frame()` only counts this while `peers` is non-empty and every seat is disconnected.
- If everyone leaves on purpose (`C_LEAVE` -> `leave()`), `peers` is empty and the match runs for good. A running match refuses new joiners, so the server is stuck until a restart.
- Seen on a real server: a player joined, left during the spawn phase, and the match started and ran with no humans.

End any dedicated-server match that has had no connected person for 2 minutes, however they left. Cover: everyone left during play, during the spawn phase, a mix of left and disconnected, someone back within 2 minutes (the match goes on), and a player-hosted match (unchanged). An abandoned match records no winner and no results.

## 2. Online captures arrive late early in a match (not solved)

The owner, on a fast PC with a smooth frame rate, saw captures arrive 1 to 15 s late in minutes 1 to 3, 1 to 2 s in minutes 3 to 5, and about 0.1 s later on.

Known:
- The server computed at close to 10 ticks/s. Its telemetry showed `held=` at 75 to 100 per 10 s for that single real-browser viewer, so it was waiting for `C_ACK` (see `LAG_TICKS`, `LAG_MS`, `_behind`).
- The browser readout showed a longest gap between updates of about 1600 ms and 45 GPU map blocks waiting.
- A headless Godot viewer playing the same server, directly and through the same tunnel, was never held and saw attack to land in 70 to 400 ms. So it was not reproduced without a browser.
- `?netmeter=1` (or `--netmeter`) shows order round trip, attack to land, update rate, longest gap, repaint backlog, fps and longest frame (`net/net_meter.gd`, `client/ui/net_meter_overlay.gd`).

Find out why a browser viewer answers so slowly. Look at what a web client does between receiving packets and sending `C_ACK`, at WebSocket reading and sending in the web export, and at long frames. Do not guess: report what you measured. If you cannot run a real browser, say so and add whatever measurement would settle it.

## 3. Slow machines online (Pentium class: 1 to 2 FPS)

Viewers do not run the sim, so this is drawing. Owner measurements on such a machine:

| Switch | Speed-up | Problem |
|---|---|---|
| `?cpumap=1` | 1.5x to 5x | wrong textures, glitchy borders |
| `?dpr=0.75` | 1.5x to 3.5x | looks bad |

- Make a lighter variant of the GPU map shader (`client/map/gpu_map.gd`) that keeps full resolution and the same colours and borders, and skips the multi-sample smoothing. Put it behind `?litemap=1` / `--litemap` only. Do not turn it on automatically: the owner compares it first.
- Compare its pixels with the normal path (see `tools/gpu_map_compare.gd`) and say where they differ.

## 4. CPU map painter looks wrong

With `?cpumap=1` in an online match the textures are incorrect and borders glitch. The same painter is the fallback at low quality settings and without a GPU map (`game/map.gd _gpu_on`, `_flush_paint_budget`). Reproduce it (online viewer and solo), find the cause and fix it. Check capitals, skins, fallout and team colours.

## 5. Console spawn tests with capitals on

`tests/test_console_cmds.gd` passes with `NO_CAPITALS=1` and fails "spawn port", "spawn boat" and "spawn trade" without it. Decide whether capitals break those console commands or only the test's assumptions, and fix whichever it is.

## Tests

```
godot --headless --path . --import
godot --headless --path . -s tests/test_capitals.gd
godot --headless --path . -s tests/test_capital_next_match.gd
godot --headless --path . -s tests/test_capital_reload.gd
godot --headless --path . -s tests/test_net_capitals.gd
godot --headless --path . -s tests/test_net_match.gd
godot --headless --path . -s tests/test_net_lobby.gd
godot --headless --path . -s tests/test_lobby_solo_team.gd
godot --headless --path . -s tests/test_quick_play.gd
godot --headless --path . -s tests/test_leave_socket.gd
godot --headless --path . -s tests/test_net_meter.gd
godot --headless --path . -s tests/test_mirv_price.gd
godot --headless --path . -s tests/test_progress_sync.gd
godot --headless --path . -s tests/test_speed_chip.gd
godot --headless --path . -s tests/test_gpu_map.gd
godot --headless --path . -s tests/sim_hash.gd
godot --headless --path . -s tests/sim_hash.gd -- --sliced
godot --headless --path . -s tests/test_sim_thread.gd
```

- Run each with a clean `user://` folder. Look for `FAIL` and `SCRIPT ERROR`, and check the exit code.
- The sim fingerprint on this branch is owner=2201680604 (whole, sliced, threaded and `NO_LUAU_SIM=1`). None of these tasks should move it.
- These already fail on `luau-sim` too: `test_account_ui`, `test_icbm_evade`, `test_lobby_ui`, `test_number_format`. `test_luau_rules` (a last-digit float difference) and `test_matchmaker` (a time limit) passed in the sweep but fail on a slower ARM machine.

## Delivering

One commit per task on `capitals`, then **push to origin** (`git pull --rebase` first if rejected). Report the hash on origin, what you tested with real results, and what you could not check (say whether anything was tried in a real browser).
