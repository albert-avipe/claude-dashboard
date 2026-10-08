'use strict';
const fs = require('fs');
const path = require('path');
const { STATE_DIR, CARDS_DIR, NOTES_DIR } = require('./paths');
const { atomicWrite, readJson } = require('./fsutil');
const { gitInfo } = require('./git-info');

const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

function validId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id);
}

function stateFile(id) {
  return path.join(STATE_DIR, `${id}.json`);
}

function cardFile(id) {
  return path.join(CARDS_DIR, `${id}.md`);
}

function notesFile(id) {
  return path.join(NOTES_DIR, `${id}.md`);
}

function readState(id) {
  return validId(id) ? readJson(stateFile(id)) : null;
}

function writeState(id, patch) {
  if (!validId(id)) return null;
  const next = { ...(readState(id) || {}), ...patch, sessionId: id };
  atomicWrite(stateFile(id), JSON.stringify(next, null, 2));
  return next;
}

function listStateIds() {
  try {
    return fs
      .readdirSync(STATE_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5))
      .filter(validId);
  } catch {
    return [];
  }
}

function removeSession(id) {
  for (const f of [stateFile(id), cardFile(id), notesFile(id)]) {
    try {
      fs.unlinkSync(f);
    } catch {}
  }
}

function ensureState(input) {
  const id = input.session_id;
  const existing = readState(id);
  if (existing) return existing;
  const info = gitInfo(input.cwd || process.cwd());
  const now = Date.now();
  return writeState(id, {
    status: 'ready',
    statusAt: now,
    attentionAt: 0,
    createdAt: now,
    updatedAt: now,
    cwd: input.cwd || '',
    repo: info.repo || path.basename(input.cwd || ''),
    worktree: info.worktree,
    branch: info.branch,
    repoUrl: info.repoUrl,
    transcriptPath: input.transcript_path || '',
  });
}

// Changes the status only when it actually changes, so a repeated event never looks like a new
// one. `handsTurnBack` marks the moments Claude hands the turn back to the user (it waits for
// them, or finishes a turn); only those set attentionAt, which drives the card's highlight.
function setStatus(id, status, { handsTurnBack = false } = {}) {
  const current = readState(id);
  if (current && current.status === status) return current;
  const now = Date.now();
  const patch = { status, statusAt: now, updatedAt: now };
  if (handsTurnBack) patch.attentionAt = now;
  return writeState(id, patch);
}

module.exports = {
  validId,
  stateFile,
  cardFile,
  notesFile,
  readState,
  writeState,
  listStateIds,
  removeSession,
  ensureState,
  setStatus,
};
