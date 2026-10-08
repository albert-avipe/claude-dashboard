'use strict';
const { readHookInput, run } = require('../lib/hook-input');
const { ensureState, setStatus } = require('../lib/state');

run(() => {
  const input = readHookInput();
  if (!input) return;
  ensureState(input);
  setStatus(input.session_id, 'waiting', { handsTurnBack: true });
});
