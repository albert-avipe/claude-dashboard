'use strict';
const fs = require('fs');
const path = require('path');

// The server keeps what it reads in memory and forgets an entry when the file changes (see
// server/watch.js); hooks are short-lived processes and never enable it. Only raw results are
// kept (text, directory listings, sizes), so a caller that edits what it parsed edits its own copy.
let cache = null;

function enableReadCache(maxAgeFor) {
  cache = { entries: new Map(), maxAgeFor };
}

function cacheKey(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function cached(kind, p, read) {
  if (!cache) return read();
  const key = `${kind}|${cacheKey(p)}`;
  const now = Date.now();
  const hit = cache.entries.get(key);
  if (hit && now - hit.at < cache.maxAgeFor(p)) return hit.value;
  const value = read();
  cache.entries.set(key, { value, at: now });
  return value;
}

// Drops what is kept about a path and the listing of its directory; with `tree`, also everything
// under it. Without a path, drops everything.
function forget(p, { tree = false } = {}) {
  if (!cache) return;
  if (!p) {
    cache.entries.clear();
    return;
  }
  const key = cacheKey(p);
  const parent = cacheKey(path.dirname(p));
  const prefix = key + path.sep;
  for (const entryKey of cache.entries.keys()) {
    const target = entryKey.slice(entryKey.indexOf('|') + 1);
    if (target === key || target === parent || (tree && target.startsWith(prefix))) cache.entries.delete(entryKey);
  }
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    try {
      fs.renameSync(tmp, file);
    } catch {
      fs.writeFileSync(file, text);
      try {
        fs.unlinkSync(tmp);
      } catch {}
    }
  } finally {
    forget(file);
  }
}

function removeFile(file) {
  try {
    fs.unlinkSync(file);
  } catch {}
  forget(file);
}

function readText(file) {
  return cached('text', file, () => {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  });
}

function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function statOf(p) {
  return cached('stat', p, () => {
    try {
      const stat = fs.statSync(p);
      return { isDirectory: stat.isDirectory(), size: stat.size };
    } catch {
      return null;
    }
  });
}

function isDir(p) {
  const stat = statOf(p);
  return Boolean(stat && stat.isDirectory);
}

function exists(p) {
  return statOf(p) !== null;
}

function fileSize(p) {
  const stat = statOf(p);
  return stat ? stat.size : 0;
}

// The entries of a directory, or [] when it cannot be read.
function listDir(dir) {
  const names = cached('dir', dir, () => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return null;
    }
  });
  return names ? [...names] : [];
}

module.exports = { atomicWrite, removeFile, readText, readJson, isDir, exists, fileSize, listDir, enableReadCache, forget };
