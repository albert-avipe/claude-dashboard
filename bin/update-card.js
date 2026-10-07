#!/usr/bin/env node
'use strict';
const fs = require('fs');
const { validId } = require('../lib/state');
const { readCard, writeCard } = require('../lib/card');

const USAGE =
  'Usage: node update-card.js <session_id> [--title <text>] [--description <text>] ' +
  '[--pr <url>]... [--body-file <path>]';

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
    else if (flag === '--body-file') args.bodyFile = value;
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
let body = existing ? existing.body : '';
if (args.bodyFile) {
  try {
    body = fs.readFileSync(args.bodyFile, 'utf8');
  } catch (error) {
    fail(`cannot read body file: ${error.message}`);
  }
}

if (!title) fail('--title is required when the card is created');
if (!description) fail('--description is required the first time');
if (!body.trim()) fail('--body-file with a non-empty body is required the first time');

const prs = [...new Set([...(existing ? existing.prs : []), ...args.prs])];
writeCard(args.id, { title, description, prs, updatedAt: Date.now(), body });
console.log(`card updated: ${title}`);
