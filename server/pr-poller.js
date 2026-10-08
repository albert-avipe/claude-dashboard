'use strict';
// Keeps data/pr-status.json up to date for every pull request on any card. Agents only list a
// conversation's PRs; their state and CI are polled here, by the server, which is the file's
// only writer.
const { PR_STATUS_FILE } = require('../lib/paths');
const { atomicWrite, readJson } = require('../lib/fsutil');
const { listStateIds, readState } = require('../lib/state');
const { readCard } = require('../lib/card');
const { parsePullRequestUrl, githubAccounts, fetchPullRequests } = require('../lib/pr-status');
const { storedPullRequestStates } = require('../lib/desktop-sessions');

const TICK_MS = 15 * 1000;
// Below this many points left in the hour, polling waits for GitHub's quota to reset.
const MIN_REMAINING = 500;
const FINAL_STATES = new Set(['MERGED', 'CLOSED']);

function readPullRequestStatus() {
  return readJson(PR_STATUS_FILE) || {};
}

// Every GitHub PR URL on a card, with its parsed parts and the desktop app's session id.
function trackedPullRequests() {
  const tracked = new Map();
  for (const id of listStateIds()) {
    const card = readCard(id);
    if (!card) continue;
    const hostSessionId = (readState(id) || {}).hostSessionId;
    for (const url of card.prs) {
      const parsed = parsePullRequestUrl(url);
      if (parsed && !tracked.has(url)) tracked.set(url, { url, ...parsed, hostSessionId });
    }
  }
  return tracked;
}

const pausedUntil = new Map();
let running = false;

async function pollOnce() {
  if (running) return;
  running = true;
  try {
    const tracked = trackedPullRequests();
    const statuses = readPullRequestStatus();
    const accounts = githubAccounts();
    const next = {};
    for (const url of tracked.keys()) if (statuses[url]) next[url] = statuses[url];

    const byAccount = new Map();
    for (const pr of tracked.values()) {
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
  } catch {
  } finally {
    running = false;
  }
}

function startPullRequestPoller() {
  pollOnce();
  setInterval(pollOnce, TICK_MS).unref();
}

module.exports = { startPullRequestPoller, readPullRequestStatus };
