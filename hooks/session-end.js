'use strict';
const { readHookInput, run } = require('../lib/hook-input');
const { readState, setStatus } = require('../lib/state');

run(() => {
  const input = readHookInput();
  if (!input) return;
  if (readState(input.session_id)) setStatus(input.session_id, 'ready');
});
