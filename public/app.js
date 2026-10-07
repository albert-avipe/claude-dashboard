'use strict';
const COLUMNS = [
  ['todo', 'To do'],
  ['onhold', 'On hold'],
  ['working', 'Working on'],
  ['testing', 'Testing'],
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
const modalEl = document.getElementById('modal');
const syncEl = document.getElementById('sync');

const cardEls = new Map();
const containers = new Map();
let dragging = null;
let saving = false;
let latest = null;
let openCardId = null;
let openStamp = 0;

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
    cards.addEventListener('drop', (event) => event.preventDefault());
  }
  const legend = document.getElementById('legend');
  for (const [label, color] of Object.values(STATUSES)) {
    const item = document.createElement('span');
    item.style.setProperty('--c', color);
    item.textContent = label;
    legend.append(item);
  }
}

function onDragOver(event) {
  if (!dragging) return;
  event.preventDefault();
  const container = event.currentTarget;
  const after = [...container.querySelectorAll('.card:not(.dragging)')].find((el) => {
    const box = el.getBoundingClientRect();
    return event.clientY < box.top + box.height / 2;
  });
  container.insertBefore(dragging, after || null);
}

function titleSpan(text) {
  const span = document.createElement('span');
  span.className = 'card-title-text';
  span.textContent = text;
  return span;
}

function openInClaudeLink() {
  const open = document.createElement('a');
  open.className = 'card-action card-open';
  open.title = 'Open this session in Claude';
  open.textContent = '↗';
  open.draggable = false;
  open.hidden = true;
  open.addEventListener('click', (event) => event.stopPropagation());
  return open;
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

function setAppLink(link, url) {
  if (url) link.href = url;
  else link.removeAttribute('href');
  link.hidden = !url;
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
  const notesMark = document.createElement('span');
  notesMark.className = 'card-notes';
  notesMark.title = 'Has notes';
  notesMark.setAttribute('aria-label', 'Has notes');
  notesMark.innerHTML =
    '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
    '<path d="M3 1.5h7l3 3v10H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>' +
    '<path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
    '</svg>';
  notesMark.hidden = true;
  el.append(title, repo, branch, notesMark, openInClaudeLink());
  el.draggable = !isArchived;

  el.addEventListener('mouseenter', (event) => showTip(el, event));
  el.addEventListener('mousemove', moveTip);
  el.addEventListener('mouseleave', hideTip);
  el.addEventListener('click', () => {
    if (!el._editing && !el._data.pending) openModal(el._data);
  });
  if (!isArchived) {
    el.addEventListener('dragstart', (event) => {
      dragging = el;
      hideTip();
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', el.dataset.id);
      requestAnimationFrame(() => el.classList.add('dragging'));
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('dragging');
      dragging = null;
      updateCounts();
      saveColumns();
    });
  }
  return el;
}

function updateCard(el, card, isArchived) {
  el._data = card;
  el.dataset.id = card.id;
  const status = isArchived ? 'none' : card.status || 'none';
  el.className = `card status-${status}${card.pending ? ' pending' : ''}${el === dragging ? ' dragging' : ''}${el._editing ? ' editing' : ''}`;
  const [title, repo, branch, notesMark] = el.children;
  notesMark.hidden = !card.hasNotes;
  el.classList.toggle('has-notes', Boolean(card.hasNotes));
  if (!el._editing) {
    title.firstChild.textContent = card.title;
    setAppLink(el.querySelector('.card-open'), card.appLink);
  }
  repo.textContent = card.repo;
  repo.hidden = !card.repo;
  branch.textContent = card.branch;
  branch.hidden = !card.branch;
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
      try {
        await fetch('/api/title', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: el.dataset.id, title: value }),
        });
      } catch {}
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

function moveTip(event) {
  const margin = 14;
  const width = tipEl.offsetWidth;
  const height = tipEl.offsetHeight;
  const x = Math.min(event.clientX + margin, window.innerWidth - width - 8);
  const y = Math.min(event.clientY + margin, window.innerHeight - height - 8);
  tipEl.style.left = `${Math.max(8, x)}px`;
  tipEl.style.top = `${Math.max(8, y)}px`;
}

function hideTip() {
  tipEl.hidden = true;
}

function updateCounts() {
  for (const [key] of COLUMNS) {
    const { cards, count } = containers.get(key);
    count.textContent = String(cards.children.length);
  }
}

function placeInOrder(container, ids) {
  let previous = null;
  for (const id of ids) {
    const el = cardEls.get(id);
    if (!el) continue;
    const expected = previous ? previous.nextSibling : container.firstChild;
    if (el !== expected) container.insertBefore(el, expected);
    previous = el;
  }
}

const searchInput = document.getElementById('search');
const statusFilter = document.getElementById('status-filter');
const filterCount = document.getElementById('search-count');

for (const [value, [label]] of Object.entries(STATUSES)) {
  statusFilter.append(new Option(label, value));
}

// Case- and accent-insensitive, so "sessio" finds "sessió".
function normalizeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

// A card matches when every word of the query appears in its title, description, repository
// or branch (never the Markdown body) and, if a status is selected, it has that status.
// Archived cards have no status, so a status filter never matches them.
function applyFilters() {
  const terms = normalizeText(searchInput.value).split(/\s+/).filter(Boolean);
  const status = statusFilter.value;
  const active = terms.length > 0 || Boolean(status);
  let matches = 0;
  for (const el of cardEls.values()) {
    const card = el._data;
    const haystack = normalizeText([card.title, card.description, card.repo, card.branch].join('\n'));
    const hit =
      terms.every((term) => haystack.includes(term)) &&
      (!status || (!el._archived && card.status === status));
    el.classList.toggle('filter-miss', active && !hit);
    if (hit) matches++;
  }
  filterCount.textContent = active ? `${matches} of ${cardEls.size}` : '';
}

searchInput.addEventListener('input', applyFilters);
searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    searchInput.value = '';
    applyFilters();
  }
});
statusFilter.addEventListener('change', applyFilters);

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

// Archived cards arrive sorted by last update, newest first, so groups come out in order too.
function renderArchivedGroups(archived) {
  const today = startOfDay(new Date());
  const order = [];
  const idsByGroup = new Map();
  for (const card of archived) {
    const group = archivedGroupOf(card.updatedAt, today);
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
  latest = data;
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

  if (!dragging && !saving) {
    for (const [key] of COLUMNS) placeInOrder(containers.get(key).cards, data.columns[key] || []);
  }
  renderArchivedGroups(data.archived);
  updateCounts();
  applyFilters();
  document.getElementById('archived-count').textContent = String(data.archived.length);

  if (openCardId) {
    const open = [...data.cards, ...data.archived].find((card) => card.id === openCardId);
    if (open && open.updatedAt !== openStamp) openModal(open, true);
  }
}

async function saveColumns() {
  const columns = {};
  for (const [key] of COLUMNS) {
    columns[key] = [...containers.get(key).cards.children].map((el) => el.dataset.id);
  }
  saving = true;
  try {
    await fetch('/api/board', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ columns }),
    });
  } finally {
    saving = false;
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

async function openModal(card, keepScroll = false) {
  openCardId = card.id;
  openStamp = card.updatedAt;
  let detail;
  try {
    const response = await fetch(`/api/card/${encodeURIComponent(card.id)}`, { cache: 'no-store' });
    if (!response.ok) return;
    detail = await response.json();
  } catch {
    return;
  }
  const panel = modalEl.firstElementChild;
  const scroll = keepScroll ? panel.scrollTop : 0;
  document.getElementById('modal-title').textContent = detail.title;
  const meta = [];
  if (card.repo) meta.push(card.repoUrl ? externalLink(card.repoUrl, card.repo) : card.repo);
  if (card.branch) meta.push(card.branch);
  document
    .getElementById('modal-meta')
    .replaceChildren(...meta.flatMap((part, i) => (i ? [' · ', part] : [part])));
  setAppLink(document.getElementById('modal-open'), card.appLink);
  document
    .getElementById('modal-prs')
    .replaceChildren(...detail.prs.map((url) => externalLink(url, pullRequestLabel(url))));
  document.getElementById('modal-body').innerHTML = window.renderMarkdown(detail.body);
  // A refresh while the popup is open must not overwrite what the user is typing.
  if (!keepScroll || notes.cardId !== card.id) loadNotes(card.id, detail.notes);
  modalEl.hidden = false;
  requestAnimationFrame(growNotes);
  panel.scrollTop = scroll;
}

function closeModal() {
  if (modalEl.hidden) return;
  saveNotes();
  modalEl.hidden = true;
  openCardId = null;
}

const notesInput = document.getElementById('notes-input');
const notesStatus = document.getElementById('notes-status');
const notes = { cardId: null, saved: '', timer: null };

function loadNotes(cardId, text) {
  saveNotes();
  notes.cardId = cardId;
  notes.saved = text || '';
  notesInput.value = notes.saved;
  notesStatus.textContent = '';
}

function growNotes() {
  if (!notesInput.value) {
    notesInput.style.height = '';
    return;
  }
  notesInput.style.height = 'auto';
  notesInput.style.height = `${notesInput.scrollHeight + 2}px`;
}

function saveNotes({ keepalive = false } = {}) {
  clearTimeout(notes.timer);
  const { cardId } = notes;
  const text = notesInput.value;
  if (!cardId || text === notes.saved) return;
  notes.saved = text;
  notesStatus.textContent = 'Saving…';
  fetch('/api/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: cardId, notes: text }),
    keepalive,
  })
    .then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      if (notes.cardId === cardId) notesStatus.textContent = 'Saved';
      poll();
    })
    .catch(() => {
      if (notes.cardId === cardId) {
        notes.saved = null;
        notesStatus.textContent = 'Not saved, retrying on the next change';
      }
    });
}

notesInput.addEventListener('input', () => {
  growNotes();
  notesStatus.textContent = '';
  clearTimeout(notes.timer);
  notes.timer = setTimeout(saveNotes, 700);
});
notesInput.addEventListener('blur', () => saveNotes());
window.addEventListener('pagehide', () => saveNotes({ keepalive: true }));

const STALE_AFTER_MS = 60 * 1000;
let lastUpdatedAt = 0;

async function poll() {
  try {
    const response = await fetch('/api/board', { cache: 'no-store' });
    if (!response.ok) throw new Error(String(response.status));
    render(await response.json());
    lastUpdatedAt = Date.now();
  } catch {}
  showSyncState();
}

// Runs on its own timer as well as after each poll, so the label turns stale even when every
// request to the server is failing.
function showSyncState() {
  const stale = Date.now() - lastUpdatedAt >= STALE_AFTER_MS;
  if (!lastUpdatedAt) syncEl.textContent = 'Cannot reach the dashboard server';
  else if (stale) syncEl.textContent = `Updated ${new Date(lastUpdatedAt).toLocaleTimeString('en-GB')}`;
  else syncEl.textContent = 'Updated now';
  syncEl.classList.toggle('stale', stale);
}

document.getElementById('modal-close').addEventListener('click', closeModal);
modalEl.addEventListener('click', (event) => {
  if (event.target === modalEl) closeModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeModal();
});

buildColumns();
poll();
setInterval(poll, POLL_MS);
setInterval(showSyncState, 1000);
