'use strict';
const path = require('path');
const os = require('os');
const { posix } = require('../lib/paths');
const { cardCommand, cardRules } = require('../lib/card-command');
const { readHookInput, run } = require('../lib/hook-input');
const { ensureState, readState, writeState } = require('../lib/state');
const { findHostSession } = require('../lib/desktop-sessions');
const { gitInfo } = require('../lib/git-info');

run(() => {
  const input = readHookInput();
  if (!input) return;
  const id = input.session_id;
  const now = Date.now();

  ensureState(input);
  const state = readState(id);
  const patch = {
    status: 'processing',
    statusAt: now,
    updatedAt: now,
    turnStartedAt: now,
    transcriptPath: input.transcript_path || state.transcriptPath || '',
  };
  if (!state.hostSessionId) {
    const host = findHostSession(id, { deep: !state.hostLookupDone });
    if (host) {
      patch.hostSessionId = host.hostSessionId;
      patch.appTitle = host.title;
    }
    patch.hostLookupDone = true;
  }
  if (!state.repo || state.repoUrl === undefined) {
    const info = gitInfo(input.cwd || '');
    patch.repo = state.repo || info.repo || path.basename(input.cwd || '');
    patch.worktree = state.worktree || info.worktree;
    patch.branch = info.branch || state.branch;
    patch.repoUrl = info.repoUrl;
  }
  writeState(id, patch);

  if (input.permission_mode === 'plan') return;
  const file = posix(path.join(input.scratchpad_dir || os.tmpdir(), `dashboard-card-${id}.md`));
  process.stdout.write(
    `[claude-dashboard] session_id=${id}. As the last step of your response, update this ` +
      `conversation's dashboard card. ${cardRules()} Write the body to ${file} and run ` +
      `${cardCommand(id, file)}.\n`,
  );
});
