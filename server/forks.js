'use strict';
// A rewind in the desktop app continues the same app conversation under a new Claude Code
// session id, which would leave two cards for one conversation. The app's session file names the
// Claude Code session it runs on now: that one keeps the card, and what the user and the agent
// put on the older ones is folded into it before they are removed.
const fs = require('fs');
const { BOARD_FILE, ARCHIVED_AT_FILE, HISTORY_FILE } = require('../lib/paths');
const { atomicWrite, readJson, readText } = require('../lib/fsutil');
const { listStateIds, readState, removeSession, notesFile } = require('../lib/state');
const { readCard, writeCard } = require('../lib/card');
const { storedCliSessionId } = require('../lib/desktop-sessions');

// [{ current, older: [ids, oldest first] }] for every app conversation with more than one card
// whose current session has a card too.
function findForks() {
  const byHost = new Map();
  for (const id of listStateIds()) {
    const state = readState(id);
    if (!state || !state.hostSessionId) continue;
    if (!byHost.has(state.hostSessionId)) byHost.set(state.hostSessionId, []);
    byHost.get(state.hostSessionId).push({ id, createdAt: state.createdAt || 0 });
  }
  const forks = [];
  for (const [hostSessionId, sessions] of byHost) {
    if (sessions.length < 2) continue;
    const current = storedCliSessionId(hostSessionId);
    if (!sessions.some((session) => session.id === current)) continue;
    const older = sessions
      .filter((session) => session.id !== current)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((session) => session.id);
    forks.push({ current, older });
  }
  return forks;
}

// The newest card's title and description, every pull request, and the first ticket set.
function mergeCards(current, older) {
  const cards = [...older, current].map(readCard).filter(Boolean);
  if (!cards.length) return;
  const latest = readCard(current) || cards[cards.length - 1];
  writeCard(current, {
    ...latest,
    prs: [...new Set(cards.flatMap((card) => card.prs))],
    ticket: (cards.find((card) => card.ticket) || {}).ticket || '',
    updatedAt: Math.max(...cards.map((card) => card.updatedAt)),
  });
}

// Notes of every card, oldest first.
function mergeNotes(current, older) {
  if (!older.some((id) => (readText(notesFile(id)) || '').trim())) return;
  const parts = [...older, current]
    .map((id) => readText(notesFile(id)) || '')
    .filter((text) => text.trim());
  atomicWrite(notesFile(current), parts.join('\n\n'));
}

// The current card takes the place of the oldest one placed in a column, the user's title of the
// newest older card that has one, and the latest dismissal of the highlight.
function mergeBoard(current, older) {
  const board = readJson(BOARD_FILE);
  if (!board || typeof board !== 'object') return;
  const columns = board.columns && typeof board.columns === 'object' ? board.columns : {};
  const placed = older.find((id) => Object.values(columns).some((ids) => Array.isArray(ids) && ids.includes(id)));
  if (placed) {
    for (const [key, ids] of Object.entries(columns)) {
      if (!Array.isArray(ids)) continue;
      columns[key] = ids.filter((id) => id !== current).map((id) => (id === placed ? current : id));
    }
  }
  const titles = board.titles && typeof board.titles === 'object' ? board.titles : {};
  const title = [...older].reverse().map((id) => titles[id]).find(Boolean);
  if (title) titles[current] = title;
  const seen = board.seen && typeof board.seen === 'object' ? board.seen : {};
  const lastSeen = Math.max(0, ...[...older, current].map((id) => seen[id] || 0));
  if (lastSeen) seen[current] = lastSeen;
  atomicWrite(BOARD_FILE, JSON.stringify({ ...board, columns, titles, seen }, null, 2));
}

function mergeArchivedAt(current, older) {
  const archivedAt = readJson(ARCHIVED_AT_FILE);
  if (!archivedAt || !older.some((id) => id in archivedAt)) return;
  if (!(current in archivedAt)) archivedAt[current] = Math.max(...older.map((id) => archivedAt[id] || 0));
  for (const id of older) delete archivedAt[id];
  atomicWrite(ARCHIVED_AT_FILE, JSON.stringify(archivedAt, null, 2));
}

// History entries of the older sessions move to the current one, and an entry that then follows
// one for the same session is dropped, as the prompt hook would have done.
function mergeHistory(current, older) {
  const text = readText(HISTORY_FILE);
  if (!text) return;
  const olderIds = new Set(older);
  const lines = [];
  let previous = null;
  let changed = false;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      lines.push(line);
      continue;
    }
    const moved = olderIds.has(entry.id);
    if (moved) entry.id = current;
    if (entry.id === current && previous === current) {
      changed = true;
      continue;
    }
    changed = changed || moved;
    previous = entry.id;
    lines.push(moved ? JSON.stringify(entry) : line);
  }
  if (changed) atomicWrite(HISTORY_FILE, `${lines.join('\n')}\n`);
}

function mergeForkedSessions() {
  for (const { current, older } of findForks()) {
    mergeCards(current, older);
    mergeNotes(current, older);
    mergeBoard(current, older);
    mergeArchivedAt(current, older);
    mergeHistory(current, older);
    for (const id of older) removeSession(id);
  }
}

module.exports = { mergeForkedSessions };
