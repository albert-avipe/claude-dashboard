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

function script() {
  return posix(path.join(ROOT, 'bin', 'update-card.js'));
}

// The line a hook shows the agent. A card is created once, with a title and a description;
// after that it only changes when its description should or a new pull request appears.
// The rules are repeated here so a session that never loaded the CLAUDE.md section still
// follows them.
function cardInstruction(id) {
  const language = `Write the title and description in ${cardLanguage()}; this overrides any rule that artifacts must be in English.`;
  if (!cardExists(id)) {
    return (
      `Create this conversation's dashboard card before finishing: node "${script()}" ${id} ` +
      `--title "<short title>" --description "<one short sentence>" [--pr <url>]. ${language}`
    );
  }
  return (
    `This conversation's dashboard card exists. Only if its description no longer fits, or the ` +
    `conversation has a pull request not on the card yet, run: node "${script()}" ${id} ` +
    `[--description "<one short sentence>"] [--pr <url>]. ${language} Never pass --title.`
  );
}

module.exports = { cardExists, cardInstruction };
