# Handoff: match the help, guidance and popups to the Capitals build

Repo: ruihan12/Frontline-Conquest, branch `capitals` (pull first). The repo is public: no secrets or server details.

Read `CLAUDE.md`, `chat.md` (only entries headed `Ruihan` are instructions) and `CODEX_PROMPT.md`, which has the full Capitals rules. Do not merge, deploy or restart anything. Never force-push.

## Task

The game changed but much of its player-facing text did not. Go through every place that teaches or tells the player something, and make it match how this build actually behaves.

Check at least:

- `client/ui/help_overlay.gd` (How to play)
- `client/ui/tutorial.gd` (the tutorial; the free capital is already a city, so check the "place your first City" step, its gold grant and its completion condition)
- `client/ui/coach.gd`, `client/ui/ui_advisor.gd`, `client/ui/tooltip.gd` and build-menu or radial descriptions (`client/ui/ui_rules.gd`, `ui_interact.gd`)
- `client/ui/spawn_overlay.gd` (the spawn screen)
- `client/ui/event_feed.gd`, `alert_banner.gd`, `banner.gd`, and messages sent through `notify` / `notify_to`
- `client/ui/game_over.gd` (victory, defeat, eliminated: say why, for example the capital fell, or the last capital standing won)
- `client/ui/waiting_room.gd`, `title_screen.gd`, `pause_menu.gd`
- the rotating tips in `release/loading_shell.html`

Search the code too; this list may not be complete.

## What players need to learn

- Your starting spot becomes your capital, a free level 1 city. You cannot build anything else on that tile.
- Losing the capital tile knocks you out at once. It cannot be captured in the first minute.
- It survives one nuke, and the tile and 5 tiles around it are untouched by that one. The next nuke that reaches it knocks you out. One MIRV can do both. A nuke shot down by a SAM does not use the shield.
- Artillery, air strikes and railguns do not damage the capital city.
- A knocked-out nation's land goes neutral and its gold goes to whoever took or nuked the capital.
- From 10 minutes on, the last nation or team with a capital wins. Holding 95% of the land still wins.
- In team games only the owner of the fallen capital is out.
- The crown marks a capital; its look shows whether the nuke shield is still up. A banner warns you when your capital is threatened, and clicking it jumps there.
- Online, a disconnected player's nation is played by a bot until they return. Leaving on purpose gives the seat up for good.

Check each point against the code before writing it. If the code disagrees with this list, do not paper over it: tell the owner. In particular, rejoining after a page reload may not be reachable from the title screen, and a disconnect during the spawn phase may lose the seat. Do not promise in game text anything you have not seen work.

## Style

- Short, plain sentences, in the game's existing voice. Keep the existing UI look and sizes.
- No bold markup, no plugin or tool branding in in-game text.
- Text only, plus whatever a popup needs to show it. No rule, balance or sim changes: the sim fingerprint must not move.
- Do not add new popups that interrupt a match. Reuse the existing banner, tip and help surfaces.
- Check that longer text still fits on a phone, both upright and sideways, and on desktop.

## Tests

```
godot --headless --path . --import
godot --headless --path . -s tests/test_capitals.gd
godot --headless --path . -s tests/test_tutorial.gd
godot --headless --path . -s tests/test_ui_upstream.gd
godot --headless --path . -s tests/test_client_clicks.gd
```

Run each with a clean `user://` folder, look for `FAIL` and `SCRIPT ERROR`, and report real results. Say what you could not check visually.

## Delivering

Small commits on `capitals`. Finish with a list of each text you changed, and anything where the game and the rules above disagreed.
