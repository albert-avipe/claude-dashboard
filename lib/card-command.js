'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, CLAUDE_SETTINGS_FILE, posix } = require('./paths');
const { cardFile } = require('./state');
const { readJson } = require('./fsutil');
const { readCard } = require('./card');

function cardExists(id) {
  return fs.existsSync(cardFile(id));
}

function cardLanguage() {
  const settings = readJson(CLAUDE_SETTINGS_FILE);
  const language = settings && typeof settings.language === 'string' ? settings.language.trim() : '';
  return language || 'English';
}

function script() {
  return posix(path.join(ROOT, 'bin', 'update-card.js'));
}

// The card shows the tickets and the pull requests in fields of their own, so a title that is only
// a key or a number ("Triage PR 1234", "Plan PMP-4321") says nothing the card does not already say.
const TITLE_RULE =
  'The title says what the conversation is about in a few words, never only a ticket key or pull request number ' +
  '(the card shows both in fields of their own). Implementing a ticket: just what it delivers ' +
  '("FCA phone number without +44 prefix"). Anything else: a prefix naming the kind of work, then what ' +
  '("Bugfix: self-referenced firms regression", "Triage: BRS intermediary and firm import").';

// Only the tickets the conversation works on, wherever they are named: a pull request it reviews
// carries its ticket in the title or the branch, and the card used to be left without it. A ticket
// cited for context, or found by a search, is not one of them.
const TICKET_RULE =
  'Pass --ticket <KEY-123> (repeat it, at most 5 per card) for each ticket the conversation works on: the one it ' +
  'implements, fixes, analyses, triages or deploys, including the ticket in the title or branch of a pull request ' +
  'it reviews. Not a ticket only mentioned as a reference or for context, and not tickets the conversation finds, ' +
  'lists or searches for. Tickets are only ever added; a conversation with no ticket has none.';

// The line a hook shows the agent. A card is created once, with a title and a description;
// after that it only changes when its description should, a new pull request appears, or the
// conversation turns to a ticket the card does not show yet. The rules are repeated here so a
// session that never loaded the CLAUDE.md section still follows them.
function cardInstruction(id) {
  const language = `Write the title and description in ${cardLanguage()}; this overrides any rule that artifacts must be in English.`;
  if (!cardExists(id)) {
    return (
      `Create this conversation's dashboard card before finishing: node "${script()}" ${id} ` +
      `--title "<short title>" --description "<one short sentence>" [--pr <url>]... [--ticket <KEY-123>]... ` +
      `${TITLE_RULE} ${TICKET_RULE} ${language}`
    );
  }
  const card = readCard(id);
  const tickets = card && card.tickets.length ? card.tickets.join(', ') : 'none yet';
  return (
    `This conversation's dashboard card exists (tickets: ${tickets}). Only if its description no longer fits, ` +
    `the conversation has a pull request not on the card yet, or it is about a ticket the card does not show yet, ` +
    `run: node "${script()}" ${id} [--description "<one short sentence>"] [--pr <url>]... [--ticket <KEY-123>]... ` +
    `${TICKET_RULE} ${language} Never pass --title.`
  );
}

module.exports = { cardExists, cardInstruction };
