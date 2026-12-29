'use strict';
// The board as the page gets it, built when something it depends on changes rather than on every
// request, and pushed to every open page when it comes out different. Each board carries the id of
// this server process, a version that only grows within it and the time it was built, so a page
// can tell a newer board from an older one that arrived late, also across a server restart.
const crypto = require('crypto');
const { buildBoard } = require('./board');

const BOOT_ID = crypto.randomUUID();
// Changes come in bursts (a hook writes a temporary file, renames it, the board file follows).
const DEBOUNCE_MS = 200;
// Rebuilt this often anyway, for what no watch reports: files read outside the watched folders.
const SAFETY_MS = 5 * 1000;

let version = 0;
let body = null;
let payload = null;
let dirty = true;
let timer = null;
const listeners = new Set();

function rebuildBoard() {
  clearTimeout(timer);
  timer = null;
  dirty = false;
  const next = JSON.stringify(buildBoard());
  if (next === body) return;
  body = next;
  version++;
  payload = `{"bootId":${JSON.stringify(BOOT_ID)},"version":${version},"builtAt":${Date.now()},${next.slice(1)}`;
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch {}
  }
}

// The board as JSON, rebuilt first if something changed since the last build.
function currentBoard() {
  if (dirty || payload === null) rebuildBoard();
  return payload;
}

function boardChanged() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(() => {
    try {
      rebuildBoard();
    } catch {}
  }, DEBOUNCE_MS);
}

function onBoardChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function startLiveBoard() {
  setInterval(() => {
    try {
      rebuildBoard();
    } catch {}
  }, SAFETY_MS).unref();
}

module.exports = { currentBoard, rebuildBoard, boardChanged, onBoardChange, startLiveBoard };
