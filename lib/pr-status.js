'use strict';
const { spawn, execFile } = require('child_process');
const { CONFIG_FILE } = require('./paths');
const { readJson } = require('./fsutil');

const GH_TIMEOUT_MS = 30000;
const TOKEN_CACHE_MS = 10 * 60 * 1000;
// One query answers up to this many pull requests; GitHub still charges a single point for it.
const MAX_PER_QUERY = 100;
const NAME = /^[A-Za-z0-9_.-]+$/;

function parsePullRequestUrl(url) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url || '');
  if (!match || !NAME.test(match[1]) || !NAME.test(match[2])) return null;
  return { owner: match[1], repo: match[2], number: Number(match[3]) };
}

// The gh account that reads each owner's pull requests, from data/config.json:
// { "githubAccounts": { "<owner>": "<gh user>" } }. Owners not listed are never polled.
function githubAccounts() {
  const config = readJson(CONFIG_FILE) || {};
  const accounts = {};
  for (const [owner, user] of Object.entries(config.githubAccounts || {})) {
    if (typeof user === 'string' && user) accounts[owner.toLowerCase()] = user;
  }
  return accounts;
}

const tokens = new Map();

function tokenFor(user) {
  const cached = tokens.get(user);
  if (cached && Date.now() - cached.at < TOKEN_CACHE_MS) return Promise.resolve(cached.token);
  return new Promise((resolve) => {
    execFile('gh', ['auth', 'token', '--user', user], { encoding: 'utf8', timeout: GH_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      const token = error ? null : stdout.trim() || null;
      if (token) tokens.set(user, { token, at: Date.now() });
      resolve(token);
    });
  });
}

// The body goes through stdin: a query for many pull requests is too long for a command line.
function graphql(query, token) {
  return new Promise((resolve, reject) => {
    const child = spawn('gh', ['api', 'graphql', '--input', '-'], {
      env: { ...process.env, GH_TOKEN: token },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), GH_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(stderr || 'gh api graphql failed'));
      }
    });
    child.stdin.end(JSON.stringify({ query }));
  });
}

const RUNNING_CHECK_STATES = new Set(['IN_PROGRESS', 'PENDING', 'QUEUED', 'WAITING', 'EXPECTED']);

// 'running', 'failing', 'passing' or 'none'. GitHub's combined state reports a failure as soon as
// one check fails, even while others still run; a check still running wins here, from the counts
// of checks per state.
function ciOf(rollup) {
  const contexts = (rollup && rollup.contexts) || {};
  const counts = [...(contexts.checkRunCountsByState || []), ...(contexts.statusContextCountsByState || [])];
  if (counts.some(({ state, count }) => count > 0 && RUNNING_CHECK_STATES.has(state))) return 'running';
  const rollupState = rollup && rollup.state;
  if (rollupState === 'FAILURE' || rollupState === 'ERROR') return 'failing';
  if (rollupState === 'PENDING' || rollupState === 'EXPECTED') return 'running';
  if (rollupState === 'SUCCESS') return 'passing';
  return 'none';
}

// GitHub says CLEAN (or HAS_HOOKS) when the branch protection rules are all met, including
// required checks and approvals. The CI and review checks below also cover repositories whose
// rules do not require them. A draft is never ready.
function readyToMerge(node, ci) {
  return (
    node.state === 'OPEN' &&
    !node.isDraft &&
    ['CLEAN', 'HAS_HOOKS'].includes(node.mergeStateStatus) &&
    (ci === 'passing' || ci === 'none') &&
    !['CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(node.reviewDecision)
  );
}

// Reads every given pull request with one query per hundred, using one account's token.
// Resolves to { results: { url: { state, ci, conflicts, draft, ready } }, rateLimit: { remaining, resetAt } }; a
// pull request the account cannot see is missing from results.
async function fetchPullRequests(pullRequests, user) {
  const token = await tokenFor(user);
  if (!token) throw new Error(`gh has no token for account ${user}`);
  const results = {};
  let rateLimit = null;
  for (let start = 0; start < pullRequests.length; start += MAX_PER_QUERY) {
    const batch = pullRequests.slice(start, start + MAX_PER_QUERY);
    const fields = batch.map(
      (pr, i) =>
        `pr${i}: repository(owner: "${pr.owner}", name: "${pr.repo}") { pullRequest(number: ${pr.number}) ` +
        '{ state isDraft mergeStateStatus reviewDecision ' +
        'commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { ' +
        'checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } } } }',
    );
    const response = await graphql(`query { rateLimit { remaining resetAt } ${fields.join(' ')} }`, token);
    const data = response.data || {};
    rateLimit = data.rateLimit || rateLimit;
    batch.forEach((pr, i) => {
      const node = data[`pr${i}`] && data[`pr${i}`].pullRequest;
      if (!node) return;
      const commit = node.commits && node.commits.nodes[0] && node.commits.nodes[0].commit;
      const ci = ciOf(commit && commit.statusCheckRollup);
      const conflicts = node.mergeStateStatus === 'DIRTY';
      results[pr.url] = { state: node.state, ci, conflicts, draft: Boolean(node.isDraft), ready: readyToMerge(node, ci) };
    });
  }
  return { results, rateLimit };
}

module.exports = { parsePullRequestUrl, githubAccounts, fetchPullRequests, ciOf };
