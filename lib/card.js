'use strict';
const { cardFile } = require('./state');
const { atomicWrite, readText } = require('./fsutil');

// A card file is a small frontmatter block. Anything after it (older cards kept a Markdown body
// there) is ignored and dropped on the next write.
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

function parse(text) {
  const match = FRONTMATTER.exec(text);
  if (!match) return null;
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^(\w+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    try {
      meta[kv[1]] = JSON.parse(kv[2]);
    } catch {
      meta[kv[1]] = kv[2];
    }
  }
  return {
    title: typeof meta.title === 'string' ? meta.title : '',
    description: typeof meta.description === 'string' ? meta.description : '',
    prs: Array.isArray(meta.prs) ? meta.prs.filter((p) => typeof p === 'string') : [],
    tickets: Array.isArray(meta.tickets)
      ? meta.tickets.filter((t) => typeof t === 'string' && t)
      : typeof meta.ticket === 'string' && meta.ticket
        ? [meta.ticket]
        : [],
    updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : 0,
  };
}

function readCard(id) {
  const text = readText(cardFile(id));
  return text === null ? null : parse(text);
}

function writeCard(id, card) {
  const lines = [
    '---',
    `title: ${JSON.stringify(card.title)}`,
    `description: ${JSON.stringify(card.description)}`,
    `prs: ${JSON.stringify(card.prs || [])}`,
    `tickets: ${JSON.stringify(card.tickets || [])}`,
    `updatedAt: ${card.updatedAt}`,
    '---',
  ];
  atomicWrite(cardFile(id), `${lines.join('\n')}\n`);
}

// A card names the few tickets its conversation works on, never a search's worth of them.
const MAX_TICKETS = 5;

module.exports = { readCard, writeCard, MAX_TICKETS };
