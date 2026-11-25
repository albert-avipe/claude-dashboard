'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, PORT, SERVER_ERROR_FILE } = require('../lib/paths');
const { atomicWrite } = require('../lib/fsutil');
const { probePort } = require('../lib/server-probe');
const { runStartupTask } = require('../lib/startup-task');

const START_TIMEOUT_MS = 5000;

function portBusyMessage() {
  return (
    `Port ${PORT} is used by another program, so the Claude Dashboard server cannot start. ` +
    `Free the port, or set CLAUDE_DASHBOARD_PORT to another port for the hooks and the server.`
  );
}

function recordError(message) {
  try {
    atomicWrite(SERVER_ERROR_FILE, `${new Date().toISOString()} ${message}\n`);
  } catch {}
}

function clearError() {
  try {
    fs.unlinkSync(SERVER_ERROR_FILE);
  } catch {}
}

async function waitFor(state, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await probePort()) === state) return true;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

// Resolves to 'running' (already up), 'started', 'port-busy' or 'failed'. Never throws, and
// leaves data/server-error.txt describing the problem when the server is not up.
async function ensureServer() {
  const before = await probePort();
  if (before === 'dashboard') {
    clearError();
    return 'running';
  }
  if (before === 'other') {
    recordError(portBusyMessage());
    return 'port-busy';
  }
  if (!runStartupTask()) {
    const child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  }
  if (await waitFor('dashboard', START_TIMEOUT_MS)) {
    clearError();
    return 'started';
  }
  if ((await probePort()) === 'other') {
    recordError(portBusyMessage());
    return 'port-busy';
  }
  recordError(`The Claude Dashboard server did not start on port ${PORT}. Run "npm run serve" to see why.`);
  return 'failed';
}

module.exports = { ensureServer, portBusyMessage };

if (require.main === module) {
  ensureServer().then((result) => {
    const messages = {
      running: `server already running on http://127.0.0.1:${PORT}`,
      started: `server started on http://127.0.0.1:${PORT}`,
      'port-busy': portBusyMessage(),
      failed: `server did not start on port ${PORT}; run "npm run serve" to see why`,
    };
    console.log(messages[result]);
    if (result === 'port-busy' || result === 'failed') process.exitCode = 1;
  });
}
