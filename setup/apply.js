#!/usr/bin/env node
'use strict';
// Merges setup/settings.hooks.json into ~/.claude/settings.json and setup/CLAUDE.md.section.md
// into ~/.claude/CLAUDE.md, replacing {{REPO}} with this checkout's path. Idempotent; writes a
// .bak copy before touching either file.
const fs = require('fs');
const os = require('os');
const path = require('path');

const claudeHome = process.env.CLAUDE_DASHBOARD_CLAUDE_HOME || path.join(os.homedir(), '.claude');
const settingsFile = path.join(claudeHome, 'settings.json');
const claudeMdFile = path.join(claudeHome, 'CLAUDE.md');
const MARKER = '## Claude Dashboard:';
const REPO = path.resolve(__dirname, '..').replace(/\\/g, '/');

function readTemplate(name) {
  return fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\{\{REPO\}\}/g, REPO);
}

// A hook group is ours when it points into this checkout or into any other claude-dashboard
// checkout, so re-running after moving the repository replaces the stale entries.
function isOwnGroup(group) {
  const text = JSON.stringify(group);
  return text.includes(REPO) || text.includes('claude-dashboard');
}

function backup(file) {
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak-${Date.now()}`);
}

function mergeHooks() {
  const ours = JSON.parse(readTemplate('settings.hooks.json')).hooks;
  const settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
  settings.hooks = settings.hooks || {};
  for (const [event, groups] of Object.entries(ours)) {
    const kept = (settings.hooks[event] || []).filter((group) => !isOwnGroup(group));
    settings.hooks[event] = [...kept, ...groups];
  }
  backup(settingsFile);
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
  console.log(`hooks merged into ${settingsFile}`);
}

function mergeInstruction() {
  const section = readTemplate('CLAUDE.md.section.md').trimEnd();
  const current = fs.existsSync(claudeMdFile) ? fs.readFileSync(claudeMdFile, 'utf8') : '';
  const start = current.indexOf(MARKER);
  let next;
  if (start === -1) {
    next = `${current.trimEnd()}\n\n${section}\n`;
  } else {
    const rest = current.slice(start + MARKER.length);
    const nextHeading = rest.search(/\n## /);
    const end = nextHeading === -1 ? current.length : start + MARKER.length + nextHeading;
    next = `${current.slice(0, start)}${section}\n${current.slice(end).replace(/^\n+/, '\n')}`;
  }
  backup(claudeMdFile);
  fs.writeFileSync(claudeMdFile, next);
  console.log(`instruction written to ${claudeMdFile}`);
}

mergeHooks();
mergeInstruction();
