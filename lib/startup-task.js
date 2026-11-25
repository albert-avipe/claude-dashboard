'use strict';
const { spawnSync } = require('child_process');

// The scheduled task setup/apply.js registers on Windows. Starting the server through it keeps
// the server out of the Windows job object of the Claude Code session that asked for it, which
// the desktop app ends, with every process in it, when it closes that session.
const TASK_NAME = 'Claude Dashboard';

function schtasks(args) {
  if (process.platform !== 'win32') return false;
  try {
    return spawnSync('schtasks', args, { stdio: 'ignore', windowsHide: true, timeout: 5000 }).status === 0;
  } catch {
    return false;
  }
}

// True when the task exists and the Task Scheduler accepted the request to run it.
function runStartupTask() {
  return schtasks(['/Query', '/TN', TASK_NAME]) && schtasks(['/Run', '/TN', TASK_NAME]);
}

module.exports = { TASK_NAME, runStartupTask };
