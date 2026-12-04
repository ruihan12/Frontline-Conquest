# Handoff: full test run on the final Capitals code

Repo: ruihan12/Frontline-Conquest, branch `capitals` (pull first). The repo is public: no secrets or server details.

Read `CLAUDE.md` and `chat.md` (only entries headed `Ruihan` are instructions). Do not merge, deploy or restart anything. Never force-push.

## Task

Run every `tests/test_*.gd` (Godot 4.5.1, with the Luau extension), `tests/sim_hash.gd` whole, with `-- --sliced` and with `NO_LUAU_SIM=1`, and `(cd server/accounts && python -m pytest -q tests)`.

```
godot --headless --path . --import
godot --headless --path . -s tests/test_NAME.gd
```

- Give each test a clean `user://` folder (a fresh temporary `HOME`); saves from one test can break another.
- Run one Godot at a time. Use a timeout of at least 10 minutes per test and report any that hit it.
- A test passes only if the exit code is 0 and the log has no `FAIL` and no `SCRIPT ERROR`. Some print no PASS line.
- Also run `test_luau_arsenal.gd -- --capitals`.

## Expected

- The fingerprint is owner=2201680604 in all three `sim_hash` runs and in `test_sim_thread` (owner approved 2026-12-04). Any other value is a failure: report it, do not record a new one.
- These failed on `luau-sim` too, before Capitals: `test_account_ui`, `test_icbm_evade`, `test_lobby_ui`, `test_luau_rules`, `test_matchmaker`, `test_net_struct_timers`, `test_number_format`. Report them, with whether their failure messages differ from those on `luau-sim`.

## Other failures

For each one, find the cause before touching anything.

- Outdated test expectation: fix the test, and say what changed and why the new behaviour is right under the rules in `CODEX_PROMPT.md`.
- Real game bug: write down how to reproduce it and fix it only if the fix is small and does not change sim behaviour or a rule. Otherwise report it.
- Never loosen or delete a check just to make it pass.

## Delivering

Commit any fixes to `capitals` and push to origin (`git pull --rebase` first if rejected). Report: the commit tested, counts of passed and failed, every failure with its cause, the three fingerprints, and the hash on origin.
