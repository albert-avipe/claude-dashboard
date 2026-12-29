# Claude Dashboard: requirements

A kanban board, on a local web page, that shows every open Claude Code conversation on this
laptop and where each one stands. The agents keep each card's content up to date; the user
only decides which column each card goes in.

This document records the requirements and the decisions taken. Implementation details live
in the code and the [README](README.md).

---

## 1. Principles

- **Minimal infrastructure.** No database, no containers, no cloud services. All information
  lives in text files on disk. Opening the page as a local file with no server is preferred,
  but a lightweight local server (for example a Node process serving the folder) is
  acceptable when the local-file route makes a piece hard (persisting columns, refreshing on
  its own).
- **One file per conversation.** Each conversation has its own file (`.md`, `.json` or
  similar) that agents can read and write without touching the others.
- **Automatic and fast.** Keeping the board up to date costs the user no manual action and
  adds no more than a few seconds to an agent's response. Never a minute.
- **The column belongs to the user, the status belongs to Claude.** Claude neither sees nor
  needs to know which column a card is in.
- **Every repository.** The instruction and the hooks are global: every Claude Code session on
  this machine feeds the board, whatever the repository.
- **English everywhere except card text.** Code, documentation and UI are in English. Only the
  text the agent writes on a card (title and description) follows the user's configured Claude
  language.

## 2. What a card is

A card is **one Claude Code session** on this computer, identified by its `session_id`. Only
Claude Code: conversations on claude.ai web or in the Chrome extension are out.

### 2.1 Fields

| Field | Written by | Changes | Format |
| --- | --- | --- | --- |
| Short title | Claude, and the user on the board; the user's title, once edited, is the one shown | When Claude learns what the work is about after creating the card, or the user edits it | Plain text, with no ticket key or pull request number |
| Short description | Claude | Rarely; a little longer than the title | Plain text |
| Status | Mechanical (hooks); see §4 | Every turn | One value from a closed list |
| Repository | Mechanical | Never | Repository name |
| Worktree | Mechanical | Never | Worktree path or name |
| Branch | Mechanical | When it changes | Branch name |
| Pull request links | Claude | When it opens or finds one | List of URLs |
| Tickets | Claude; optional | Added when the conversation starts working on another ticket; never removed | Up to 5 ticket keys, e.g. `PMP-2216` |
| Last update | Mechanical | Every turn | Date and time |

The text Claude writes on a card (title and description) is in the **user's configured Claude
language**. There is no long explanation: the card says what the conversation is, and the
conversation itself, one click away, says the rest.

The title says what the conversation is about, never only a ticket key or pull request number,
which the card already shows in fields of their own: a title such as "Triage PR 1234" or "Plan
PMP-4321" adds nothing. For implementing a ticket it is just what the ticket delivers ("FCA phone
number without +44 prefix"); for any other work, a prefix naming the kind of work and then what
("Bugfix: self-referenced firms regression", "Triage: BRS intermediary and firm import").

## 3. Card lifecycle

| Event | Effect on the board |
| --- | --- |
| First message in a new session | The card is created in **To do**, with status *Processing* and the default content of §3.1. It appears straight away, before Claude has written anything. |
| Every Claude response | The status and the time are refreshed. The description and the pull requests only when they change. |
| Session archived in Claude Code | The card moves to the **Archived** section, below the columns. |
| Session deleted in Claude Code | The card disappears from the board. |
| Conversation rewound in Claude Code, which continues it under a new session | The two cards become one, the new session's, keeping the old card's content (titles, description, notes, column) and the pull requests and tickets of both. |

There is no other way to close a card. When something is completely finished, the user
archives the conversation in Claude; the four columns are all working columns.

### 3.1 Newly created card

Until Claude writes its first content, the card shows:

- Title: **New conversation**
- Short description: **The agent is still processing the first prompt. The card will update
  when it finishes.**

It behaves like any other card: it opens the conversation, can be dragged, and takes notes.

## 4. Statuses

Closed list, with the name shown on the board:

| Status | Meaning |
| --- | --- |
| **Processing** | Claude is working on a message |
| **Ready** | Claude is idle, waiting for the next message |
| **Background task** | Claude accepts messages but has a task running in the background (agent, command, workflow), started in this turn or an earlier one |
| **Waiting** | Claude is waiting for the user to answer: a question or a permission |

The logic that decides the status:

1. The user sends a prompt: **Processing**.
2. The agent ends its turn:
   - if it asked the user for input: **Waiting**;
   - otherwise, if any background task is still running, from this turn or an earlier one:
     **Background task**;
   - otherwise: **Ready**.

Decisions:

- The status is **mechanical**: Claude Code hooks set it, with no tokens spent and nothing
  asked of the agent. Claude only writes content.
- *Waiting* covers both questions and permission prompts. They are not told apart.
- *Background task* need not be 100% exact. If a background task ends and nobody notices, the
  status corrects itself on the next turn.
- The watch Claude Code arms on an Artifact it publishes (new versions and comments, for as long
  as the session lives) is not background work: on its own it leaves the card *Ready*.
- When a session ends (the app closes, the session dies), the card goes to *Ready*. There is no
  timeout: a card can stay in *Processing* until another event arrives.
- **Archived cards have no status**: no colour and no value.
- Subagents do not touch the board. Only the main session counts.

## 5. The board

### 5.1 Layout

- Local web page, designed for **full screen**, always in **dark mode**. Browser: Brave.
- Four columns side by side: **To do**, **On hold**, **Working on**, **Pending approval**.
- Below the columns, a **legend** of status colours.
- Below the legend, an **Archived** section with the cards of archived sessions, unobtrusive.
  Archived cards have no status or colour (§4), which is why the legend sits above them.

### 5.2 Card

| Where | What is shown |
| --- | --- |
| On the card | Title, repository (a link to its web page, from its `origin` remote), branch, tickets when there are any, one after another (each key opens its ticket in Jira; a copy button just before it, shown while the pointer is over that ticket and taking its space even while hidden, copies the key). In the history, clicking a ticket key copies it. Border or background colour by status. Long names wrap onto several lines instead of being cut. |
| On hover (tooltip) | Short description, worktree, time of the last update. Over the notes icon, the notes instead. |
| On click | The session opens in the Claude desktop app. There is no popup with details. |
| On the card, top-right corner | A notes icon, always visible: grey without notes, amber with them. It opens a popup with only the notes. |
| On the card, bottom-right corner | One icon per pull request, in its state's colour, linking to it on GitHub. |

### 5.3 User interaction

- These interactions are saved, and only these:
  - **Dragging** a card: from one column to another, or to another position in the same
    column. The order inside each column is manual.
  - **Grouping** cards: a card dropped on another card forms a group with it, headed by a name
    the user can edit ("Group" by default). A card dropped on a card of a group joins that group.
    A group is dragged from its header or its margins and moves as a whole, to another column
    or position; a card inside it is dragged on its own, to another place in the group or out
    of it. A group left with one card stops being a group. Groups never nest, and they are the
    user's alone: no hook or agent sees them.
  - **Editing a card's title.** The user's title is kept apart from the agent's and shown
    instead of it, so the agent replacing its own title never changes what the user wrote.
    Clearing the title restores the agent's.
  - **Writing notes** in the notes popup: free text for the user only, saved automatically.
    The agent never sees them.
- **Archived** cards cannot be dragged; they sort themselves (by when they were archived, or by
  last activity when that is unknown) and are grouped
  like the Claude app's sidebar: one group per day for the last week (Today, Yesterday, Oct 5…)
  and the rest under Older. Their title can
  still be edited.
- A move, a title or a note shows at once and stays on screen while it is saved, even when the
  server is slow to answer: a board refresh that left before the save finished is thrown away.
- Column, position, groups, edited titles and notes persist across page reloads. A card whose
  session is archived keeps its group and goes back to it if the session is unarchived.
- A card in *Ready* or *Waiting* is highlighted when its status changed after the user last
  dismissed it. Only a button on the highlighted card dismisses it; opening, dragging or
  renaming the card does not. The same button can highlight a card in *Ready* or *Waiting*
  again. Cards in *Processing* or *Background task* are never highlighted, and neither are
  archived ones. Closing a session or the app never highlights a card.
- Everything else is read-only: the description is not edited from the board.

### 5.4 Search

Below the page title and a horizontal separator, a search box with a magnifier icon. It matches
the text typed against each card's title, short description, repository, branch and ticket. Cards
that do not match fade out so the ones that do stand out;
nothing moves or disappears. The search is not saved.

### 5.5 History

A **History** button opens a side panel on the right, to review at the end of the day what the
user was working on and when.

- An entry is recorded every time a card moves into *Processing* from any other status.
- An entry for the same conversation as the previous one is dropped: alternating prompts to
  two conversations all show (10:10 A, 10:11 B, 10:12 A, 10:15 B), several prompts in a row to
  one conversation show once.
- Entries are grouped by day (Today, Yesterday, Oct 7, Oct 6…) and sorted newest first. Each
  shows its time, the conversation's title and, if any, its tickets one after another, each of
  which copies to the clipboard on click.

### 5.6 Pull request status

Each pull request icon shows the first state that applies, in this order, with no legend:
merged (purple), closed without merging (GitHub's closed pull request icon, red), CI running
(yellow, even when another check has already failed), CI failed (red), merge conflicts (an
orange icon of its own), ready to merge (CI green, approvals met, nothing else blocking: a green
check in a circle), and otherwise the plain icon in green. Claude only reports which
pull requests a conversation has; the dashboard itself polls the state of the pull requests of
conversations that are not archived, until they are merged (a closed one can be reopened), so it
stays current even when the conversation is idle. On an archived card, hovering a pull request
icon that is not merged reads its state again.

All four columns are as tall as the tallest one.

### 5.7 Refresh

The page **refreshes on its own** while it is open: a new card or a status change shows up
within a few seconds without pressing F5. A refresh never loses the scroll position nor closes
the notes popup. The server pushes the board when it changes instead of the page asking for it
every few seconds, and a request does not read every file again: it answers from what the
server keeps in memory, so the board stays fast with hundreds of cards and a busy machine. When
the push is down (the server crashed or is starting again) the page falls back to asking, and
picks the push up again once the server is back.

## 6. Automation

### 6.1 Global instruction

In `~/.claude/CLAUDE.md`, an instruction so that every agent:

1. Creates the conversation's card in its first response, with a title and a description. If
   it does not know yet what the work is about, the title is provisional and the agent replaces
   it once it does; a title the user edited is shown instead of the agent's either way.
2. Updates the short description **only when it no longer fits** (it should rarely change).
3. Adds links to new pull requests, if any.

Nothing has to be written on every response, so a normal turn costs the agent nothing.

A project script does the file writing, so the agent only calls it with the content and never
needs to know the format.

### 6.2 Hooks

Claude Code hooks do the mechanical part and watch the part that depends on the agent:

| Moment | What the hook does |
| --- | --- |
| The user sends a prompt | Creates the card if it does not exist (with the content of §3.1); sets *Processing*. In the background, starts the server if it is down. |
| Claude asks for input (question or permission) | Sets *Waiting*. |
| Claude presents a plan in plan mode | Writes the card from the plan, before the user is asked to approve it: from the comment the agent opens the plan with (title, description, tickets), or, with no comment and no title on the card yet, a provisional title from the plan's first heading. The comment is taken out of the plan the user reads (the session's plan file and the tool call), and approving the plan stays with the user. In plan mode the agent cannot run the script, and the stop is never blocked. |
| Claude ends its response | Applies the logic of §4: *Background task* or *Ready*. **If the card does not exist yet, blocks the stop once and asks the agent to create it**, before it really stops. |
| The session ends | Sets *Ready*. |

The hook only forces the card's creation, and only when the agent skipped it. Later changes
(description, pull requests) are the agent's call.

### 6.3 Time budget

- Mechanical hooks (status, card creation): fractions of a second.
- The agent's content update: a few seconds. Never a minute.

### 6.4 Starting the server

- The server starts on its own when any Claude Code session starts and on every prompt, if it
  is not already running. It can also be started, stopped and restarted by hand.
- Starting it never blocks or breaks a Claude Code session: if it fails, the session carries on
  normally and only the board is unavailable. Hooks keep writing the card files whether or not
  the server runs.

## 7. Location

- A dedicated repository, `claude-dashboard`, in any local folder. Everything lives there: the
  page, the hook scripts, the script that writes the conversation files, and the data (one file
  per conversation).
- Outside the repository, because Claude Code reads them from a fixed place, only two pointers:
  - The `hooks` block in `~/.claude/settings.json`, which calls the repository scripts.
  - An instruction in `~/.claude/CLAUDE.md` (§6.1).
- Conversation data is personal and stays out of git.
- A `README.md` at the repository root explains how the board works and, step by step, what to
  configure in `~/.claude` to make it work on a new machine.

## 8. Out of scope

- Conversations outside Claude Code (claude.ai web, Chrome extension, other machines).
- Editing content from the board.
- Light mode, mobile layout or narrow windows.
- Any way of sharing the board with other people.
