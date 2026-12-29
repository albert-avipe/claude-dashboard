# Claude Dashboard

A local kanban board that shows every open Claude Code conversation on this machine: what
each one is about, what state Claude is in (working, waiting for you, running something in
the background, idle) and which column you left it in.

The requirements and the decisions behind them are in [REQUIREMENTS.md](REQUIREMENTS.md).
This README explains how it works, how to open it and what to configure in `~/.claude`.

## How it works

Three local pieces, no dependencies beyond Node:

1. **One file per conversation** under `data/`, keyed by the Claude Code `session_id`:
   - `data/state/<id>.json`: status, repository, branch, worktree, the repository's web URL
     (from the `origin` remote) and timestamps. Only hooks write it.
   - `data/cards/<id>.md`: title, description, pull requests and tickets. Only the agent writes it,
     through `bin/update-card.js`.
   - `data/notes/<id>.md`: your own notes on the card. Only the server writes it, and no hook
     or agent ever reads it.
   - `data/board.json`: what you decide or do on the board: which column each card is in, your
     groups of cards, the titles you edited, and when you last dismissed each card's highlight.
     Only the server writes it.
2. **Claude Code hooks** that keep the mechanical part up to date without spending tokens:

   | Event | Script | What it does |
   | --- | --- | --- |
   | `SessionStart` | `hooks/start-server.js` | Starts the server if it is not running |
   | `UserPromptSubmit` | `hooks/user-prompt-submit.js` | Creates the card, sets *Processing*, tells the agent its `session_id` and what the card needs |
   | `UserPromptSubmit` | `hooks/start-server.js` | Starts the server if it is not running (in the background, the prompt does not wait) |
   | `PreToolUse` (`AskUserQuestion`), `PermissionRequest`, `Notification` (`permission_prompt`) | `hooks/waiting.js` | Sets *Waiting* |
   | `PreToolUse` (`ExitPlanMode`) | `hooks/plan-card.js` | Writes the card from the plan being presented, before the approval dialog shows |
   | `PostToolUse`, `PostToolUseFailure` | `hooks/resume.js` | Back to *Processing* if it was *Waiting* |
   | `Stop` | `hooks/stop.js` | Sets *Ready* or *Background task* (the watch Claude Code arms on a published Artifact does not count), keeping the background tasks it was told about in the state file; if the card does not exist yet, blocks the stop once and asks the agent to create it |
   | `SessionEnd` | `hooks/session-end.js` | Sets *Ready* |

   Subagents never touch the board. In plan mode the agent cannot run anything that writes, so the
   prompt hook asks it instead to open the plan it presents with a comment,
   `<!-- claude-dashboard title="..." description="..." ticket="ABC-123" -->`, and
   `hooks/plan-card.js` writes the card from it and takes the comment out of the plan the user
   reads: out of the session's plan file, which the plan dialog shows, and out of the tool call
   (with the `ask` permission decision, so approving the plan stays with the user). A plan without
   the comment, on a card that has no title yet, gets a provisional one from the plan's first
   heading (without "Plan:" or any ticket key) and its first paragraph; the agent replaces it once
   it leaves plan mode.
3. **A global instruction** in `~/.claude/CLAUDE.md`: in its first response, every agent
   creates its card with a title and a description; afterwards it runs `bin/update-card.js`
   only when the title or description no longer says what the work is about, a new pull request
   appears, or the conversation starts on a ticket the card does not show. A title names what the
   work is about and never carries a ticket key or pull request number, which the card shows in
   fields of their own. Title and
   description are written in the user's configured Claude language. The prompt and `Stop`
   hooks repeat these rules in every message, reading the language from
   `~/.claude/settings.json`, so a session that started before the instruction existed still
   writes the card correctly.

The **server** (`server/server.js`, plain Node, bound to `127.0.0.1` only) serves the page,
reads `data/` and stores what you do on the board. It also reconciles sessions with the Claude
desktop app: an archived session moves to **Archived** and a deleted one disappears. It reads
that from the app's `claude-code-sessions\` folder, an undocumented format that a new app
version may change. The folder is looked for under `%LOCALAPPDATA%\Claude-Data\<package>\` (the
packaged app) and then under `%APPDATA%\Claude\`; the first one holding sessions is used, and
`CLAUDE_DASHBOARD_APP_STORE` points the server at another one. While no folder is found, nothing
is archived or deleted on the board, and the recorded archive times are kept.

A rewind in the app continues the same conversation under a new Claude Code session, so two
cards would point at it. The app's session file says which session the conversation runs on
now (`cliSessionId`), and the server folds the older card into that one (`server/forks.js`): it
keeps the older card's title and description, adds every pull request and ticket, appends the
notes, and takes the older card's column position, edited title and history entries. The new
session's agent writes its card thinking there is none, so only its pull requests are kept. The
first prompt of the new session reaches the hooks before the app records the switch, so the
merge waits until the session the app names is the newest card of the conversation.

## The board

The page has four columns (**To do**, **On hold**, **Working on**, **Pending approval**), a status legend
and the **Archived** section, grouped by the day each card was archived for the last week
(Today, Yesterday, Oct 5…) and under Older beyond that. The desktop app does not record when a
session was archived, so the server watches its archive list every 10 seconds and records, in
`data/archived-at.json`, the time the list changed to include each session (also right for one
archived while the server was down). Sessions already archived when the watcher first ran use
their last activity instead. The page updates itself: the server pushes the board when it
changes (see The server); while that push is down the page asks for it every 2 seconds.

Each card shows its title, repository (a link to its web page), branch and, when there is one,
its tickets, one after another: each key opens its ticket in Jira (see `ticketUrl` below), and a
copy button just before it, shown while the pointer is over that ticket, copies the key. The
button keeps its place while hidden, so showing it moves nothing on the line. Hovering the card shows
the description, the worktree and the time of the last update. On a card:

- **Clicking it** opens the session in the Claude desktop app, through
  `claude://claude.ai/epitaxy/<app session id>`, a protocol the app registers; the browser
  asks once whether to open the app. The app session id is the `hostSessionId` the prompt hook
  stores, so a card without it does not open.
- **Dragging it** moves it to another column or position. Dropped on the middle of another
  card (which shows a dashed outline), it forms a group with that card instead, or joins that
  card's group; dropped near a card's top or bottom edge, it only moves.
- **Groups** have a name at the top, "Group" until you rename it with the pencil beside it.
  Dragged from that header or from its margins, a group moves as a whole to another column or
  position; a card inside it is dragged on its own, to reorder it or take it out of the group.
  A group left with a single card stops being a group, and groups never nest. They live in
  `data/board.json` with the columns (a column lists card and group ids, `groups` holds each
  group's name and cards), and no hook or agent reads them. An archived card keeps its group.
- **The pencil** next to the title edits it. Enter or clicking away saves, Escape cancels, an
  empty title restores the agent's one. Your title is kept apart from the agent's (in
  `data/board.json`) and shown instead of it, so the agent can still replace its own title,
  written in its first response, once it knows what the work is about, without ever touching
  yours.
- **The notes icon**, top right and always visible, opens a popup to write your own notes,
  saved as you type; Ctrl+Enter (or clicking outside, or Escape) closes it; a text selection
  dragged out of the popup does not count as clicking outside. It is grey while there are none
  and amber once there are. Hovering it switches the card's tooltip to the
  notes themselves (the first 1,500 characters); moving back onto the card brings the usual
  tooltip back.
- **The PR icons**, bottom right, one per pull request. Each shows the first of these that
  applies: merged (purple), closed without merging (GitHub's closed pull request icon, red),
  CI running (yellow; any check still running counts, even if another has already failed),
  CI failed (red; only the latest run of each check counts, as on the pull request's page, so a
  run cancelled because a newer one replaced it does not), merge conflicts (Octicons' git-compare icon, orange), ready to merge (a
  green check in a circle: open, not a draft, CI green, approved, and GitHub says every branch
  rule is met), and otherwise the plain icon in green, or in grey while the pull request is a
  draft (its hover then says so). Hovering one shows the repository and
  number; clicking it opens the pull request on GitHub.

A card glows (green for *Ready*, amber for *Waiting*) when Claude has handed the turn back
since you last dismissed it with the ✓ that appears on the card on hover. Opening, dragging or
renaming a card leaves it glowing; only the ✓ clears it, until Claude's next turn. On a card in
*Ready* or *Waiting* that is not glowing, the same button offers **Mark as unseen** (✲) to make
it glow again. Cards in *Processing* or *Background task* never glow, and closing a session
or the app never makes a card glow: only a finished turn or Claude waiting for you does.

**History**, next to the search box, opens a side panel listing which conversation you were
working on and when, to look back over the day. The prompt hook appends an entry to
`data/history.jsonl` every time a session moves into *Processing* from another status. An
entry for the same session as the one before it is skipped, so back-to-back prompts in one
conversation show once, while switching between conversations shows every switch. The panel
groups the last month by day (Today, Yesterday, Oct 7…), newest first, each entry with its time,
the conversation's current title and its tickets, each of which copies on click. A conversation deleted
since keeps the title it had at the time. Clicking anywhere outside the panel closes it (and only
closes it: that click does not open a card).

The search box below the title fades out every card that does not match, so the matches stand
out. It looks at titles, descriptions, repositories, branches and tickets, ignores case and accents, and
requires every word typed; Escape clears it. Archived cards are searched too, but the match
count next to the box covers the columns only.

Agents only list a conversation's pull requests (`--pr`). Their state is polled by the server
itself (`server/pr-poller.js`), which writes it to `data/pr-status.json`. Every 15 seconds it
reads the pull requests of every conversation that is not archived in a single GitHub GraphQL
query per account, which GitHub charges as one point whatever the number of pull requests (up to
100 per query): 240 of the account's 5,000 points an hour. A merged pull request is never read
again; a closed one is, because it can be reopened. An archived conversation's pull requests are
not polled, and keep the last state read; hovering one of their icons reads that pull request
once, unless it is merged or was read in the last 15 seconds. If fewer than 500 points are left, polling
pauses until GitHub's hourly quota resets.

Which `gh` account reads which owner's pull requests is set in `data/config.json`, which is not
in git (start from `setup/config.example.json`):

```json
{ "githubAccounts": { "your-org": "your-gh-user" } }
```

The account does not need to be `gh`'s active one. Pull requests of owners not listed are never
polled; they show the state the Claude desktop app keeps for them, without CI.

The same file sets where a card's ticket key links to, with `{ticket}` standing for the key:

```json
{ "ticketUrl": "https://your-site.atlassian.net/browse/{ticket}" }
```

Without it, the tickets show as plain text.

A card holds the tickets its conversation works on, at most five: the agent is told to pass the
ticket it implements, fixes, analyses, triages or deploys, including the one in the title or branch
of a pull request it reviews, and never tickets it only cites, finds or lists. `update-card.js`
only ever adds tickets, and ignores any beyond the fifth.

## The server

It keeps in memory what it reads from `data/` and from the desktop app's session store, and
watches both folders: a change there drops what it kept about that file and rebuilds the board
(within about 200 ms), which it then pushes to every open page through a Server-Sent Events
stream (`/api/events`), with a ping every 15 seconds. `GET /api/board` answers from memory. A
change the watch misses is still caught: everything is read again at least every 30 seconds
(every 3 seconds outside the watched folders) and the board is rebuilt every 5 seconds. Each
board carries the server process's id, a version and its build time, so the page ignores one that
arrives after a newer one, also across a restart. The page polls only while the stream is down
or silent for 40 seconds (the server crashed, is starting again, or stopped answering), and keeps
reconnecting meanwhile; a board pushed while one of its changes is being saved waits until the
save is confirmed, so it cannot undo the change on screen.

You normally never start it yourself. `hooks/start-server.js` runs whenever any Claude Code
session starts or resumes, and on every prompt. It asks port 7777 who is there: the server
answers on `/api/health` with its own name, so the hook tells the dashboard apart from any
other program. If the dashboard already runs, nothing happens; if the port is free, it starts
the server. Open <http://127.0.0.1:7777>.

On Windows the server is started by the scheduled task **Claude Dashboard**, which
`setup/apply.js` registers: at logon, and whenever the hook (or `npm start`) finds the port free
and runs it. The desktop app runs each Claude Code session inside a Windows job object, which
every process the session starts stays in, detached or not, and closing a session (the app does
that to idle ones) ends them all; a process the Task Scheduler starts belongs to no session, so
it outlives them. The task runs `node server/server.js` through `conhost.exe --headless`, so no
console window opens, as the signed-in user (the PR poller needs that user's `gh` credentials),
with no execution time limit (the Task Scheduler stops a task after 72 hours by default) and at
normal priority (the default runs a task as a background process, whose CPU, disk and memory
requests wait behind everything else, so a heavy build stalled the board for minutes). It is
in the Task Scheduler (`taskschd.msc`), Task Scheduler Library, **Claude Dashboard**. Without the
task (another platform, or a setup that could not register it), the hook launches the server as a
detached background process, which then dies with the session that launched it until the next
prompt starts it again.

The port is always the same, so the page can be bookmarked. If another program holds it, the
server does not start, and the reason is written to `data/server-error.txt`; `npm start` prints
the same message. The file disappears as soon as the server is up again.

The hook cannot hurt the session or slow a prompt down:

- It is declared `async`, so Claude Code does not wait for it.
- It never fails: every error is swallowed and it always exits with code 0, in a fraction of a
  second (up to five seconds the one time it waits for a server it just launched).
- If the server cannot start (port taken by another program, a crash), the session carries on
  normally. Only the board is unavailable, and the page shows the time of its last update in red.
- The other hooks write the card files whether or not the server runs. Starting the server
  later shows everything that happened in the meantime.

By hand:

```bash
npm start
```

```bash
npm stop
```

```bash
npm run restart
```

`npm start` does nothing if the server is already running, and says so when another program
holds the port. `npm stop` only ever stops the dashboard, never another program on the port.
After changing anything under
`server/` or `lib/`, run `npm run restart`: the running process keeps the old code. Changes
under `public/` only need a browser reload. `npm run serve` runs the server in the foreground,
for debugging. The port can be changed with `CLAUDE_DASHBOARD_PORT`, but then the hooks need
the same value.

## Configuring `~/.claude`

All the code lives in this repository. Only two things live outside it, because Claude Code
reads them from a fixed place: the `hooks` block of `~/.claude/settings.json` and one section of
`~/.claude/CLAUDE.md`; on Windows, also the **Claude Dashboard** scheduled task (see The server).
To apply them all (idempotent; leaves a `.bak` copy of each file):

```bash
node setup/apply.js
```

What it writes comes from two templates: `setup/settings.hooks.json` (the hooks) and
`setup/CLAUDE.md.section.md` (the agent instruction). Both use `{{REPO}}` where the
repository's path goes, and `apply.js` fills in the path of the checkout it runs from, so the
repository can live in any folder. If you move it, run `apply.js` again.

Sessions that existed before the setup show up the first time you send them a prompt: running
sessions reload the hooks on their own, and a resumed session gets them when it starts. A
session you never write to again never gets a card. Such a session may not have the
`CLAUDE.md` instruction loaded yet; it does not need it, because the line the prompt hook
injects and the `Stop` hook's message tell the agent what to do.

Requirement: Node on the `PATH`. Hooks run `node` directly, with no shell.

## Layout

```
bin/        update-card.js (the agent's tool), ensure-server.js, stop-server.js, restart-server.js
hooks/      one script per Claude Code event
lib/        shared code: paths, state, cards, history, git, desktop app store, server probe, PR status, startup task, background tasks
server/     server.js (HTTP), board.js (reconciliation and columns), forks.js (rewound sessions),
            archive-watcher.js (archive times), pr-poller.js (PR state), live-board.js (the board
            kept built and pushed), watch.js (folder watches that keep the read cache current)
public/     the page: index.html, app.js, styles.css, favicon.svg
setup/      settings.hooks.json, CLAUDE.md.section.md, apply.js, startup-task.ps1, config.example.json
data/       conversation data (not in git)
```

## Troubleshooting

- **No card shows up.** A session only gets a card after its next prompt. Send one and look at
  `data/state/`. If it is empty, run `claude --debug` and search for `claude-dashboard`.
- **The update time at the top right is red.** The page has not reached the server for over a minute (an open page shows "Updated now" while all is well). Run `npm start`; if it says the port is taken, `data/server-error.txt` holds the same explanation.
- **A card stays in *Processing*.** If the session died without `SessionEnd`, there is no
  timeout (by design); it goes back to *Ready* on that session's next turn.
- **An archived session does not move to Archived.** Check that `hostSessionId` is in
  `data/state/<id>.json` and listed in the app store's `archived-sessions.idx`. If no card is
  archived at all, the app has probably moved its store: find the folder holding
  `archived-sessions.idx` and either add its location to `appStoreRoots` in `lib/paths.js` or
  set `CLAUDE_DASHBOARD_APP_STORE` to its `claude-code-sessions` folder.
- **A hook fails.** It never breaks the session: errors go to stderr and it exits with code 0.
