'use strict';
const fs = require('fs');
const path = require('path');
const { LIVE_SESSIONS_DIR, appStoreRoots } = require('./paths');
const { readJson, readText, isDir, exists } = require('./fsutil');

// The desktop app's store layout is undocumented: every read is defensive and fails soft.

// The <account>/<org> folders of the first store location that has any. Only one location is
// read: a folder the app left behind would otherwise mix stale archive lists into the live one.
function storeDirs() {
  for (const root of appStoreRoots()) {
    const dirs = [];
    try {
      for (const account of fs.readdirSync(root)) {
        const accountDir = path.join(root, account);
        if (!isDir(accountDir)) continue;
        for (const org of fs.readdirSync(accountDir)) {
          const orgDir = path.join(accountDir, org);
          if (isDir(orgDir)) dirs.push(orgDir);
        }
      }
    } catch {}
    if (dirs.length) return dirs;
  }
  return [];
}

function findLiveHost(sessionId) {
  try {
    for (const file of fs.readdirSync(LIVE_SESSIONS_DIR)) {
      if (!file.endsWith('.json')) continue;
      const live = readJson(path.join(LIVE_SESSIONS_DIR, file));
      if (live && live.sessionId === sessionId && live.hostSessionId) {
        return { hostSessionId: live.hostSessionId, title: live.name || '' };
      }
    }
  } catch {}
  return null;
}

function findStoredHost(sessionId) {
  const needle = new RegExp(`"cliSessionId"\\s*:\\s*"${sessionId}"`);
  for (const dir of storeDirs()) {
    try {
      for (const file of fs.readdirSync(dir)) {
        if (!file.startsWith('local_') || !file.endsWith('.json')) continue;
        const text = readText(path.join(dir, file));
        if (text && needle.test(text)) {
          let title = '';
          try {
            title = JSON.parse(text).title || '';
          } catch {}
          return { hostSessionId: file.slice(0, -5), title };
        }
      }
    } catch {}
  }
  return null;
}

function findHostSession(sessionId, { deep = false } = {}) {
  return findLiveHost(sessionId) || (deep ? findStoredHost(sessionId) : null);
}

const archivedCache = new Map();

function archivedSet() {
  const ids = new Set();
  for (const dir of storeDirs()) {
    const file = path.join(dir, 'archived-sessions.idx');
    try {
      const mtime = fs.statSync(file).mtimeMs;
      let cached = archivedCache.get(file);
      if (!cached || cached.mtime !== mtime) {
        const parsed = readJson(file);
        cached = { mtime, ids: parsed && Array.isArray(parsed.archived) ? parsed.archived : [] };
        archivedCache.set(file, cached);
      }
      cached.ids.forEach((id) => ids.add(id));
    } catch {}
  }
  return ids;
}

// When the archive list last changed, which is when its latest session was archived; 0 when
// no archive list can be found.
function archiveListChangedAt() {
  let latest = 0;
  for (const dir of storeDirs()) {
    try {
      latest = Math.max(latest, fs.statSync(path.join(dir, 'archived-sessions.idx')).mtimeMs);
    } catch {}
  }
  return Math.round(latest);
}

function isDeleted(sessionId, hostSessionId) {
  const dirs = storeDirs();
  if (!dirs.length) return false;
  if (dirs.some((dir) => exists(path.join(dir, `deleted_${sessionId}`)))) return true;
  if (!hostSessionId) return false;
  return !dirs.some((dir) => exists(path.join(dir, `${hostSessionId}.json`)));
}

// The Claude Code session an app conversation runs on now. A rewind in the app continues the
// same conversation under a new one.
function storedCliSessionId(hostSessionId) {
  if (!hostSessionId) return '';
  for (const dir of storeDirs()) {
    const session = readJson(path.join(dir, `${hostSessionId}.json`));
    if (session && typeof session.cliSessionId === 'string') return session.cliSessionId;
  }
  return '';
}

// PR states the desktop app keeps for a session ({ url: 'OPEN' | 'MERGED' | 'CLOSED' }). It
// has no CI information.
function storedPullRequestStates(hostSessionId) {
  const states = {};
  if (!hostSessionId) return states;
  for (const dir of storeDirs()) {
    const session = readJson(path.join(dir, `${hostSessionId}.json`));
    if (!session || !Array.isArray(session.prs)) continue;
    for (const pr of session.prs) {
      if (pr && typeof pr.url === 'string' && typeof pr.state === 'string') states[pr.url] = pr.state;
    }
  }
  return states;
}

module.exports = {
  findHostSession,
  archivedSet,
  archiveListChangedAt,
  isDeleted,
  storedCliSessionId,
  storedPullRequestStates,
};
