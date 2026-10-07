'use strict';
const { cardFile } = require('./state');
const { atomicWrite, readText } = require('./fsutil');

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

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
    updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : 0,
    body: match[2],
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
    `updatedAt: ${card.updatedAt}`,
    '---',
  ];
  atomicWrite(cardFile(id), `${lines.join('\n')}\n${card.body}`);
}

module.exports = { readCard, writeCard };
