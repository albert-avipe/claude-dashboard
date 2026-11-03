'use strict';
const { BOARD_FILE, CONFIG_FILE } = require('../lib/paths');
const fs = require('fs');
const { atomicWrite, readJson, readText } = require('../lib/fsutil');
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
const DEFAULT_DESCRIPTION =
  'The agent is still processing the first prompt. The card will update when it finishes.';

// board.json holds everything the user decides or does: column placement, edited titles and
// when they last dismissed each card's highlight ("seen").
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
  return { columns, titles, seen };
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
  try {
    return fs.statSync(notesFile(id)).size > 0;
  } catch {
    return false;
  }
}

// The icon of each PR on the card, by priority: 'merged', 'closed', 'running', 'failing',
// 'conflict' (merge conflicts), 'ready' (ready to merge), 'ok'; 'unknown' when it cannot be read. PRs not checked yet are left out.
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
    ticket: card ? card.ticket : '',
    ticketUrl: card ? ticketUrl(card.ticket) : '',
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

  // Archived ids keep their stored column so an unarchived session returns to where it was.
  const normalized = { columns: {}, titles: {}, seen: {} };
  const placed = new Set();
  for (const key of COLUMN_KEYS) {
    normalized.columns[key] = stored.columns[key].filter(
      (id) => known.has(id) && !placed.has(id) && placed.add(id),
    );
  }
  for (const card of live) {
    if (!placed.has(card.id)) {
      normalized.columns.todo.push(card.id);
      placed.add(card.id);
    }
  }
  for (const [id, title] of Object.entries(stored.titles)) {
    if (known.has(id)) normalized.titles[id] = title;
  }
  for (const [id, at] of Object.entries(stored.seen)) {
    if (known.has(id)) normalized.seen[id] = at;
  }
  if (JSON.stringify(normalized) !== JSON.stringify(stored)) writeBoardFile(normalized);

  const archivedCardIds = new Set(archived.map((card) => card.id));
  const columns = {};
  for (const key of COLUMN_KEYS) {
    columns[key] = normalized.columns[key].filter((id) => !archivedCardIds.has(id));
  }
  return { cards: live, archived, columns };
}

function saveColumns(posted) {
  if (!posted || typeof posted !== 'object') throw new Error('columns must be an object');
  const known = new Set(listStateIds());
  const archivedIds = archivedSet();
  const stored = readBoardFile();
  const columns = {};
  const placed = new Set();
  for (const key of COLUMN_KEYS) {
    const ids = posted[key];
    if (!Array.isArray(ids)) throw new Error(`column ${key} must be an array`);
    columns[key] = ids.filter((id) => validId(id) && known.has(id) && !placed.has(id) && placed.add(id));
  }
  for (const key of COLUMN_KEYS) {
    for (const id of stored.columns[key]) {
      if (known.has(id) && !placed.has(id) && isArchived(readState(id), archivedIds)) {
        columns[key].push(id);
        placed.add(id);
      }
    }
  }
  writeBoardFile({ columns, titles: stored.titles, seen: stored.seen });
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
    try {
      fs.unlinkSync(notesFile(id));
    } catch {}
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
        ticket: (card && card.ticket) || '',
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

module.exports = { buildBoard, saveColumns, saveTitle, saveNotes, markSeen, markUnseen, getNotes, getHistory, COLUMN_KEYS };
