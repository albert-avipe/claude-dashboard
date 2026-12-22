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

// The card shows the tickets and the pull requests in fields of their own, so a key or a number in
// the title ("Triage: PR 3112", "Plan PMP-4321") says nothing the card does not already say. A card
// is created in the first response, often before the agent knows what the work is about, so its
// title can be replaced once it does.
const TITLE_RULE =
  'The title says what the work is about in a few words and contains no ticket key, pull request number or other ' +
  'identifier: the card shows tickets and pull requests in fields of their own, so "Triage: PR 3112" or ' +
  '"Plan PMP-4321" are wrong titles. Implementing a ticket: just what it delivers ("FCA phone number without +44 ' +
  'prefix"). Anything else: a prefix naming the kind of work, then what it is about ("Bugfix: self-referenced ' +
  'firms regression", "Triage: BRS intermediary and firm import"). If you do not know yet what the work is about ' +
  'when you create the card, write a provisional title and replace it with --title once you do.';

// Only the tickets the conversation works on, wherever they are named: a pull request it reviews
// carries its ticket in the title or the branch, and the card used to be left without it. A ticket
// cited for context, or found by a search, is not one of them.
const TICKET_RULE =
  'Pass --ticket <KEY-123> (repeat it, at most 5 per card) for each ticket the conversation works on: the one it ' +
  'implements, fixes, analyses, triages or deploys, including the ticket in the title or branch of a pull request ' +
  'it reviews. Not a ticket only mentioned as a reference or for context, and not tickets the conversation finds, ' +
  'lists or searches for. Tickets are only ever added; a conversation with no ticket has none.';

// The line a hook shows the agent. A card is created once, with a title and a description;
// after that it only changes when its title or description no longer says what the work is about,
// a new pull request appears, or the conversation turns to a ticket the card does not show yet.
// The rules are repeated here so a session that never loaded the CLAUDE.md section still follows them.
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
  const title = card ? JSON.stringify(card.title) : '""';
  return (
    `This conversation's dashboard card exists (title: ${title}; tickets: ${tickets}). Only if its title or ` +
    `description no longer says what the work is about, the conversation has a pull request not on the card yet, ` +
    `or it is about a ticket the card does not show yet, run: node "${script()}" ${id} [--title "<short title>"] ` +
    `[--description "<one short sentence>"] [--pr <url>]... [--ticket <KEY-123>]... ${TITLE_RULE} ${TICKET_RULE} ` +
    `${language}`
  );
}

// Plan mode forbids the agent anything that writes, update-card.js included, so the card travels
// in a comment at the top of the plan and a PreToolUse hook on ExitPlanMode writes it.
function planCardInstruction(id) {
  const language = `Write the title and description in ${cardLanguage()}; this overrides any rule that artifacts must be in English.`;
  const card = readCard(id);
  const state = card
    ? `This conversation's dashboard card exists (title: ${JSON.stringify(card.title)}; tickets: ${card.tickets.length ? card.tickets.join(', ') : 'none yet'}). `
    : '';
  return (
    `${state}Plan mode: do not run the dashboard command. When you present the plan with ExitPlanMode, make its ` +
    `first line this comment, which the dashboard reads to write the card: <!-- claude-dashboard title="<short ` +
    `title>" description="<one short sentence>" ticket="KEY-123" -->, with one ticket="..." per ticket (none when ` +
    `there is none) and no double quotes inside a value. Include it even when the card exists: it replaces your own ` +
    `title and description and adds the tickets. ` +
    `${TITLE_RULE.replace('replace it with --title once you do', 'replace it once you do')} ` +
    `${TICKET_RULE.replace('Pass --ticket <KEY-123> (repeat it, at most 5 per card)', 'Add a ticket="KEY-123" (at most 5 per card)')} ` +
    `${language}`
  );
}

module.exports = { cardExists, cardInstruction, planCardInstruction };
