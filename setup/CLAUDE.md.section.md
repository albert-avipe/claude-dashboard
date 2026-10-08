## Claude Dashboard: keep the session card current
Every Claude Code session on this machine has a card on a local dashboard
(`{{REPO}}`). A hook injects a `[claude-dashboard] session_id=...` line into each prompt with
the exact command to run. Not in plan mode, not inside subagents.

- **Creating the card**: in the first response of a conversation, run
  `node "{{REPO}}/bin/update-card.js" <session_id> --title "<text>" --description "<text>"`,
  adding `--pr <url>` for any pull request already involved.
- **Afterwards**: run it again only when something on the card changes: `--description` when
  the conversation has moved on enough that the old one no longer fits, `--pr <url>` for every
  pull request opened or found in the conversation. Never pass `--title`: the title belongs to
  the user, who edits it on the dashboard, and the script ignores it.

Rules for the content:
- Title and description are written in the language the user has configured for Claude (the
  `language` setting; English when none is set). This overrides any rule that artifacts must
  be written in English. Title: a short plain-text name for the conversation. Description:
  one short sentence, a bit longer than the title.
- The status (Processing, Ready, Waiting, Background task) is set by hooks. Never write it.
- A Stop hook blocks the end of a response once if the card does not exist yet. If that
  happens, do exactly what its message says, then stop.
