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

// The line a hook shows the agent. A card is created once, with a title and a description;
// after that it only changes when its description should, a new pull request appears, or it
// still lacks the conversation's ticket. The rules are repeated here so a session that never
// loaded the CLAUDE.md section still follows them.
// The card shows the ticket and the pull requests in fields of their own, so a title that is only
// a key or a number ("Triage PR 1234", "Plan PMP-4321") says nothing the card does not already say.
const TITLE_RULE =
  'The title says what the conversation is about in a few words, never only a ticket key or pull request number ' +
  '(the card shows both in fields of their own). Implementing a ticket: just what it delivers ' +
  '("FCA phone number without +44 prefix"). Anything else: a prefix naming the kind of work, then what ' +
  '("Bugfix: self-referenced firms regression", "Triage: BRS intermediary and firm import").';

function cardInstruction(id) {
  const language = `Write the title and description in ${cardLanguage()}; this overrides any rule that artifacts must be in English.`;
  const ticketHint = 'Pass --ticket <KEY-123> once, if the conversation is about a ticket; it is never changed afterwards.';
  if (!cardExists(id)) {
    return (
      `Create this conversation's dashboard card before finishing: node "${script()}" ${id} ` +
      `--title "<short title>" --description "<one short sentence>" [--pr <url>] [--ticket <KEY-123>]. ` +
      `${TITLE_RULE} ${language} ${ticketHint}`
    );
  }
  const card = readCard(id);
  const needsTicket = !(card && card.ticket);
  return (
    `This conversation's dashboard card exists. Only if its description no longer fits, the ` +
    `conversation has a pull request not on the card yet${needsTicket ? ', or it is about a ticket the card does not have yet' : ''}, ` +
    `run: node "${script()}" ${id} [--description "<one short sentence>"] [--pr <url>]` +
    `${needsTicket ? ' [--ticket <KEY-123>]' : ''}. ${language} Never pass --title.`
  );
}

module.exports = { cardExists, cardInstruction };
