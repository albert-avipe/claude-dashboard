'use strict';
// PreToolUse on ExitPlanMode. In plan mode the agent cannot run update-card.js, so the card is
// written here, from the plan it presents, before the approval dialog shows.
const { readHookInput, run } = require('../lib/hook-input');
const { ensureState } = require('../lib/state');
const { readCard } = require('../lib/card');
const { updateCard } = require('../lib/card-update');
const { parseMarker, fallbackCard, stripMarker, stripMarkerFromPlanFile } = require('../lib/plan-card');

// Hands the plan back without the comment. "ask" keeps the approval with the user: the hook only
// edits the input, as "allow" would also approve the plan on the user's behalf.
function showPlanWithoutMarker(toolInput) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        updatedInput: { ...toolInput, plan: stripMarker(toolInput.plan) },
      },
    }),
  );
}

run(() => {
  const input = readHookInput();
  if (!input) return;
  const id = input.session_id;
  ensureState(input);
  const plan = input.tool_input && input.tool_input.plan;

  const parsed = parseMarker(plan);
  if (parsed) {
    showPlanWithoutMarker(input.tool_input);
    try {
      stripMarkerFromPlanFile(input.transcript_path, plan);
    } catch {}
  }
  const marked = parsed || { tickets: [] };
  const tickets = marked.tickets.filter((key) => /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key.trim()));
  // The guess from the plan's heading only fills what a card without a title is missing; it never
  // replaces what the agent wrote.
  const existing = readCard(id);
  const guessed = existing && existing.title ? null : fallbackCard(plan);
  const title = marked.title || (guessed && guessed.title) || undefined;
  const description = marked.description || (guessed && guessed.description) || undefined;
  if (!title && !description && tickets.length === 0) return;
  updateCard(id, { title, description, tickets });
});
