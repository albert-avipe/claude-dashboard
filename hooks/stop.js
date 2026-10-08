'use strict';
const { cardExists, cardInstruction } = require('../lib/card-command');
const { readHookInput, run } = require('../lib/hook-input');
const { ensureState, writeState } = require('../lib/state');
const { gitInfo } = require('../lib/git-info');

const FINISHED = new Set(['completed', 'complete', 'done', 'failed', 'cancelled', 'canceled', 'killed', 'stopped', 'exited', 'error']);

function hasBackgroundTasks(input) {
  const tasks = Array.isArray(input.background_tasks) ? input.background_tasks : [];
  return tasks.some((t) => !FINISHED.has(String(t && t.status).toLowerCase()));
}

run(() => {
  const input = readHookInput();
  if (!input) return;
  const id = input.session_id;
  const state = ensureState(input);

  // The card only has to exist; once it does, the agent updates it when something changes.
  if (!cardExists(id) && !input.stop_hook_active && input.permission_mode !== 'plan') {
    const reason = `${cardInstruction(id)} Then stop.`;
    process.stdout.write(JSON.stringify({ decision: 'block', reason }));
    return;
  }

  const info = gitInfo(input.cwd || state.cwd || '');
  const now = Date.now();
  writeState(id, {
    status: hasBackgroundTasks(input) ? 'background' : 'ready',
    statusAt: now,
    attentionAt: now,
    updatedAt: now,
    branch: info.branch || state.branch,
    repoUrl: info.repoUrl || state.repoUrl || '',
  });
});
