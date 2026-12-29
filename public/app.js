'use strict';
const COLUMNS = [
  ['todo', 'To do'],
  ['onhold', 'On hold'],
  ['working', 'Working on'],
  ['pendingapproval', 'Pending approval'],
];
const STATUSES = {
  processing: ['Processing', 'var(--processing)'],
  ready: ['Ready', 'var(--ready)'],
  background: ['Background task', 'var(--background)'],
  waiting: ['Waiting', 'var(--waiting)'],
};
const POLL_MS = 2000;

const boardEl = document.getElementById('board');
const archivedEl = document.getElementById('archived');
const tipEl = document.getElementById('tip');
const notesModal = document.getElementById('notes-modal');
const syncEl = document.getElementById('sync');

const cardEls = new Map();
const groupEls = new Map();
const containers = new Map();
// What is being dragged: { kind: 'card' | 'group', el, from: the group a card left, if any }.
let dragging = null;
// The card under the pointer that a dropped card would be grouped with.
let mergeTarget = null;
let dropped = false;

function buildColumns() {
  for (const [key, label] of COLUMNS) {
    const section = document.createElement('section');
    section.className = 'column';
    const heading = document.createElement('h2');
    heading.append(`${label} `);
    const count = document.createElement('span');
    count.className = 'count';
    heading.append(count);
    const cards = document.createElement('div');
    cards.className = 'cards';
    cards.dataset.col = key;
    section.append(heading, cards);
    boardEl.append(section);
    containers.set(key, { cards, count });
    cards.addEventListener('dragover', onDragOver);
    cards.addEventListener('drop', (event) => {
      event.preventDefault();
      if (dragging) dropped = true;
    });
  }
  const legend = document.getElementById('legend');
  for (const [label, color] of Object.values(STATUSES)) {
    const item = document.createElement('span');
    item.style.setProperty('--c', color);
    item.textContent = label;
    legend.append(item);
  }
}

function insertByY(container, y) {
  const after = [...container.children].find((el) => {
    if (el === dragging.el) return false;
    const box = el.getBoundingClientRect();
    return y < box.top + box.height / 2;
  });
  container.insertBefore(dragging.el, after || null);
}

function setMergeTarget(card) {
  if (mergeTarget === card) return;
  if (mergeTarget) mergeTarget.classList.remove('merge-target');
  mergeTarget = card;
  if (card) card.classList.add('merge-target');
}

// A card dropped on the middle of another card is grouped with it; near a card's top or bottom
// edge, or between cards and groups, it only moves. Over a group's header it moves next to the
// group, out of it. A group moves as a whole, among the column's cards and groups, never into one.
function onDragOver(event) {
  if (!dragging) return;
  event.preventDefault();
  const column = event.currentTarget;
  if (dragging.kind === 'group') {
    insertByY(column, event.clientY);
    return;
  }
  const card = event.target.closest('.card');
  if (card === dragging.el) return;
  if (card) {
    const box = card.getBoundingClientRect();
    const at = (event.clientY - box.top) / box.height;
    if (at > 0.25 && at < 0.75) {
      setMergeTarget(card);
      return;
    }
    setMergeTarget(null);
    card.parentElement.insertBefore(dragging.el, at < 0.5 ? card : card.nextSibling);
    return;
  }
  setMergeTarget(null);
  const groupCards = event.target.closest('.group-cards');
  const group = event.target.closest('.group');
  if (groupCards) insertByY(groupCards, event.clientY);
  else if (group) {
    const box = group.getBoundingClientRect();
    column.insertBefore(dragging.el, event.clientY < box.top + box.height / 2 ? group : group.nextSibling);
  } else insertByY(column, event.clientY);
}

function startDrag(event, kind, el) {
  dragging = { kind, el, from: kind === 'card' ? el.closest('.group') : null };
  dropped = false;
  hideTip();
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', el.dataset.id);
  requestAnimationFrame(() => el.classList.add('dragging'));
}

function finishDrag() {
  const { kind, el, from } = dragging;
  el.classList.remove('dragging');
  if (kind === 'card' && dropped && mergeTarget) groupWith(mergeTarget, el);
  setMergeTarget(null);
  dragging = null;
  dropped = false;
  // A group the card left with a single card in it is no longer a group.
  if (from) dissolveIfSmall(from);
  updateCounts();
  saveColumns();
}

// The card joins the target's group, after the target; a target in no group starts one, in its place.
function groupWith(target, card) {
  if (target.closest('.group')) {
    target.after(card);
    return;
  }
  const group = createGroup();
  group.dataset.id = `group-${crypto.randomUUID()}`;
  setGroupName(group, 'Group');
  groupEls.set(group.dataset.id, group);
  target.replaceWith(group);
  group.querySelector('.group-cards').append(target, card);
}

function dissolveIfSmall(group) {
  const cards = [...group.querySelector('.group-cards').children];
  if (cards.length > 1) return;
  if (group.isConnected) group.replaceWith(...cards);
  groupEls.delete(group.dataset.id);
}

// A group of cards the user made on the board. Dragged from its header or its margins it moves as
// a whole; a card inside it is dragged on its own.
function createGroup() {
  const el = document.createElement('div');
  el.className = 'group';
  el.draggable = true;
  const header = document.createElement('div');
  header.className = 'group-header';
  const name = document.createElement('span');
  name.className = 'group-name';
  const edit = document.createElement('button');
  edit.className = 'group-edit';
  edit.type = 'button';
  edit.title = 'Rename group';
  edit.textContent = '✎';
  edit.addEventListener('click', (event) => {
    event.stopPropagation();
    startGroupNameEdit(el);
  });
  header.append(name, edit);
  const cards = document.createElement('div');
  cards.className = 'group-cards';
  el.append(header, cards);
  el.addEventListener('dragstart', (event) => {
    if (event.target === el) startDrag(event, 'group', el);
  });
  el.addEventListener('dragend', () => {
    if (dragging && dragging.el === el) finishDrag();
  });
  return el;
}

function setGroupName(el, name) {
  el._name = name;
  el.querySelector('.group-name').textContent = name;
}

// Enter or clicking away saves, Escape cancels, an empty name gives back the default one.
function startGroupNameEdit(el) {
  if (el._editing) return;
  el._editing = true;
  el.draggable = false;
  const nameEl = el.querySelector('.group-name');
  const input = document.createElement('input');
  input.className = 'group-name-input';
  input.value = el._name;
  input.maxLength = 80;
  nameEl.replaceWith(input);

  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;
    const value = input.value.trim();
    if (save && value !== el._name) {
      await writeThenRefresh(() =>
        fetch('/api/group-name', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: el.dataset.id, name: value }),
        }),
      );
    }
    input.replaceWith(nameEl);
    setGroupName(el, save ? value || 'Group' : el._name);
    el._editing = false;
    el.draggable = true;
  };
  for (const type of ['click', 'mousedown', 'dblclick']) {
    input.addEventListener(type, (event) => event.stopPropagation());
  }
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') finish(true);
    else if (event.key === 'Escape') {
      event.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.focus();
  input.select();
}

function titleSpan(text) {
  const span = document.createElement('span');
  span.className = 'card-title-text';
  span.textContent = text;
  return span;
}

const NOTES_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
  '<path d="M3 1.5h7l3 3v10H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>' +
  '<path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
  '</svg>';

// Always visible: grey without notes, amber with them. Opens the notes popup. While the pointer
// is over it, the tooltip shows the notes instead of the card's details.
function notesButton(el) {
  const button = document.createElement('button');
  button.className = 'card-action card-notes-button';
  button.type = 'button';
  button.innerHTML = NOTES_ICON_SVG;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    hideTip();
    openNotes(el);
  });
  button.addEventListener('mouseenter', () => showNotesTip(el));
  button.addEventListener('mouseleave', (event) => showTip(el, event));
  return button;
}

function editButton(el) {
  const edit = document.createElement('button');
  edit.className = 'card-action card-edit';
  edit.type = 'button';
  edit.title = "Edit title (leave it empty to restore the agent's title)";
  edit.textContent = '✎';
  edit.addEventListener('click', (event) => {
    event.stopPropagation();
    startTitleEdit(el);
  });
  return edit;
}

// A pull request ready to merge shows a check in a circle instead of the pull request glyph.
const READY_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
  '<circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
  '<path d="M5.2 8.2 7.1 10.1 10.9 6.1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';

// A closed pull request shows GitHub's closed pull request glyph.
const CLOSED_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
  '<path fill="currentColor" d="M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 5.5a.75.75 0 0 1 .75.75v3.378a2.251 2.251 0 1 1-1.5 0V7.25a.75.75 0 0 1 .75-.75Zm-2.03-5.273a.75.75 0 0 1 1.06 0l.97.97.97-.97a.748.748 0 0 1 1.265.332.75.75 0 0 1-.205.729l-.97.97.97.97a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-.97-.97-.97.97a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734l.97-.97-.97-.97a.75.75 0 0 1 0-1.06ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z"/>' +
  '</svg>';

// Merge conflicts show Octicons' git-compare glyph.
const CONFLICT_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
  '<path fill="currentColor" d="M9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM6 12v-1.646a.25.25 0 0 1 .427-.177l2.396 2.396a.25.25 0 0 1 0 .354l-2.396 2.396A.25.25 0 0 1 6 15.146V13.5H5A2.5 2.5 0 0 1 2.5 11V5.372a2.25 2.25 0 1 1 1.5 0V11a1 1 0 0 0 1 1ZM4 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0ZM12.75 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z"/>' +
  '</svg>';

const PR_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
  '<circle cx="4" cy="3.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
  '<circle cx="4" cy="12.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
  '<circle cx="12" cy="12.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
  '<path d="M4 5.3v5.4M12 10.7V7a2.5 2.5 0 0 0-2.5-2.5H7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
  '<path d="M8.5 3 7 4.5 8.5 6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';

const PR_KIND_ICONS = { ready: READY_ICON_SVG, closed: CLOSED_ICON_SVG, conflict: CONFLICT_ICON_SVG };

// The server does not poll the pull requests of archived cards; hovering one of their icons asks
// it to read that pull request once, unless it is merged or was asked for in the last 15 seconds.
const PR_REFRESH_MIN_MS = 15 * 1000;
const prRefreshedAt = new Map();

function refreshArchivedPullRequest(el, url) {
  const status = el._data.prStatus[url];
  if (status && status.kind === 'merged') return;
  if (Date.now() - (prRefreshedAt.get(url) || 0) < PR_REFRESH_MIN_MS) return;
  prRefreshedAt.set(url, Date.now());
  writeThenRefresh(() =>
    fetch('/api/pr-refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),
  );
}

// One icon per pull request, in its state's colour, linking to it on GitHub. Rebuilt only when
// the pull requests or their states change, so the icons do not flicker on every refresh.
function updatePullRequestIcons(container, el, card) {
  const signature = JSON.stringify(card.prs.map((url) => [url, card.prStatus[url] && card.prStatus[url].kind]));
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  container.replaceChildren(
    ...card.prs.map((url) => {
      const status = card.prStatus[url];
      const link = document.createElement('a');
      link.className = `card-pr pr-${status ? status.kind : 'unknown'}`;
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.draggable = false;
      link.title = status && status.kind === 'draft' ? `${pullRequestLabel(url)} (draft)` : pullRequestLabel(url);
      link.innerHTML = PR_KIND_ICONS[status && status.kind] || PR_ICON_SVG;
      link.addEventListener('click', (event) => event.stopPropagation());
      // The card's own tooltip would cover the link's, so it steps aside while over a link.
      link.addEventListener('mouseenter', () => {
        hideTip();
        if (el._archived) refreshArchivedPullRequest(el, url);
      });
      link.addEventListener('mouseleave', (event) => showTip(el, event));
      return link;
    }),
  );
}

function createCard(isArchived) {
  const el = document.createElement('div');
  el.className = 'card';
  const title = document.createElement('div');
  title.className = 'card-title';
  title.append(titleSpan(''), editButton(el));
  const repo = document.createElement('div');
  repo.className = 'card-meta card-repo';
  const branch = document.createElement('div');
  branch.className = 'card-meta card-branch';
  const ticket = cardTicket();
  const prIcons = document.createElement('span');
  prIcons.className = 'card-prs';
  el.append(title, repo, branch, ticket, prIcons, notesButton(el), seenToggleButton(el));
  el.draggable = !isArchived;

  el.addEventListener('mouseenter', (event) => showTip(el, event));
  el.addEventListener('mousemove', moveTip);
  el.addEventListener('mouseleave', hideTip);
  // The desktop app registers the claude:// protocol, so this opens the session in the app.
  el.addEventListener('click', () => {
    if (!el._editing && el._data.appLink) window.location.href = el._data.appLink;
  });
  if (!isArchived) {
    el.addEventListener('dragstart', (event) => startDrag(event, 'card', el));
    el.addEventListener('dragend', () => {
      if (dragging && dragging.el === el) finishDrag();
    });
  }
  return el;
}

function updateCard(el, card, isArchived) {
  el._data = card;
  el.dataset.id = card.id;
  const status = isArchived ? 'none' : card.status || 'none';
  el.className = `card status-${status}${card.pending ? ' pending' : ''}${dragging && dragging.el === el ? ' dragging' : ''}${el._editing ? ' editing' : ''}${card.attention ? ' attention' : ''}`;
  el.classList.toggle('openable', Boolean(card.appLink));
  const [title, repo, branch] = el.children;
  const notes = el.querySelector('.card-notes-button');
  notes.classList.toggle('has-notes', Boolean(card.hasNotes));
  notes.setAttribute('aria-label', card.hasNotes ? 'Notes' : 'Add notes');
  updatePullRequestIcons(el.querySelector('.card-prs'), el, card);
  el.classList.toggle('has-icons', card.prs.length > 0);
  if (!el._editing) title.firstChild.textContent = card.title;
  el._archived = isArchived;
  updateSeenButtons(el);
  updateRepoLine(repo, card);
  repo.hidden = !card.repo;
  branch.textContent = card.branch;
  branch.hidden = !card.branch;
  updateCardTicket(el.querySelector('.card-ticket'), card);
}

// On a card each ticket key opens its ticket (when data/config.json has a ticketUrl pattern),
// and a copy button just before it, shown while the pointer is over that ticket, copies the key.
// The button keeps its space while hidden, so showing it moves nothing on the line.
function cardTicket() {
  const line = document.createElement('div');
  line.className = 'card-meta card-ticket';
  return line;
}

function ticketItem(ticket) {
  const item = document.createElement('span');
  item.className = 'ticket-item';
  const copy = document.createElement('button');
  copy.className = 'ticket-copy-button';
  copy.type = 'button';
  copy.title = `Copy ${ticket.key}`;
  copy.innerHTML = COPY_ICON_SVG;
  copy.addEventListener('click', async (event) => {
    event.stopPropagation();
    const copied = await copyText(ticket.key);
    copy.classList.add(copied ? 'copied' : 'copy-failed');
    copy.title = copied ? 'Copied' : 'Copy failed';
    setTimeout(() => {
      copy.classList.remove('copied', 'copy-failed');
      copy.title = `Copy ${ticket.key}`;
    }, 1200);
  });
  const link = document.createElement('a');
  link.className = 'ticket-link';
  link.textContent = ticket.key;
  link.draggable = false;
  link.addEventListener('click', (event) => event.stopPropagation());
  if (ticket.url) {
    link.href = ticket.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = `Open ${ticket.key}`;
  }
  item.append(copy, link);
  return item;
}

const COPY_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">' +
  '<rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
  '<path d="M3 11V3a1 1 0 0 1 1-1h7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
  '</svg>';

function updateCardTicket(line, card) {
  line.hidden = card.tickets.length === 0;
  const signature = JSON.stringify(card.tickets);
  if (line.dataset.signature === signature) return;
  line.dataset.signature = signature;
  line.replaceChildren(
    ...card.tickets.flatMap((ticket, i) => (i === 0 ? [ticketItem(ticket)] : [', ', ticketItem(ticket)])),
  );
}

// The Clipboard API can be refused (some embedded browsers deny the permission); the older
// copy command on a temporary text field still works there.
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    return copied;
  }
}

// In the history, the ticket key copies itself to the clipboard on click, and says so for a
// moment.
function ticketButton() {
  const button = document.createElement('button');
  button.className = 'ticket-copy';
  button.type = 'button';
  button.title = 'Copy ticket number';
  button.addEventListener('click', async (event) => {
    event.stopPropagation();
    const key = button.dataset.ticket;
    if (!key) return;
    button.textContent = (await copyText(key)) ? 'copied' : 'copy failed';
    button.classList.add('copied');
    setTimeout(() => {
      button.classList.remove('copied');
      button.textContent = button.dataset.ticket;
    }, 1200);
  });
  return button;
}

// The repository name links to its web page when the origin remote gives one.
function updateRepoLine(repo, card) {
  const signature = `${card.repo}\n${card.repoUrl}`;
  if (repo.dataset.signature === signature) return;
  repo.dataset.signature = signature;
  if (!card.repoUrl) {
    repo.replaceChildren(card.repo);
    return;
  }
  const link = externalLink(card.repoUrl, card.repo);
  link.draggable = false;
  link.addEventListener('click', (event) => event.stopPropagation());
  repo.replaceChildren(link);
}

function startTitleEdit(el) {
  if (el._editing) return;
  el._editing = true;
  el.classList.add('editing');
  el.draggable = false;
  hideTip();
  const title = el.firstChild;
  const input = document.createElement('input');
  input.className = 'card-title-input';
  input.value = el._data.title;
  input.maxLength = 200;
  title.replaceChildren(input);

  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;
    const value = input.value;
    if (save && value.trim() !== el._data.title) {
      await writeThenRefresh(() =>
        fetch('/api/title', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: el.dataset.id, title: value }),
        }),
      );
    }
    title.replaceChildren(
      titleSpan(save && value.trim() ? value.trim() : el._data.title),
      editButton(el),
    );
    el._editing = false;
    el.classList.remove('editing');
    el.draggable = !el._archived;
    poll();
  };
  for (const type of ['click', 'mousedown', 'dblclick']) {
    input.addEventListener(type, (event) => event.stopPropagation());
  }
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') finish(true);
    else if (event.key === 'Escape') {
      event.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.focus();
  input.select();
}

function showTip(el, event) {
  const card = el._data;
  notesTipFor = null;
  tipEl.replaceChildren();
  const desc = document.createElement('div');
  desc.className = 'tip-desc';
  desc.textContent = card.description;
  tipEl.append(desc);
  const lines = [];
  if (card.worktree) lines.push(`Worktree: ${card.worktree}`);
  if (card.updatedAt) lines.push(`Updated: ${new Date(card.updatedAt).toLocaleString('en-GB')}`);
  for (const text of lines) {
    const line = document.createElement('div');
    line.className = 'tip-line';
    line.textContent = text;
    tipEl.append(line);
  }
  tipEl.hidden = false;
  moveTip(event);
}

// The notes are read when the pointer reaches the icon; the card tooltip only shows that it
// is loading until they arrive, and nothing is drawn if the pointer has moved on by then.
const NOTES_TIP_MAX = 1500;
let notesTipFor = null;

function tipLine(text) {
  const line = document.createElement('div');
  line.className = 'tip-line';
  line.textContent = text;
  return line;
}

function renderNotesTip(...children) {
  tipEl.replaceChildren(...children);
  tipEl.hidden = false;
  moveTip(tipPointer);
}

async function showNotesTip(el) {
  notesTipFor = el;
  if (!el._data.hasNotes) {
    renderNotesTip(tipLine('No notes yet. Click to add some.'));
    return;
  }
  renderNotesTip(tipLine('Loading notes…'));
  let text = null;
  try {
    const response = await fetch(`/api/notes/${encodeURIComponent(el.dataset.id)}`, { cache: 'no-store' });
    if (response.ok) text = (await response.json()).notes;
  } catch {}
  if (notesTipFor !== el) return;
  if (text === null) {
    renderNotesTip(tipLine('Could not load the notes.'));
    return;
  }
  const body = document.createElement('div');
  body.className = 'tip-notes';
  body.textContent = text.length > NOTES_TIP_MAX ? `${text.slice(0, NOTES_TIP_MAX).trimEnd()}…` : text;
  renderNotesTip(body);
}

let tipPointer = { clientX: 0, clientY: 0 };

function moveTip(event) {
  tipPointer = { clientX: event.clientX, clientY: event.clientY };
  const margin = 14;
  const width = tipEl.offsetWidth;
  const height = tipEl.offsetHeight;
  const x = Math.min(event.clientX + margin, window.innerWidth - width - 8);
  const y = Math.min(event.clientY + margin, window.innerHeight - height - 8);
  tipEl.style.left = `${Math.max(8, x)}px`;
  tipEl.style.top = `${Math.max(8, y)}px`;
}

function hideTip() {
  notesTipFor = null;
  tipEl.hidden = true;
}

function updateCounts() {
  for (const [key] of COLUMNS) {
    const { cards, count } = containers.get(key);
    count.textContent = String(cards.querySelectorAll('.card').length);
  }
}

function placeInOrder(container, ids) {
  let previous = null;
  for (const id of ids) {
    const el = cardEls.get(id) || groupEls.get(id);
    if (!el) continue;
    const expected = previous ? previous.nextSibling : container.firstChild;
    if (el !== expected) container.insertBefore(el, expected);
    previous = el;
  }
}

const searchInput = document.getElementById('search');
const filterCount = document.getElementById('search-count');

// Case- and accent-insensitive, so "sessio" finds "sessió".
function normalizeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

// A card matches when every word of the query appears in its title, description, repository,
// branch or ticket. Archived cards fade like the rest but are left out of the count, which covers
// the columns only.
function applyFilters() {
  const terms = normalizeText(searchInput.value).split(/\s+/).filter(Boolean);
  const active = terms.length > 0;
  let matches = 0;
  let total = 0;
  for (const el of cardEls.values()) {
    const card = el._data;
    const haystack = normalizeText([card.title, card.description, card.repo, card.branch, ...card.tickets.map((ticket) => ticket.key)].join('\n'));
    const hit = terms.every((term) => haystack.includes(term));
    el.classList.toggle('filter-miss', active && !hit);
    if (el._archived) continue;
    total++;
    if (hit) matches++;
  }
  filterCount.textContent = active ? `${matches} of ${total}` : '';
}

searchInput.addEventListener('input', applyFilters);
searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    searchInput.value = '';
    applyFilters();
  }
});

const DAY_MS = 24 * 60 * 60 * 1000;
const archivedGroups = new Map();

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

// Groups like the Claude app's sidebar: one per day for the last week, then "Older".
function archivedGroupOf(timestamp, today) {
  const day = startOfDay(new Date(timestamp || 0));
  const daysAgo = Math.round((today - day) / DAY_MS);
  if (daysAgo <= 0) return { key: 'today', label: 'Today' };
  if (daysAgo === 1) return { key: 'yesterday', label: 'Yesterday' };
  if (daysAgo < 7) {
    return {
      key: `day-${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`,
      label: day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    };
  }
  return { key: 'older', label: 'Older' };
}

// Archived cards arrive sorted by when they were archived, newest first, so groups come out in
// order too.
function renderArchivedGroups(archived) {
  const today = startOfDay(new Date());
  const order = [];
  const idsByGroup = new Map();
  for (const card of archived) {
    const group = archivedGroupOf(card.archivedAt, today);
    if (!idsByGroup.has(group.key)) {
      idsByGroup.set(group.key, []);
      order.push(group);
    }
    idsByGroup.get(group.key).push(card.id);
  }

  let previous = null;
  for (const group of order) {
    let entry = archivedGroups.get(group.key);
    if (!entry) {
      const section = document.createElement('section');
      section.className = 'archived-group';
      const heading = document.createElement('h3');
      const grid = document.createElement('div');
      grid.className = 'archived-grid';
      section.append(heading, grid);
      entry = { section, heading, grid };
      archivedGroups.set(group.key, entry);
    }
    entry.heading.textContent = group.label;
    const expected = previous ? previous.nextSibling : archivedEl.firstChild;
    if (entry.section !== expected) archivedEl.insertBefore(entry.section, expected);
    placeInOrder(entry.grid, idsByGroup.get(group.key));
    previous = entry.section;
  }
  for (const [key, entry] of archivedGroups) {
    if (!idsByGroup.has(key)) {
      entry.section.remove();
      archivedGroups.delete(key);
    }
  }
}

function render(data) {
  const seen = new Set();

  const sync = (card, isArchived) => {
    seen.add(card.id);
    let el = cardEls.get(card.id);
    if (!el || Boolean(el._archived) !== isArchived) {
      if (el) el.remove();
      el = createCard(isArchived);
      el._archived = isArchived;
      cardEls.set(card.id, el);
    }
    updateCard(el, card, isArchived);
  };
  data.cards.forEach((card) => sync(card, false));
  data.archived.forEach((card) => sync(card, true));

  for (const [id, el] of cardEls) {
    if (!seen.has(id)) {
      el.remove();
      cardEls.delete(id);
    }
  }

  if (!dragging) {
    const groups = data.groups || {};
    for (const [id, group] of Object.entries(groups)) {
      let el = groupEls.get(id);
      if (!el) {
        el = createGroup();
        el.dataset.id = id;
        groupEls.set(id, el);
      }
      if (!el._editing) setGroupName(el, group.name);
      placeInOrder(el.querySelector('.group-cards'), group.cards);
    }
    for (const [key] of COLUMNS) placeInOrder(containers.get(key).cards, data.columns[key] || []);
    for (const [id, el] of groupEls) {
      if (!groups[id]) {
        el.remove();
        groupEls.delete(id);
      }
    }
  }
  renderArchivedGroups(data.archived);
  updateCounts();
  applyFilters();
  document.getElementById('archived-count').textContent = String(data.archived.length);
}

async function saveColumns() {
  const columns = {};
  const groups = {};
  for (const [key] of COLUMNS) {
    columns[key] = [...containers.get(key).cards.children].map((el) => {
      if (el.classList.contains('group')) {
        const cards = [...el.querySelector('.group-cards').children].map((card) => card.dataset.id);
        groups[el.dataset.id] = { name: el._name, cards };
      }
      return el.dataset.id;
    });
  }
  await writeThenRefresh(() =>
    fetch('/api/board', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ columns, groups }),
    }),
  );
}

// A refresh that left before a change was saved would paint the board as it was and undo the
// change on screen for a moment. So while a change is being saved, the refresh in flight is
// cancelled and no new one starts; once the server confirms, the board is refreshed at once.
// writeGeneration moves on when a save starts and when it ends, and a refresh that saw it move
// while it waited is thrown away.
let pendingWrites = 0;
let writeGeneration = 0;
let pollController = null;

async function writeThenRefresh(request) {
  pendingWrites++;
  writeGeneration++;
  if (pollController) pollController.abort();
  pollController = null;
  try {
    await request();
  } catch {
  } finally {
    pendingWrites--;
    writeGeneration++;
    if (pendingWrites === 0) poll();
  }
}

function externalLink(url, text) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = text;
  return link;
}

// "owner/repo #123" for a GitHub pull request URL; any other URL is shown without its scheme.
function pullRequestLabel(url) {
  const match = /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  return match ? `${match[1]} #${match[2]}` : url.replace(/^https?:\/\//, '');
}

// Only cards Claude handed the turn back on can be highlighted, so only they get the button.
function canHighlight(el) {
  return !el._archived && ['ready', 'waiting'].includes(el._data.status);
}

// What the seen/unseen buttons offer for a card: 'seen', 'unseen' or null (no button).
function seenAction(el) {
  if (!el._data || !canHighlight(el)) return null;
  return el._data.attention ? 'seen' : 'unseen';
}

const SEEN_ACTIONS = {
  seen: { icon: '✓', label: 'Mark as seen' },
  unseen: { icon: '✲', label: 'Mark as unseen' },
};

// Sets or clears a card's highlight straight away and tells the server. A cleared highlight
// stays off until Claude hands the turn back again. Only the card's seen/unseen button calls
// this.
function setSeen(el, seen) {
  if (el._data.attention === !seen) return;
  el._data.attention = !seen;
  el.classList.toggle('attention', !seen);
  updateSeenButtons(el);
  writeThenRefresh(() =>
    fetch(seen ? '/api/seen' : '/api/unseen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: el.dataset.id }),
    }),
  );
}

function seenToggleButton(el) {
  const button = document.createElement('button');
  button.className = 'card-action card-seen-toggle';
  button.type = 'button';
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const action = seenAction(el);
    if (action) setSeen(el, action === 'seen');
  });
  return button;
}

function updateSeenButtons(el) {
  const action = seenAction(el);
  const button = el.querySelector('.card-seen-toggle');
  button.hidden = !action;
  el.classList.toggle('has-seen-toggle', Boolean(action));
  if (action) {
    button.textContent = SEEN_ACTIONS[action].icon;
    button.title = SEEN_ACTIONS[action].label;
  }
}

const notesInput = document.getElementById('notes-input');
const notesStatus = document.getElementById('notes-status');
const notes = { cardId: null, saved: '', timer: null };

async function openNotes(el) {
  hideTip();
  let text = '';
  try {
    const response = await fetch(`/api/notes/${encodeURIComponent(el.dataset.id)}`, { cache: 'no-store' });
    if (!response.ok) return;
    text = (await response.json()).notes;
  } catch {
    return;
  }
  notes.cardId = el.dataset.id;
  notes.saved = text;
  notesInput.value = text;
  notesStatus.textContent = '';
  notesModal.hidden = false;
  notesInput.focus();
}

function closeNotes() {
  if (notesModal.hidden) return;
  saveNotes();
  notesModal.hidden = true;
  notes.cardId = null;
}

function saveNotes({ keepalive = false } = {}) {
  clearTimeout(notes.timer);
  const { cardId } = notes;
  const text = notesInput.value;
  if (!cardId || text === notes.saved) return;
  notes.saved = text;
  notesStatus.textContent = 'Saving…';
  writeThenRefresh(async () => {
    try {
      const response = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: cardId, notes: text }),
        keepalive,
      });
      if (!response.ok) throw new Error(String(response.status));
      if (notes.cardId === cardId) notesStatus.textContent = 'Saved';
    } catch {
      if (notes.cardId === cardId) {
        notes.saved = null;
        notesStatus.textContent = 'Not saved, retrying on the next change';
      }
    }
  });
}

notesInput.addEventListener('input', () => {
  notesStatus.textContent = '';
  clearTimeout(notes.timer);
  notes.timer = setTimeout(saveNotes, 700);
});
notesInput.addEventListener('blur', () => saveNotes());
notesInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    closeNotes();
  }
});
window.addEventListener('pagehide', () => saveNotes({ keepalive: true }));

const STALE_AFTER_MS = 60 * 1000;
let lastUpdatedAt = 0;

// The board on screen: which server process built it, its version there and when it was built.
// Within one process the version orders boards; across a restart the build time does.
let shown = { bootId: null, version: 0, builtAt: 0 };
// A pushed board that arrived while a change was being saved or a refresh was out, looked at once
// those are done: it may predate the change and would undo it on screen for a moment.
let heldBoard = null;

function isOlder(board, than) {
  if (!than.bootId) return false;
  return board.bootId === than.bootId ? board.version < than.version : board.builtAt < than.builtAt;
}

function isNewer(board, than) {
  if (!than.bootId) return true;
  return board.bootId === than.bootId ? board.version > than.version : board.builtAt > than.builtAt;
}

function showBoard(board) {
  render(board);
  shown = { bootId: board.bootId, version: board.version, builtAt: board.builtAt };
  lastUpdatedAt = Date.now();
  if (!historyPanel.hidden) refreshHistory();
  showSyncState();
}

function offerBoard(board) {
  if (!isNewer(board, shown)) return;
  if (pendingWrites > 0 || pollController) {
    if (!heldBoard || isNewer(board, heldBoard)) heldBoard = board;
    return;
  }
  showBoard(board);
}

function releaseHeldBoard() {
  const board = heldBoard;
  heldBoard = null;
  if (board) offerBoard(board);
}

// One refresh at a time: on a slow server the timer would otherwise stack them up, and an older
// one could land after a newer one. A refresh the server never answers is given up on, so it
// cannot hold back the next ones. A refresh shows the board even when it is the version on
// screen: after a save the server refused, that puts back what the page had changed ahead of it.
const POLL_TIMEOUT_MS = 15 * 1000;

async function poll() {
  if (pendingWrites > 0 || pollController) return;
  const controller = new AbortController();
  const generation = writeGeneration;
  pollController = controller;
  const timeout = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
  try {
    const response = await fetch('/api/board', { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    if (controller.signal.aborted || generation !== writeGeneration) return;
    if (!isOlder(data, shown)) showBoard(data);
  } catch {
  } finally {
    clearTimeout(timeout);
    if (pollController === controller) pollController = null;
    showSyncState();
    releaseHeldBoard();
  }
}

// The server pushes the board when it changes, and a ping every 15 seconds. While that stream is
// up the page does not poll; when it drops, or goes silent because the server stopped answering,
// the page polls as it always did and keeps trying to reconnect, so a server that crashes and is
// started again is picked up either way.
const STREAM_SILENT_MS = 40 * 1000;
const STREAM_RETRY_MIN_MS = 1000;
const STREAM_RETRY_MAX_MS = 10 * 1000;
let stream = null;
let streamAliveAt = 0;
let streamWatchdog = null;
let streamRetry = null;
let streamRetryMs = STREAM_RETRY_MIN_MS;

function closeStream() {
  clearTimeout(streamWatchdog);
  clearTimeout(streamRetry);
  if (stream) stream.close();
  stream = null;
  streamAliveAt = 0;
}

function armStreamWatchdog() {
  clearTimeout(streamWatchdog);
  streamWatchdog = setTimeout(connectStream, STREAM_SILENT_MS);
}

function connectStream() {
  closeStream();
  const source = new EventSource('/api/events');
  stream = source;
  armStreamWatchdog();
  const heard = () => {
    if (stream !== source) return false;
    streamAliveAt = Date.now();
    streamRetryMs = STREAM_RETRY_MIN_MS;
    armStreamWatchdog();
    lastUpdatedAt = streamAliveAt;
    return true;
  };
  source.addEventListener('board', (event) => {
    if (!heard()) return;
    let board;
    try {
      board = JSON.parse(event.data);
    } catch {
      return;
    }
    offerBoard(board);
    showSyncState();
  });
  source.addEventListener('ping', () => {
    if (heard()) showSyncState();
  });
  // The browser would retry on its own, but not after every kind of failure; this always does.
  source.addEventListener('error', () => {
    if (stream !== source) return;
    closeStream();
    streamRetry = setTimeout(connectStream, streamRetryMs);
    streamRetryMs = Math.min(streamRetryMs * 2, STREAM_RETRY_MAX_MS);
  });
}

function streamHealthy() {
  return stream !== null && streamAliveAt > 0 && Date.now() - streamAliveAt < STREAM_SILENT_MS;
}

// A laptop that slept may come back with a stream that looks open and carries nothing.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || streamHealthy()) return;
  connectStream();
  poll();
});

// Runs on its own timer as well as after each poll, so the label turns stale even when every
// request to the server is failing.
function showSyncState() {
  const stale = Date.now() - lastUpdatedAt >= STALE_AFTER_MS;
  if (!lastUpdatedAt) syncEl.textContent = 'Cannot reach the dashboard server';
  else if (stale) syncEl.textContent = `Updated ${new Date(lastUpdatedAt).toLocaleTimeString('en-GB')}`;
  else syncEl.textContent = 'Updated now';
  syncEl.classList.toggle('stale', stale);
}

// A text selection dragged from the notes out onto the backdrop ends in a click on the backdrop,
// so only a press that also started on the backdrop closes the notes.
let backdropPressed = false;
notesModal.addEventListener('pointerdown', (event) => {
  backdropPressed = event.target === notesModal;
});
notesModal.addEventListener('click', (event) => {
  if (backdropPressed && event.target === notesModal) closeNotes();
  backdropPressed = false;
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!notesModal.hidden) closeNotes();
  else closeHistory();
});

const historyPanel = document.getElementById('history-panel');
const historyList = document.getElementById('history-list');
let historySignature = '';

// One group per day, newest first: Today, Yesterday, then the date (Oct 7, Oct 6…).
function historyDayLabel(timestamp, today) {
  const day = startOfDay(new Date(timestamp));
  const daysAgo = Math.round((today - day) / DAY_MS);
  if (daysAgo <= 0) return 'Today';
  if (daysAgo === 1) return 'Yesterday';
  return day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

async function refreshHistory() {
  let entries;
  try {
    const response = await fetch('/api/history', { cache: 'no-store' });
    if (!response.ok) return;
    entries = await response.json();
  } catch {
    return;
  }
  const today = startOfDay(new Date());
  const signature = JSON.stringify([today.getTime(), entries]);
  if (signature === historySignature) return;
  historySignature = signature;

  const groups = [];
  for (const entry of entries) {
    const label = historyDayLabel(entry.at, today);
    if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, entries: [] });
    groups[groups.length - 1].entries.push(entry);
  }
  historyList.replaceChildren(
    ...groups.map((group) => {
      const section = document.createElement('section');
      section.className = 'history-group';
      const heading = document.createElement('h3');
      heading.textContent = group.label;
      section.append(
        heading,
        ...group.entries.map((entry) => {
          const row = document.createElement('div');
          row.className = 'history-entry';
          const time = document.createElement('span');
          time.className = 'history-time';
          time.textContent = new Date(entry.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
          const title = document.createElement('span');
          title.className = 'history-title';
          title.textContent = entry.title;
          row.append(time, title);
          if (entry.tickets.length) {
            const tickets = document.createElement('span');
            tickets.className = 'history-tickets';
            tickets.append(
              ...entry.tickets.flatMap((key, i) => {
                const ticket = ticketButton();
                ticket.dataset.ticket = key;
                ticket.textContent = key;
                return i === 0 ? [ticket] : [', ', ticket];
              }),
            );
            row.append(tickets);
          }
          return row;
        }),
      );
      return section;
    }),
  );
  if (!entries.length) historyList.textContent = 'No prompts recorded yet.';
}

function openHistory() {
  historyPanel.hidden = false;
  refreshHistory();
}

function closeHistory() {
  historyPanel.hidden = true;
}

document.getElementById('history-button').addEventListener('click', () => {
  if (historyPanel.hidden) openHistory();
  else closeHistory();
});
document.getElementById('history-close').addEventListener('click', closeHistory);

// A click outside the open panel only closes it: it is caught before it reaches a card or a link,
// so it never also opens a conversation.
document.addEventListener(
  'click',
  (event) => {
    if (historyPanel.hidden) return;
    if (historyPanel.contains(event.target)) return;
    if (event.target.closest('#history-button')) return;
    event.preventDefault();
    event.stopPropagation();
    closeHistory();
  },
  true,
);

buildColumns();
poll();
connectStream();
setInterval(() => {
  if (!streamHealthy()) poll();
}, POLL_MS);
setInterval(showSyncState, 1000);
