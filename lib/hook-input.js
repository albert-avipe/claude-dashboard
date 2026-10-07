'use strict';
const fs = require('fs');

// Returns the hook payload, or null when it comes from a subagent or cannot be parsed.
function readHookInput() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    return null;
  }
  try {
    const input = JSON.parse(raw);
    if (!input || typeof input.session_id !== 'string' || input.agent_id) return null;
    return input;
  } catch {
    return null;
  }
}

// A dashboard hook must never break the session it observes: swallow every error.
function run(fn) {
  try {
    fn();
  } catch (error) {
    try {
      process.stderr.write(`claude-dashboard: ${error && error.message}\n`);
    } catch {}
  }
  process.exit(0);
}

module.exports = { readHookInput, run };
