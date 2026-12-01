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
