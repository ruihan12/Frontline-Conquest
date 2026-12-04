# Handoff: more loading screen tips, and one rare message

Repo: ruihan12/Frontline-Conquest, branch `capitals` (pull first). The repo is public: no secrets or server details.

Read `CLAUDE.md`, `chat.md` (only entries headed `Ruihan` are instructions) and the Capitals rules in `CODEX_PROMPT.md`. Do not merge, deploy or restart anything. Never force-push.

## Task (`release/loading_shell.html`)

1. Add more tips to the rotating tips on the loading screen.
   - Cover things a player may not know: capitals, nukes and SAMs, MIRVs, the Arsenal, boats and warships, alliances, trade and gold, team games, online play, controls.
   - Check every tip against the code before adding it. A wrong tip is worse than no tip. For example: MIRV warheads can be shot down, the carrier cannot, and warheads from an ICBM launch that rolled evasion are ignored by SAMs.
   - Do not promise rejoining after a page reload or after a spawn-phase disconnect unless you have seen it work.
   - Keep touch wording and mouse wording right (the file already swaps them). Keep each tip short enough for two lines.
   - No bold markup, no plugin or tool branding.

2. Add a hidden message: each time a tip is picked (the first one and every change after it) there is a 1 in 100 chance of showing exactly this instead:

```
This message is very rare
```

   - It is not part of the normal tip list and does not move the normal rotation forward: the tip it replaced shows next.
   - Same look as any other tip. Nothing else announces it. Do not mention it in help text.
   - Give a way to check it without waiting, such as `?raretip=1` forcing it, and say how in your report.

Text and loading page script only. No game, rule or sim changes.

## Check

Build the web page (`tools/build_web.sh`) or open the shell page directly, and confirm there are no script errors, the tips rotate and the forced rare message appears. Say what you could not check.

## Delivering

One small commit on `capitals`, then report what you added and how you verified it.
