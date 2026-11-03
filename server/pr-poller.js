'use strict';
// Keeps data/pr-status.json up to date for the pull requests on the cards of conversations that
// are not archived. Agents only list a conversation's PRs; their state and CI are polled here, by
// the server, which is the file's only writer. Archived cards keep the last state polled, unless
// the board asks for one of their pull requests (refreshPullRequest).
const { PR_STATUS_FILE } = require('../lib/paths');
const { atomicWrite, readJson } = require('../lib/fsutil');
const { listStateIds, readState } = require('../lib/state');
const { readCard } = require('../lib/card');
const { parsePullRequestUrl, githubAccounts, fetchPullRequests } = require('../lib/pr-status');
const { archivedSet, storedPullRequestStates } = require('../lib/desktop-sessions');

const TICK_MS = 15 * 1000;
// Below this many points left in the hour, polling waits for GitHub's quota to reset.
const MIN_REMAINING = 500;
// A closed pull request can be reopened; a merged one cannot.
const FINAL_STATES = new Set(['MERGED']);

function readPullRequestStatus() {
  return readJson(PR_STATUS_FILE) || {};
}

// Every GitHub PR URL on a card, with its parsed parts, the desktop app's session id, and whether
// any conversation that is not archived lists it.
function trackedPullRequests() {
  const archivedIds = archivedSet();
  const tracked = new Map();
  for (const id of listStateIds()) {
    const card = readCard(id);
    if (!card) continue;
    const hostSessionId = (readState(id) || {}).hostSessionId;
    const live = !(hostSessionId && archivedIds.has(hostSessionId));
    for (const url of card.prs) {
      const parsed = parsePullRequestUrl(url);
      if (!parsed) continue;
      const known = tracked.get(url);
      if (!known) tracked.set(url, { url, ...parsed, hostSessionId, live });
      else if (live && !known.live) tracked.set(url, { ...known, hostSessionId, live });
    }
  }
  return tracked;
}

const pausedUntil = new Map();
let pollPending = false;

// The poll and on-demand refreshes both rewrite data/pr-status.json from what they read, so they
// take turns.
let turn = Promise.resolve();
function exclusive(task) {
  const result = turn.then(task, task);
  turn = result.catch(() => {});
  return result;
}

async function pollOnce() {
  try {
    const tracked = trackedPullRequests();
    const statuses = readPullRequestStatus();
    const accounts = githubAccounts();
    const next = {};
    for (const url of tracked.keys()) if (statuses[url]) next[url] = statuses[url];

    const byAccount = new Map();
    for (const pr of tracked.values()) {
      if (!pr.live) continue;
      const user = accounts[pr.owner.toLowerCase()];
      const known = next[pr.url];
      if (!user) {
        const stored = storedPullRequestStates(pr.hostSessionId)[pr.url];
        next[pr.url] = { state: stored || 'UNKNOWN', ci: 'unknown', source: 'not-polled' };
        continue;
      }
      if (known && known.source === 'github' && FINAL_STATES.has(known.state)) continue;
      if (!byAccount.has(user)) byAccount.set(user, []);
      byAccount.get(user).push(pr);
    }

    for (const [user, pullRequests] of byAccount) {
      if ((pausedUntil.get(user) || 0) > Date.now()) continue;
      try {
        const { results, rateLimit } = await fetchPullRequests(pullRequests, user);
        const now = Date.now();
        for (const pr of pullRequests) {
          next[pr.url] = results[pr.url]
            ? { ...results[pr.url], source: 'github', checkedAt: now }
            : { state: 'UNKNOWN', ci: 'unknown', source: 'unreadable', checkedAt: now };
        }
        if (rateLimit && rateLimit.remaining < MIN_REMAINING) {
          pausedUntil.set(user, Date.parse(rateLimit.resetAt) || now + 60 * 60 * 1000);
        }
      } catch {}
    }
    if (JSON.stringify(next) !== JSON.stringify(statuses)) atomicWrite(PR_STATUS_FILE, JSON.stringify(next, null, 2));
  } catch {}
}

function schedulePoll() {
  if (pollPending) return;
  pollPending = true;
  exclusive(pollOnce).finally(() => {
    pollPending = false;
  });
}

const REFRESH_MIN_MS = TICK_MS;

// Reads one pull request now. The board asks for it when the pointer reaches a pull request icon
// on an archived card, which the poll leaves alone. A merged pull request, one read in the last
// 15 seconds, or one no configured account reads keeps its stored state.
function refreshPullRequest(url) {
  return exclusive(async () => {
    const pr = trackedPullRequests().get(url);
    if (!pr) throw new Error('unknown pull request');
    const known = readPullRequestStatus()[url];
    if (known && known.source === 'github' && FINAL_STATES.has(known.state)) return;
    if (known && Date.now() - (known.checkedAt || 0) < REFRESH_MIN_MS) return;
    const user = githubAccounts()[pr.owner.toLowerCase()];
    if (!user || (pausedUntil.get(user) || 0) > Date.now()) return;
    const { results } = await fetchPullRequests([pr], user);
    const now = Date.now();
    const fresh = results[url]
      ? { ...results[url], source: 'github', checkedAt: now }
      : { state: 'UNKNOWN', ci: 'unknown', source: 'unreadable', checkedAt: now };
    atomicWrite(PR_STATUS_FILE, JSON.stringify({ ...readPullRequestStatus(), [url]: fresh }, null, 2));
  });
}

function startPullRequestPoller() {
  schedulePoll();
  setInterval(schedulePoll, TICK_MS).unref();
}

module.exports = { startPullRequestPoller, readPullRequestStatus, refreshPullRequest };
