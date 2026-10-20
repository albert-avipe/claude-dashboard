'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const DATA = process.env.CLAUDE_DASHBOARD_DATA || path.join(ROOT, 'data');
const CLAUDE_HOME = process.env.CLAUDE_DASHBOARD_CLAUDE_HOME || path.join(os.homedir(), '.claude');
const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

// Where the desktop app may keep its sessions, in the order to try them: the packaged app's
// %LOCALAPPDATA%Claude-Data<package> first, then %APPDATA%Claude. Listed on every call
// because the app can move its data while the server runs.
function appStoreRoots() {
  if (process.env.CLAUDE_DASHBOARD_APP_STORE) return [process.env.CLAUDE_DASHBOARD_APP_STORE];
  const roots = [];
  const packagesDir = path.join(LOCALAPPDATA, 'Claude-Data');
  try {
    for (const pkg of fs.readdirSync(packagesDir)) roots.push(path.join(packagesDir, pkg, 'claude-code-sessions'));
  } catch {}
  roots.push(path.join(APPDATA, 'Claude', 'claude-code-sessions'));
  return roots;
}

module.exports = {
  ROOT,
  DATA,
  STATE_DIR: path.join(DATA, 'state'),
  CARDS_DIR: path.join(DATA, 'cards'),
  NOTES_DIR: path.join(DATA, 'notes'),
  BOARD_FILE: path.join(DATA, 'board.json'),
  HISTORY_FILE: path.join(DATA, 'history.jsonl'),
  ARCHIVED_AT_FILE: path.join(DATA, 'archived-at.json'),
  SERVER_ERROR_FILE: path.join(DATA, 'server-error.txt'),
  PR_STATUS_FILE: path.join(DATA, 'pr-status.json'),
  CONFIG_FILE: path.join(DATA, 'config.json'),
  PORT: Number(process.env.CLAUDE_DASHBOARD_PORT) || 7777,
  LIVE_SESSIONS_DIR: path.join(CLAUDE_HOME, 'sessions'),
  CLAUDE_SETTINGS_FILE: path.join(CLAUDE_HOME, 'settings.json'),
  appStoreRoots,
  posix: (p) => String(p).replace(/\\/g, '/'),
};
