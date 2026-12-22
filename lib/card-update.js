'use strict';
const { readCard, writeCard, MAX_TICKETS } = require('./card');

const TICKET_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

// Writes the agent's side of a card: its own title and description, replaced when given, and the
// pull requests and tickets, only ever added. A title the user edits on the board lives in
// board.json and is shown instead, whatever this one says. Throws when a card would end up
// without a title or a description, or a ticket is not a ticket key.
function updateCard(id, { title, description, prs = [], tickets = [] }) {
  const existing = readCard(id);
  const nextTitle = (title ?? (existing && existing.title) ?? '').trim();
  const nextDescription = (description ?? (existing && existing.description) ?? '').trim();
  if (!nextTitle) throw new Error('--title is required when the card is created');
  if (!nextDescription) throw new Error('--description is required when the card is created');

  const nextTickets = [...(existing ? existing.tickets : [])];
  const ignoredTickets = [];
  for (const value of tickets) {
    const key = String(value).trim().toUpperCase();
    if (!TICKET_KEY.test(key)) throw new Error(`--ticket must be a ticket key such as ABC-123, got "${value}"`);
    if (nextTickets.includes(key)) continue;
    if (nextTickets.length >= MAX_TICKETS) {
      ignoredTickets.push(key);
      continue;
    }
    nextTickets.push(key);
  }

  const nextPrs = [...new Set([...(existing ? existing.prs : []), ...prs])];
  writeCard(id, { title: nextTitle, description: nextDescription, prs: nextPrs, tickets: nextTickets, updatedAt: Date.now() });
  return { title: nextTitle, ignoredTickets };
}

module.exports = { updateCard, MAX_TICKETS };
