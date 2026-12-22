#!/usr/bin/env node
'use strict';
const { validId } = require('../lib/state');
const { updateCard, MAX_TICKETS } = require('../lib/card-update');

const USAGE =
  'Usage: node update-card.js <session_id> [--title <text>] [--description <text>] [--pr <url>]... [--ticket <KEY-123>]...';

function fail(message) {
  process.stderr.write(`update-card: ${message}\n${USAGE}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { id: argv[0], prs: [], tickets: [] };
  for (let i = 1; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) fail(`missing value for ${flag}`);
    if (flag === '--title') args.title = value;
    else if (flag === '--description') args.description = value;
    else if (flag === '--pr') args.prs.push(value);
    else if (flag === '--ticket') args.tickets.push(value);
    // Accepted and ignored: agents with older instructions may still pass a Markdown body.
    else if (flag === '--body-file') continue;
    else fail(`unknown option ${flag}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!validId(args.id)) fail('invalid or missing session_id');

let result;
try {
  result = updateCard(args.id, args);
} catch (error) {
  fail(error.message);
}
for (const key of result.ignoredTickets) {
  process.stderr.write(`update-card: --ticket ${key} ignored, a card holds at most ${MAX_TICKETS} tickets\n`);
}
console.log(`card updated: ${result.title}`);
