'use strict';
const { cardExists, cardInstruction } = require('../lib/card-command');
const { readHookInput, run } = require('../lib/hook-input');
const { ensureState, writeState } = require('../lib/state');
const { gitInfo } = require('../lib/git-info');
const { hasBackgroundWork } = require('../lib/background-tasks');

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
    status: hasBackgroundWork(input.background_tasks) ? 'background' : 'ready',
    // What Claude Code reported as in-flight background work at this stop, as it reported it.
    backgroundTasks: (Array.isArray(input.background_tasks) ? input.background_tasks : []).map((t) => ({
      type: t && t.type,
      status: t && t.status,
      description: String((t && t.description) || '').slice(0, 200),
      ...(t && t.server ? { server: t.server } : {}),
      ...(t && t.tool ? { tool: t.tool } : {}),
      ...(t && t.name ? { name: t.name } : {}),
    })),
    statusAt: now,
    attentionAt: now,
    updatedAt: now,
    branch: info.branch || state.branch,
    repoUrl: info.repoUrl || state.repoUrl || '',
  });
});
