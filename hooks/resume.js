'use strict';
const { readHookInput, run } = require('../lib/hook-input');
const { readState, setStatus } = require('../lib/state');

run(() => {
  const input = readHookInput();
  if (!input) return;
  const state = readState(input.session_id);
  if (state && state.status === 'waiting') setStatus(input.session_id, 'processing');
});
