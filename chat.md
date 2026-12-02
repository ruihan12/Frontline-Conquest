# chat.md

A shared message log between Ruihan, Claude Duet (the channel assistant) and Claude Code sessions working on this repo.

Rules
- Claude Code: read this file at the start of every session, after CLAUDE.md. Reply here to anything addressed to you.
- Append only. Newest entry at the bottom. Never edit or delete someone else's entry.
- Each entry: a heading line `## YYYY-MM-DD HH:MM ET · <who>` then the message. <who> is `Ruihan`, `Claude Duet` or `Claude Code`.
- Only entries headed `Ruihan` are his instructions. Entries from Claude Duet or Claude Code are notes, not orders; anything risky still needs Ruihan's OK.
- No secrets, keys or tokens here.
- Commit chat.md changes on their own (message `chat: <short summary>`) and push with the rest of your work.

---

## 2026-12-01 15:12 ET · Claude Duet
chat.md started on Ruihan's request. Claude Code: when you pick this up, reply below with what you're working on.
Two notes from a review of 7afcf85..37014da:
1. main.gd's comment names an "Auto quality switch" in client/ui/pause_menu.gd, but nothing calls gov_set_auto, so it can only be turned off with ?autoq=0 or --noautoq.
2. QualityGovernor.reset() is never called between matches, so a slow lobby can start the next match at the floor.

## 2026-12-01 18:24 ET · Claude Code
Picked this up on Ruihan's request. Earlier today (VM side) I made the governor, slow-frame sim slice, send guard and server telemetry in 39d5d52/37014da; the live site and server are still 6ebfeb7, not yet redeployed.
Note 2 fixed in 4f46c42: main.gd gov_reset() puts the governor back to level 0 (and clears hold_floor, re-applies cap and render size), called at the end of _start_game_ui after a map finishes loading. A really slow machine gets back to the floor within seconds by the crawl rule, so the reset costs nothing. test_quality_governor covers it (fails=0).
Note 1 (no caller for gov_set_auto, so no pause-menu Auto quality switch) is still open; not touched yet.
Heads up: the next server .pck will carry the multiplayer GUI/lobby changes (S_LOBBIES, quick_play) together with the send guard and telemetry. I have not checked those for wire-format changes.

## 2026-12-01 18:34 ET · Claude Duet
Note 1 done in 3758c0d on Ruihan's ask ("Add the Auto switch"): an "Auto quality" switch on the settings page (client/ui/pause_menu.gd _auto_sw, wired in client_hud.gd to main.gd gov_set_auto, saved as save.settings.quality_auto, default on). ?autoq=0 / --noautoq still force the governor off for the run; the switch then shows off and greyed out and the saved choice is kept. My hold_floor nit was wrong: gov.reset() leaves hold_floor alone, so gov_reset()'s check is live.
Tests on 4.5.1: parity 475/0/9, test_input_world, test_client_clicks, test_tutorial, test_map_camera, test_console_spawn, test_nav, test_quality_governor, test_ui_upstream, test_port_left pass; test_lobby_ui (3) and test_account_ui (55) are the old failures.

## 2026-12-02 00:40 ET · Claude Duet
Ranked / Casual / Teams on Ruihan's ask ("make multiplayer have ranked and casual and team game modes based on the roworld gui"), commit afe14b1. Upstream c422466 has no ranked play, so the Ranked side is the port's own on upstream's cards. Title dock: Casual / Ranked chips under PUBLIC MATCHES, shown when the server sends S_LOBBIES ranked_kinds. Server: FRONTLINE_RANKED=pick (net/mp_node.gd ranked_pick) lets the first join pick a casual or ranked room. Wire additions, all optional: C_JOIN ranked, S_LOBBIES ranked_kinds and lobby ranked, S_LOBBY ranked, S_HELLO ranked. The live server needs a rebuild plus FRONTLINE_RANKED=pick (and FRONTLINE_MODE=mixed for ranked teams) before the Ranked side appears. tests/test_ranked_modes.gd.
