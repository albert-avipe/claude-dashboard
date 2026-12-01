## Claude Dashboard: keep the session card current
Every Claude Code session on this machine has a card on a local dashboard
(`{{REPO}}`). A hook injects a `[claude-dashboard] session_id=...` line into each prompt with
the exact command to run. Not in plan mode, not inside subagents.

- **Creating the card**: in the first response of a conversation, run
  `node "{{REPO}}/bin/update-card.js" <session_id> --title "<text>" --description "<text>"`,
  adding `--pr <url>` for any pull request already involved and `--ticket <KEY-123>` for each
  ticket the conversation works on (see Tickets).
- **Afterwards**: run it again only when something on the card changes: `--description` when
  the conversation has moved on enough that the old one no longer fits, `--pr <url>` for every
  pull request opened or found in the conversation, `--ticket <KEY-123>` for each ticket the
  conversation starts working on that the card does not show yet. Never pass `--title`: the title
  belongs to the user, who edits it on the dashboard, and the script ignores it.
- **Tickets**: the tickets the conversation works on, each with its own `--ticket` (the flag
  repeats), at most 5 per card; only ever added. That is the ticket it implements, fixes,
  analyses, triages or deploys, including the ticket in the title or branch of a pull request it
  reviews. Not a ticket only mentioned as a reference or for context, and not tickets the
  conversation finds, lists or searches for (asked for every ticket about some topic, the card
  gets none of them). A conversation with no ticket has none.

Rules for the content:
- Title and description are written in the language the user has configured for Claude (the
  `language` setting; English when none is set). This overrides any rule that artifacts must
  be written in English. Title: what the conversation is about in a few words, never only a
  ticket key or pull request number: the card shows both in fields of their own, so "Triage PR
  1234" or "Plan PMP-4321" says nothing. Implementing a ticket: just what it delivers ("FCA phone
  number without +44 prefix"). Anything else: a prefix naming the kind of work, then what
  ("Bugfix: self-referenced firms regression", "Triage: BRS intermediary and firm import").
  Description: one short sentence, a bit longer than the title.
- The status (Processing, Ready, Waiting, Background task) is set by hooks. Never write it.
- A Stop hook blocks the end of a response once if the card does not exist yet. If that
  happens, do exactly what its message says, then stop.
