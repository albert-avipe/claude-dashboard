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
- **English everywhere except card text.** Code, documentation, UI and the card's section
  headings are in English. Only the text the agent writes on a card (title, description,
  Markdown body) follows the user's configured Claude language.

## 2. What a card is

A card is **one Claude Code session** on this computer, identified by its `session_id`. Only
Claude Code: conversations on claude.ai web or in the Chrome extension are out.

### 2.1 Fields

| Field | Written by | Changes | Format |
| --- | --- | --- | --- |
| Short title | Claude when the card is created; afterwards only the user, on the board | Only when the user edits it | Plain text |
| Short description | Claude | Rarely; a little longer than the title | Plain text |
| Status | Mechanical (hooks); see §4 | Every turn | One value from a closed list |
| Long explanation | Claude | Every response, always | Markdown |
| Repository | Mechanical | Never | Repository name |
| Worktree | Mechanical | Never | Worktree path or name |
| Branch | Mechanical | When it changes | Branch name |
| Pull request links | Claude | When it opens or finds one | List of URLs |
| Last update | Mechanical | Every turn | Date and time |

The text Claude writes on a card (title, description, Markdown) is in the **user's configured
Claude language**.

### 2.2 Structure of the long explanation

The Markdown always starts with these sections, in this order. A section with nothing to say
is **removed entirely**, never left empty:

1. **Last session**: what happened in the last response.
2. **Pending**: what is left to do.
3. **External blockers**: what waits on someone or something outside the conversation.

The section headings are always in English (`## Last session`, `## Pending`,
`## External blockers`), even when the text under them is in another language. The rest of the document is free:
each agent explains what the conversation is about in whatever format suits it.

## 3. Card lifecycle

| Event | Effect on the board |
| --- | --- |
| First message in a new session | The card is created in **To do**, with status *Processing* and the default content of §3.1. It appears straight away, before Claude has written anything. |
| Every Claude response | The Markdown (always), the status and the time are refreshed. Title and description only when needed. |
| Session archived in Claude Code | The card moves to the **Archived** section, below the columns. |
| Session deleted in Claude Code | The card disappears from the board. |

There is no other way to close a card. When something is completely finished, the user
archives the conversation in Claude; the four columns are all working columns.

### 3.1 Newly created card

Until Claude writes its first content, the card shows:

- Title: **New conversation**
- Short description: **The agent is still processing the first prompt. The card will update
  when it finishes.**
- No long explanation.

A card in this state **does not open**: clicking it shows no popup, since there is no Markdown
yet. The tooltip still shows the default description. It can be dragged like any other.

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
- When a session ends (the app closes, the session dies), the card goes to *Ready*. There is no
  timeout: a card can stay in *Processing* until another event arrives.
- **Archived cards have no status**: no colour and no value.
- Subagents do not touch the board. Only the main session counts.

## 5. The board

### 5.1 Layout

- Local web page, designed for **full screen**, always in **dark mode**. Browser: Brave.
- Four columns side by side: **To do**, **On hold**, **Working on**, **Testing**.
- Below the columns, a **legend** of status colours.
- Below the legend, an **Archived** section with the cards of archived sessions, unobtrusive.
  Archived cards have no status or colour (§4), which is why the legend sits above them.

### 5.2 Card

Three levels of detail, from most to least visible:

| Where | What is shown |
| --- | --- |
| On the card | Title, repository, branch. Border or background colour by status. Long names wrap onto several lines instead of being cut. |
| On hover (tooltip) | Short description, worktree, time of the last update. |
| On click (popup) | The long explanation rendered as Markdown, a link to the repository's web page (from its `origin` remote), and the pull request links. |
| On the card (hover) and in the popup | A link that opens the session in the Claude desktop app. |
| On the card, bottom-right corner | A small icon when the user has written notes on it, and one per pull request, in its state's colour, linking to it on GitHub. |

### 5.3 User interaction

- Three interactions are saved, and only these three:
  - **Dragging** a card: from one column to another, or to another position in the same
    column. The order inside each column is manual.
  - **Editing a card's title.** The agent writes the title once, when it creates the card, and
    never touches it again; from then on only the user changes it, from the board. Clearing
    the title restores the one the agent wrote.
  - **Writing notes** in the popup: free text for the user only, saved automatically. The
    agent never sees them.
- **Archived** cards cannot be dragged; they sort themselves (by last update) and are grouped
  like the Claude app's sidebar: one group per day for the last week (Today, Yesterday, Oct 5…)
  and the rest under Older. Their title can
  still be edited.
- Column, position, edited titles and notes persist across page reloads.
- A card in *Ready* or *Waiting* is highlighted when its status changed after the user last
  dismissed it. Only a button on the highlighted card, or one in its popup, dismisses it;
  opening, dragging or renaming the card does not. The same buttons can highlight a card in
  *Ready* or *Waiting* again. Cards in *Processing* or *Background task* are never
  highlighted, and neither are archived ones.
- Everything else is read-only: description and Markdown are not edited from the board.

### 5.4 Search

Below the page title and a horizontal separator, a search box with a magnifier icon. It matches
the text typed against each card's title, short description, repository and branch, never
against the Markdown body. Cards that do not match fade out so the ones that do stand out;
nothing moves or disappears. The search is not saved.

### 5.5 Pull request status

Pull request links are coloured by state: red when CI fails, yellow while CI runs, purple when
merged, green otherwise, with the state in words on hover; no legend. Claude only reports which
pull requests a conversation has; the dashboard itself polls the state of open pull requests,
so it stays current even when the conversation is idle.

All four columns are as tall as the tallest one.

### 5.6 Refresh

The page **refreshes on its own** while it is open: a new card or a status change shows up
within a few seconds without pressing F5. A refresh never loses the scroll position nor closes
an open popup.

## 6. Automation

### 6.1 Global instruction

In `~/.claude/CLAUDE.md`, an instruction so that every agent, **as the last step after
answering a message**:

1. Creates the conversation's card if it does not exist, with its title. The agent never
   changes the title afterwards.
2. Updates the short description **only when needed** (it should rarely change).
3. Updates the long explanation **always**.
4. Adds links to new pull requests, if any.

A project script does the file writing, so the agent only calls it with the content and never
needs to know the format.

### 6.2 Hooks

Claude Code hooks do the mechanical part and watch the part that depends on the agent:

| Moment | What the hook does |
| --- | --- |
| The user sends a prompt | Creates the card if it does not exist (with the content of §3.1); sets *Processing*. |
| Claude asks for input (question or permission) | Sets *Waiting*. |
| Claude ends its response | Applies the logic of §4: *Background task* or *Ready*. **Checks whether the agent updated the conversation file during this turn; if not, blocks the stop and asks it to**, before it really stops. |
| The session ends | Sets *Ready*. |

Chosen reliability level: the hook forces the update **only when the agent skipped it**. In the
normal case the agent does it on its own as the last step and the hook adds no extra turn.
When it has to force it, it costs one short turn.

### 6.3 Time budget

- Mechanical hooks (status, card creation): fractions of a second.
- The agent's content update: a few seconds. Never a minute.

### 6.4 Starting the server

- The server starts on its own when any Claude Code session starts, if it is not already
  running. It can also be started, stopped and restarted by hand.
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
