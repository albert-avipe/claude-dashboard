'use strict';
// The Claude desktop app keeps which sessions are archived but not when they were archived, so
// the server watches its archive list and records the moment each session joins it in
// data/archived-at.json (session id -> epoch ms; 0 when the archival predates the watcher).
const fs = require('fs');
const { ARCHIVED_AT_FILE } = require('../lib/paths');
const { atomicWrite, readJson } = require('../lib/fsutil');
const { listStateIds, readState } = require('../lib/state');
const { archivedSet, archiveListChangedAt } = require('../lib/desktop-sessions');

const TICK_MS = 10 * 1000;

function readArchivedAt() {
  return readJson(ARCHIVED_AT_FILE) || {};
}

// A newly archived session gets the time the app's archive list last changed: its archival
// itself, also when it happened while the server was not running (several archived meanwhile
// all get the latest one). With no file yet, sessions already archived are recorded as 0 (time
// unknown) rather than as archived now.
function checkArchives({ firstRun }) {
  const archivedIds = archivedSet();
  const stored = readArchivedAt();
  const next = {};
  const changedAt = archiveListChangedAt() || Date.now();
  for (const id of listStateIds()) {
    const state = readState(id);
    if (!state || !state.hostSessionId || !archivedIds.has(state.hostSessionId)) continue;
    next[id] = id in stored ? stored[id] : firstRun ? 0 : changedAt;
  }
  if (firstRun || JSON.stringify(next) !== JSON.stringify(stored)) atomicWrite(ARCHIVED_AT_FILE, JSON.stringify(next, null, 2));
}

function startArchiveWatcher() {
  const tick = (firstRun) => {
    try {
      checkArchives({ firstRun });
    } catch {}
  };
  tick(!fs.existsSync(ARCHIVED_AT_FILE));
  setInterval(() => tick(false), TICK_MS).unref();
}

module.exports = { startArchiveWatcher, readArchivedAt };
