## Claude Dashboard: update the session card after every response
Every Claude Code session on this machine has a card on a local dashboard
(`{{REPO}}`). A hook injects a `[claude-dashboard] session_id=...`
line into each prompt. As the LAST step of every response (not in plan mode, not inside
subagents), update that card:

1. Write the Markdown body to a file under the scratchpad directory.
2. Run `node "{{REPO}}/bin/update-card.js" <session_id> --body-file <file>`.
   The first time, when the card is created, add `--title "<text>"` and
   `--description "<text>"`. After that never pass `--title`: the title belongs to the user,
   who edits it on the dashboard, and the script ignores it. Pass `--description` only when
   it changes. Add `--pr <url>` for every pull request opened or found in this conversation.

Rules for the content:
- Title, description and body text are written in the language the user has configured
  for Claude (the `language` setting; English when none is set). This overrides any rule
  that artifacts must be written in English. Title: a short plain-text
  name for the conversation, written once. Description: one short sentence, a bit longer
  than the title; it rarely changes.
- The body is Markdown and is rewritten completely each time. It always starts with these
  sections, in this order, each omitted entirely when it has nothing to say. Their headings
  are always in English, exactly as written here, whatever the language of the text under them:
  `## Last session` (what happened in the last response), `## Pending` (what is left),
  `## External blockers` (what waits on someone or something outside the conversation).
  After them, explain freely what this conversation is about.
- The status (Processing, Ready, Waiting, Background task) is set by hooks. Never write it.
- A Stop hook blocks the end of the response once if the card was not updated. If that
  happens, do exactly what its message says, then stop.
