'use strict';
const path = require('path');
const { cardInstruction, planCardInstruction } = require('../lib/card-command');
const { readHookInput, run } = require('../lib/hook-input');
const { ensureState, readState, writeState } = require('../lib/state');
const { findHostSession } = require('../lib/desktop-sessions');
const { gitInfo } = require('../lib/git-info');
const { recordPrompt } = require('../lib/history');
const { readCard } = require('../lib/card');
const { readJson } = require('../lib/fsutil');
const { BOARD_FILE } = require('../lib/paths');

// The title the board shows right now, kept in the history in case the session is deleted.
function currentTitle(id, state) {
  const board = readJson(BOARD_FILE);
  const userTitle = board && board.titles && board.titles[id];
  const card = readCard(id);
  return userTitle || (card && card.title) || state.appTitle || '';
}

run(() => {
  const input = readHookInput();
  if (!input) return;
  const id = input.session_id;
  const now = Date.now();

  ensureState(input);
  const state = readState(id);
  if (state.status !== 'processing') recordPrompt(id, now, currentTitle(id, state));
  const patch = {
    status: 'processing',
    statusAt: now,
    updatedAt: now,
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

  const instruction = input.permission_mode === 'plan' ? planCardInstruction(id) : cardInstruction(id);
  process.stdout.write(`[claude-dashboard] session_id=${id}. ${instruction}\n`);
});
