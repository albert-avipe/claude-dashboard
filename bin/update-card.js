#!/usr/bin/env node
'use strict';
const { validId } = require('../lib/state');
const { readCard, writeCard } = require('../lib/card');

const USAGE =
  'Usage: node update-card.js <session_id> [--title <text>] [--description <text>] [--pr <url>]... [--ticket <KEY-123>]';
const TICKET_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

function fail(message) {
  process.stderr.write(`update-card: ${message}\n${USAGE}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { id: argv[0], prs: [] };
  for (let i = 1; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) fail(`missing value for ${flag}`);
    if (flag === '--title') args.title = value;
    else if (flag === '--description') args.description = value;
    else if (flag === '--pr') args.prs.push(value);
    else if (flag === '--ticket') args.ticket = value;
    // Accepted and ignored: agents with older instructions may still pass a Markdown body.
    else if (flag === '--body-file') continue;
    else fail(`unknown option ${flag}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!validId(args.id)) fail('invalid or missing session_id');

const existing = readCard(args.id);
// The title belongs to the user once the card exists: the agent sets it only on creation.
const title = existing ? existing.title : (args.title ?? '').trim();
if (existing && args.title !== undefined) {
  process.stderr.write('update-card: --title ignored, the card already has one and only the user edits it\n');
}
const description = (args.description ?? (existing && existing.description) ?? '').trim();

if (!title) fail('--title is required when the card is created');
if (!description) fail('--description is required when the card is created');

// One ticket per card, set once: a conversation that later touches other tickets keeps the first.
let ticket = existing ? existing.ticket : '';
if (args.ticket !== undefined) {
  const key = args.ticket.trim().toUpperCase();
  if (!TICKET_KEY.test(key)) fail(`--ticket must be a ticket key such as ABC-123, got "${args.ticket}"`);
  if (!ticket) ticket = key;
  else if (ticket !== key) process.stderr.write(`update-card: --ticket ignored, the card already has ${ticket}\n`);
}

const prs = [...new Set([...(existing ? existing.prs : []), ...args.prs])];
writeCard(args.id, { title, description, prs, ticket, updatedAt: Date.now() });
console.log(`card updated: ${title}`);
