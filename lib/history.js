'use strict';
const fs = require('fs');
const path = require('path');
const { HISTORY_FILE } = require('./paths');

const TAIL_BYTES = 4096;

function lastEntry() {
  let fd;
  try {
    fd = fs.openSync(HISTORY_FILE, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString('utf8').trim().split('\n');
    return JSON.parse(lines[lines.length - 1]);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Appends one line per prompt that moves a session into Processing. A prompt to the same
// session as the previous entry is not recorded, so back-to-back prompts in one conversation
// show once while alternating between conversations shows every switch.
function recordPrompt(id, at, title) {
  const previous = lastEntry();
  if (previous && previous.id === id) return false;
  fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
  fs.appendFileSync(HISTORY_FILE, `${JSON.stringify({ at, id, title })}\n`);
  return true;
}

function readHistory(sinceMs) {
  let text = '';
  try {
    text = fs.readFileSync(HISTORY_FILE, 'utf8');
  } catch {
    return [];
  }
  const entries = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (entry.at >= sinceMs) entries.push(entry);
    } catch {}
  }
  return entries;
}

module.exports = { recordPrompt, readHistory };
