'use strict';
// Keeps the server's in-memory copy of the files it reads (the read cache in lib/fsutil) in step
// with the disk. A change under a watched folder drops what was kept about that path and reports
// it. What is read outside a watched folder, or while its watch is down, is kept only briefly, and
// even a watched entry is read again after a while in case the OS dropped an event.
const fs = require('fs');
const path = require('path');
const { enableReadCache, forget } = require('../lib/fsutil');

const WATCHED_MAX_AGE_MS = 30 * 1000;
const UNWATCHED_MAX_AGE_MS = 3 * 1000;
const RETRY_MS = 30 * 1000;

const watches = [];

function keyOf(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isWatched(p) {
  const key = keyOf(p);
  return watches.some((entry) => entry.watcher && (key === entry.key || key.startsWith(entry.key + path.sep)));
}

function watchDir(dir, onChange) {
  const entry = { key: keyOf(dir), watcher: null };
  watches.push(entry);

  const retryLater = () => setTimeout(start, RETRY_MS).unref();
  const stop = () => {
    try {
      if (entry.watcher) entry.watcher.close();
    } catch {}
    entry.watcher = null;
    forget(dir, { tree: true });
    onChange();
    retryLater();
  };
  function start() {
    if (!fs.existsSync(dir)) {
      retryLater();
      return;
    }
    try {
      entry.watcher = fs.watch(dir, { recursive: true }, (event, filename) => {
        forget(filename ? path.join(dir, filename.toString()) : dir, { tree: true });
        onChange();
      });
      entry.watcher.on('error', stop);
      // Whatever was read while the folder was not watched may be stale by now.
      forget(dir, { tree: true });
      onChange();
    } catch {
      entry.watcher = null;
      retryLater();
    }
  }
  start();
}

// Turns the read cache on and watches the given folders; onChange runs after every change seen.
function startWatching(dirs, onChange) {
  enableReadCache((p) => (isWatched(p) ? WATCHED_MAX_AGE_MS : UNWATCHED_MAX_AGE_MS));
  for (const dir of dirs) watchDir(dir, onChange);
}

module.exports = { startWatching };
