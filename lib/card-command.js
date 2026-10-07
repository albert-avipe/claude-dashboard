'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, CLAUDE_SETTINGS_FILE, posix } = require('./paths');
const { cardFile } = require('./state');
const { readJson } = require('./fsutil');

function cardExists(id) {
  return fs.existsSync(cardFile(id));
}

function cardLanguage() {
  const settings = readJson(CLAUDE_SETTINGS_FILE);
  const language = settings && typeof settings.language === 'string' ? settings.language.trim() : '';
  return language || 'English';
}

// The update-card command line the hooks show the agent. --title appears only while the card
// does not exist yet, because after creation the title belongs to the user.
function cardCommand(id, bodyFile) {
  const script = posix(path.join(ROOT, 'bin', 'update-card.js'));
  const exists = cardExists(id);
  const titleArg = exists ? '' : ' --title "<short title>"';
  const descriptionArg = exists
    ? ' [--description "<one short sentence>"]'
    : ' --description "<one short sentence>"';
  return `node "${script}" ${id} --body-file "${bodyFile}"${titleArg}${descriptionArg} [--pr <url>]`;
}

// Repeated in every hook message so sessions that never loaded the CLAUDE.md section still
// write the card correctly.
function cardRules() {
  return (
    `Write all card text (title, description, body) in ${cardLanguage()}; this overrides any ` +
    `rule that artifacts must be in English. The body is Markdown and starts with these ` +
    `sections, in this order, with exactly these English headings, each omitted when empty: ` +
    `"## Last session" (what happened in this response), "## Pending" (what is left), ` +
    `"## External blockers" (what waits on someone outside the conversation); then free-form ` +
    `detail about the conversation.`
  );
}

module.exports = { cardCommand, cardExists, cardRules };
