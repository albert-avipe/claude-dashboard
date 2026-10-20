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
// all get the latest one). On a baseline run (no file yet, or the archive list was out of reach
// before), sessions not recorded yet are recorded as 0 (time unknown) rather than as archived
// now. Returns false, writing nothing, while the archive list cannot be found, so the recorded
// times survive the app moving or hiding its data.
function checkArchives({ baseline }) {
  const changedAt = archiveListChangedAt();
  if (!changedAt) return false;
  const archivedIds = archivedSet();
  const stored = readArchivedAt();
  const next = {};
  for (const id of listStateIds()) {
    const state = readState(id);
    if (!state || !state.hostSessionId || !archivedIds.has(state.hostSessionId)) continue;
    next[id] = id in stored ? stored[id] : baseline ? 0 : changedAt;
  }
  if (baseline || JSON.stringify(next) !== JSON.stringify(stored)) atomicWrite(ARCHIVED_AT_FILE, JSON.stringify(next, null, 2));
  return true;
}

function startArchiveWatcher() {
  let baseline = !fs.existsSync(ARCHIVED_AT_FILE);
  const tick = () => {
    try {
      baseline = !checkArchives({ baseline });
    } catch {}
  };
  tick();
  setInterval(tick, TICK_MS).unref();
}

module.exports = { startArchiveWatcher, readArchivedAt };
