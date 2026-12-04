'use strict';
// A rewind in the desktop app continues the same app conversation under a new Claude Code
// session id, which would leave two cards for one conversation. The app's session file names the
// Claude Code session it runs on now: that one keeps the card, and what the user and the agent
// put on the older ones is folded into it before they are removed.
//
// The new session's first prompt reaches the hooks before the app records the switch, so for a
// moment the app still names the older session. Nothing is merged until the session it names is
// the newest card of the conversation.
const fs = require('fs');
const { BOARD_FILE, ARCHIVED_AT_FILE, HISTORY_FILE } = require('../lib/paths');
const { atomicWrite, readJson, readText } = require('../lib/fsutil');
const { listStateIds, readState, removeSession, notesFile } = require('../lib/state');
const { readCard, writeCard, MAX_TICKETS } = require('../lib/card');
const { storedCliSessionId } = require('../lib/desktop-sessions');

// [{ current, older: [ids, oldest first] }] for every app conversation with more than one card
// whose newest card is the session the app runs on now.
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
    sessions.sort((a, b) => a.createdAt - b.createdAt);
    const current = sessions[sessions.length - 1].id;
    if (storedCliSessionId(hostSessionId) !== current) continue;
    forks.push({ current, older: sessions.slice(0, -1).map((session) => session.id) });
  }
  return forks;
}

// The oldest card's title and description, and every pull request and ticket, oldest first. The
// agent of the new session writes its card believing there is none, from its latest turn only.
function mergeCards(current, older) {
  const cards = [...older, current].map(readCard).filter(Boolean);
  if (!cards.length) return;
  writeCard(current, {
    ...cards[0],
    prs: [...new Set(cards.flatMap((card) => card.prs))],
    tickets: [...new Set(cards.flatMap((card) => card.tickets))].slice(0, MAX_TICKETS),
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

// The current card takes the place of the oldest one placed in a column or a group, the user's title of the
// newest older card that has one, and the latest dismissal of the highlight.
function mergeBoard(current, older) {
  const board = readJson(BOARD_FILE);
  if (!board || typeof board !== 'object') return;
  const columns = board.columns && typeof board.columns === 'object' ? board.columns : {};
  const groups = board.groups && typeof board.groups === 'object' ? board.groups : {};
  // Every list that places a card: the columns and the groups' cards.
  const lists = [...Object.values(columns), ...Object.values(groups).map((group) => group && group.cards)].filter(
    Array.isArray,
  );
  const placed = older.find((id) => lists.some((ids) => ids.includes(id)));
  if (placed) {
    for (const ids of lists) {
      const next = ids.filter((id) => id !== current).map((id) => (id === placed ? current : id));
      ids.splice(0, ids.length, ...next);
    }
  }
  const titles = board.titles && typeof board.titles === 'object' ? board.titles : {};
  const title = [...older].reverse().map((id) => titles[id]).find(Boolean);
  if (title) titles[current] = title;
  const seen = board.seen && typeof board.seen === 'object' ? board.seen : {};
  const lastSeen = Math.max(0, ...[...older, current].map((id) => seen[id] || 0));
  if (lastSeen) seen[current] = lastSeen;
  atomicWrite(BOARD_FILE, JSON.stringify({ ...board, columns, groups, titles, seen }, null, 2));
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
