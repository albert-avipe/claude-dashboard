'use strict';
const { BOARD_FILE, CONFIG_FILE } = require('../lib/paths');
const { atomicWrite, readJson, readText, fileSize, removeFile } = require('../lib/fsutil');
const { listStateIds, readState, removeSession, validId, notesFile } = require('../lib/state');
const { readCard } = require('../lib/card');
const { archivedSet, isDeleted } = require('../lib/desktop-sessions');
const { readPullRequestStatus } = require('./pr-poller');
const { readHistory } = require('../lib/history');
const { readArchivedAt } = require('./archive-watcher');
const { mergeForkedSessions } = require('./forks');

const COLUMN_KEYS = ['todo', 'working', 'onhold', 'pendingapproval'];
const MAX_TITLE = 200;
const MAX_NOTES = 200 * 1024;
const DEFAULT_TITLE = 'New conversation';
const DEFAULT_GROUP_NAME = 'Group';
const MAX_GROUP_NAME = 80;
const GROUP_ID = /^group-[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_DESCRIPTION =
  'The agent is still processing the first prompt. The card will update when it finishes.';

// board.json holds everything the user decides or does: column placement, groups, edited titles
// and when they last dismissed each card's highlight ("seen"). A column lists card ids and group
// ids; a group, under "groups", has a name and the ids of its cards, in order. Groups are the
// user's alone: no hook or agent reads them.
function readBoardFile() {
  const stored = readJson(BOARD_FILE) || {};
  const columns = {};
  for (const key of COLUMN_KEYS) {
    const ids = stored.columns && stored.columns[key];
    columns[key] = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  }
  const titles = {};
  if (stored.titles && typeof stored.titles === 'object') {
    for (const [id, title] of Object.entries(stored.titles)) {
      if (validId(id) && typeof title === 'string' && title.trim()) titles[id] = title;
    }
  }
  const seen = {};
  if (stored.seen && typeof stored.seen === 'object') {
    for (const [id, at] of Object.entries(stored.seen)) {
      if (validId(id) && typeof at === 'number') seen[id] = at;
    }
  }
  const groups = {};
  if (stored.groups && typeof stored.groups === 'object') {
    for (const [id, group] of Object.entries(stored.groups)) {
      if (!GROUP_ID.test(id) || !group || !Array.isArray(group.cards)) continue;
      groups[id] = {
        name: cleanGroupName(group.name) || DEFAULT_GROUP_NAME,
        cards: group.cards.filter((cardId) => typeof cardId === 'string'),
      };
    }
  }
  return { columns, groups, titles, seen };
}

function cleanGroupName(name) {
  return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_GROUP_NAME) : '';
}

// The groups and columns of a board, each card in one place only: a group's cards first, then the
// columns. A group left with none of the kept cards goes, and so does a second mention of anything.
// A group no column holds goes to the end of To do.
function placeBoard(columnsIn, groupsIn, keep) {
  const placedCards = new Set();
  const groups = {};
  for (const [id, group] of Object.entries(groupsIn)) {
    const cards = group.cards.filter((cardId) => keep(cardId) && !placedCards.has(cardId) && placedCards.add(cardId));
    if (cards.length) groups[id] = { name: group.name, cards };
  }
  const placedGroups = new Set();
  const columns = {};
  for (const key of COLUMN_KEYS) {
    columns[key] = (columnsIn[key] || []).filter((id) =>
      groups[id]
        ? !placedGroups.has(id) && placedGroups.add(id)
        : keep(id) && !placedCards.has(id) && placedCards.add(id),
    );
  }
  for (const id of Object.keys(groups)) {
    if (!placedGroups.has(id)) columns.todo.push(id);
  }
  return { columns, groups, placedCards };
}

// A card needs attention when Claude handed the turn back (Ready or Waiting) after the user
// last dismissed its highlight.
const ATTENTION_STATUSES = new Set(['ready', 'waiting']);

// attentionAt is set only when Claude hands the turn back (it finishes a turn or waits for
// the user), never when a session merely ends.
function needsAttention(state, seenAt) {
  return ATTENTION_STATUSES.has(state.status) && (state.attentionAt || 0) > (seenAt || 0);
}

function writeBoardFile(board) {
  atomicWrite(BOARD_FILE, JSON.stringify(board, null, 2));
}

function isArchived(state, archivedIds) {
  return Boolean(state && state.hostSessionId && archivedIds.has(state.hostSessionId));
}

// The desktop app registers the claude:// protocol; this URL opens the session in it.
function appLink(hostSessionId) {
  return /^local_[0-9a-f-]+$/i.test(hostSessionId || '')
    ? `claude://claude.ai/epitaxy/${hostSessionId}`
    : '';
}

function hasNotes(id) {
  return fileSize(notesFile(id)) > 0;
}

// The icon of each PR on the card, by priority: 'merged', 'closed', 'running', 'failing',
// 'conflict' (merge conflicts), 'ready' (ready to merge), 'draft' (a draft with nothing above to
// show), 'ok'; 'unknown' when it cannot be read. PRs not checked yet are left out.
function pullRequestStatus(prs, stored) {
  const result = {};
  for (const url of prs) {
    const status = stored && stored[url];
    if (!status) continue;
    let kind = 'ok';
    if (status.state === 'UNKNOWN') kind = 'unknown';
    else if (status.state === 'MERGED') kind = 'merged';
    else if (status.state === 'CLOSED') kind = 'closed';
    else if (status.ci === 'running') kind = 'running';
    else if (status.ci === 'failing') kind = 'failing';
    else if (status.conflicts) kind = 'conflict';
    else if (status.ready) kind = 'ready';
    else if (status.draft) kind = 'draft';
    result[url] = { kind };
  }
  return result;
}

// Where a ticket key links to, from data/config.json's "ticketUrl" pattern, for example
// "https://your-site.atlassian.net/browse/{ticket}". No pattern, no link.
function ticketUrl(ticket) {
  const pattern = (readJson(CONFIG_FILE) || {}).ticketUrl;
  if (!ticket || typeof pattern !== 'string' || !pattern.startsWith('https://')) return '';
  return pattern.replace('{ticket}', encodeURIComponent(ticket));
}

function toCard(id, state, card, userTitle, prStatuses) {
  return {
    id,
    hasNotes: hasNotes(id),
    appLink: appLink(state.hostSessionId),
    pending: !card,
    title: userTitle || (card ? card.title : DEFAULT_TITLE),
    description: card ? card.description : DEFAULT_DESCRIPTION,
    prs: card ? card.prs : [],
    tickets: card ? card.tickets.map((key) => ({ key, url: ticketUrl(key) })) : [],
    prStatus: card ? pullRequestStatus(card.prs, prStatuses) : {},
    repo: state.repo || '',
    repoUrl: /^https:\/\//.test(state.repoUrl || '') ? state.repoUrl : '',
    branch: state.branch || '',
    worktree: state.worktree || '',
    status: state.status || 'ready',
    updatedAt: Math.max((card && card.updatedAt) || 0, state.updatedAt || 0, state.createdAt || 0),
  };
}

function buildBoard() {
  try {
    mergeForkedSessions();
  } catch {}
  const archivedIds = archivedSet();
  const stored = readBoardFile();
  const prStatuses = readPullRequestStatus();
  const archivedAt = readArchivedAt();
  const live = [];
  const archived = [];
  const known = new Set();

  for (const id of listStateIds()) {
    const state = readState(id);
    if (!state) continue;
    if (isDeleted(id, state.hostSessionId)) {
      removeSession(id);
      continue;
    }
    known.add(id);
    const card = { ...toCard(id, state, readCard(id), stored.titles[id], prStatuses), attention: needsAttention(state, stored.seen[id]) };
    // Archived cards group and sort by when they were archived; for archivals the server did not
    // see happen, by their last activity.
    if (isArchived(state, archivedIds)) {
      archived.push({ ...card, status: null, attention: false, archivedAt: archivedAt[id] || card.updatedAt });
    } else {
      live.push(card);
    }
  }
  archived.sort((a, b) => b.archivedAt - a.archivedAt);

  // Archived ids keep their stored column and group so an unarchived session returns to where it was.
  const { columns: placedColumns, groups: placedGroups, placedCards } = placeBoard(
    stored.columns,
    stored.groups,
    (id) => known.has(id),
  );
  const normalized = { columns: placedColumns, groups: placedGroups, titles: {}, seen: {} };
  for (const card of live) {
    if (!placedCards.has(card.id)) {
      normalized.columns.todo.push(card.id);
      placedCards.add(card.id);
    }
  }
  for (const [id, title] of Object.entries(stored.titles)) {
    if (known.has(id)) normalized.titles[id] = title;
  }
  for (const [id, at] of Object.entries(stored.seen)) {
    if (known.has(id)) normalized.seen[id] = at;
  }
  if (JSON.stringify(normalized) !== JSON.stringify(stored)) writeBoardFile(normalized);

  // The page sees only the cards in the columns: a group shows while it holds one of them.
  const liveIds = new Set(live.map((card) => card.id));
  const groups = {};
  for (const [id, group] of Object.entries(normalized.groups)) {
    const cards = group.cards.filter((cardId) => liveIds.has(cardId));
    if (cards.length) groups[id] = { name: group.name, cards };
  }
  const columns = {};
  for (const key of COLUMN_KEYS) {
    columns[key] = normalized.columns[key].filter((id) => (groups[id] ? true : liveIds.has(id)));
  }
  return { cards: live, archived, columns, groups };
}

// The page posts the columns and groups as it shows them, archived cards left out. Those keep the
// group, or else the column, they had.
function saveColumns(posted, postedGroups) {
  if (!posted || typeof posted !== 'object') throw new Error('columns must be an object');
  const known = new Set(listStateIds());
  const archivedIds = archivedSet();
  const stored = readBoardFile();
  const groupsIn = {};
  for (const [id, group] of Object.entries(postedGroups && typeof postedGroups === 'object' ? postedGroups : {})) {
    if (!GROUP_ID.test(id) || !group || !Array.isArray(group.cards)) continue;
    const name = cleanGroupName(group.name) || (stored.groups[id] && stored.groups[id].name) || DEFAULT_GROUP_NAME;
    groupsIn[id] = { name, cards: group.cards.filter((cardId) => validId(cardId)) };
  }
  const columnsIn = {};
  for (const key of COLUMN_KEYS) {
    if (!Array.isArray(posted[key])) throw new Error(`column ${key} must be an array`);
    columnsIn[key] = posted[key].filter((id) => typeof id === 'string');
  }
  const { columns, groups, placedCards } = placeBoard(columnsIn, groupsIn, (id) => known.has(id));

  const isArchivedId = (id) => known.has(id) && !placedCards.has(id) && isArchived(readState(id), archivedIds);
  for (const [id, group] of Object.entries(stored.groups)) {
    for (const cardId of group.cards.filter(isArchivedId)) {
      placedCards.add(cardId);
      if (groups[id]) groups[id].cards.push(cardId);
      else {
        const key = COLUMN_KEYS.find((k) => stored.columns[k].includes(id)) || 'todo';
        columns[key].push(cardId);
      }
    }
  }
  for (const key of COLUMN_KEYS) {
    for (const id of stored.columns[key].filter(isArchivedId)) {
      columns[key].push(id);
      placedCards.add(id);
    }
  }
  writeBoardFile({ columns, groups, titles: stored.titles, seen: stored.seen });
}

// An empty name gives the group its default name back.
function saveGroupName(id, name) {
  const stored = readBoardFile();
  if (!GROUP_ID.test(id) || !stored.groups[id]) throw new Error('unknown group');
  if (typeof name !== 'string') throw new Error('name must be a string');
  stored.groups[id].name = cleanGroupName(name) || DEFAULT_GROUP_NAME;
  writeBoardFile(stored);
}

// An empty title removes the user's title and shows the one the agent wrote.
function saveTitle(id, title) {
  if (!validId(id) || !readState(id)) throw new Error('unknown card');
  if (typeof title !== 'string') throw new Error('title must be a string');
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
  const stored = readBoardFile();
  if (clean) stored.titles[id] = clean;
  else delete stored.titles[id];
  writeBoardFile(stored);
}

// Notes are the user's own; no hook or agent reads them. Empty notes remove the file.
function saveNotes(id, notes) {
  if (!validId(id) || !readState(id)) throw new Error('unknown card');
  if (typeof notes !== 'string') throw new Error('notes must be a string');
  if (notes.length > MAX_NOTES) throw new Error('notes too long');
  if (notes.trim()) {
    atomicWrite(notesFile(id), notes);
  } else {
    removeFile(notesFile(id));
  }
}

const HISTORY_DAYS = 31;

// History entries for the last month, newest first, with each conversation's current title and
// ticket. The title saved with the entry is the fallback for sessions deleted since.
function getHistory() {
  const stored = readBoardFile();
  const since = Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const cards = new Map();
  return readHistory(since)
    .reverse()
    .map((entry) => {
      if (!cards.has(entry.id)) cards.set(entry.id, readCard(entry.id));
      const card = cards.get(entry.id);
      return {
        at: entry.at,
        id: entry.id,
        title: stored.titles[entry.id] || (card && card.title) || entry.title || DEFAULT_TITLE,
        tickets: (card && card.tickets) || [],
      };
    });
}

function getNotes(id) {
  if (!validId(id) || !readState(id)) return null;
  return { notes: readText(notesFile(id)) || '' };
}

// Records that the user dismissed a card's highlight, which stays off until Claude hands the
// turn back again.
function markSeen(id) {
  if (!validId(id) || !readState(id)) throw new Error('unknown card');
  const stored = readBoardFile();
  stored.seen[id] = Date.now();
  writeBoardFile(stored);
}

// Forgets the dismissal, so a card in Ready or Waiting is highlighted again.
function markUnseen(id) {
  if (!validId(id) || !readState(id)) throw new Error('unknown card');
  const stored = readBoardFile();
  delete stored.seen[id];
  writeBoardFile(stored);
}

module.exports = { buildBoard, saveColumns, saveGroupName, saveTitle, saveNotes, markSeen, markUnseen, getNotes, getHistory, COLUMN_KEYS };
