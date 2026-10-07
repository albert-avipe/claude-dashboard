'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { posix } = require('../lib/paths');
const { cardCommand, cardRules } = require('../lib/card-command');
const { readHookInput, run } = require('../lib/hook-input');
const { ensureState, writeState, cardFile } = require('../lib/state');
const { gitInfo } = require('../lib/git-info');

const FINISHED = new Set(['completed', 'complete', 'done', 'failed', 'cancelled', 'canceled', 'killed', 'stopped', 'exited', 'error']);

function cardTouchedThisTurn(id, turnStartedAt) {
  try {
    return fs.statSync(cardFile(id)).mtimeMs >= (turnStartedAt || 0);
  } catch {
    return false;
  }
}

function hasBackgroundTasks(input) {
  const tasks = Array.isArray(input.background_tasks) ? input.background_tasks : [];
  return tasks.some((t) => !FINISHED.has(String(t && t.status).toLowerCase()));
}

run(() => {
  const input = readHookInput();
  if (!input) return;
  const id = input.session_id;
  const state = ensureState(input);

  const mustUpdateCard =
    !cardTouchedThisTurn(id, state.turnStartedAt) &&
    !input.stop_hook_active &&
    input.permission_mode !== 'plan';
  if (mustUpdateCard) {
    const file = posix(path.join(input.scratchpad_dir || os.tmpdir(), `dashboard-card-${id}.md`));
    const reason =
      `Update the Claude Dashboard card for this session before finishing. ${cardRules()} ` +
      `Write the body to ${file} and run: ${cardCommand(id, file)}. Then stop.`;
    process.stdout.write(JSON.stringify({ decision: 'block', reason }));
    return;
  }

  const info = gitInfo(input.cwd || state.cwd || '');
  const now = Date.now();
  writeState(id, {
    status: hasBackgroundTasks(input) ? 'background' : 'ready',
    statusAt: now,
    updatedAt: now,
    branch: info.branch || state.branch,
    repoUrl: info.repoUrl || state.repoUrl || '',
  });
});
