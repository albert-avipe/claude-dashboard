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
const MAX_CHECKS = 100;
// Pages of checks read for one commit before falling back to GitHub's combined state.
const MAX_CHECK_PAGES = 5;
const CHECK_FIELDS =
  'nodes { __typename ... on CheckRun { name status conclusion startedAt ' +
  'checkSuite { app { slug } workflowRun { event workflow { name } } } } ' +
  '... on StatusContext { context state } }';
const RUNNING_STATUSES = new Set(['QUEUED', 'IN_PROGRESS', 'PENDING', 'WAITING', 'REQUESTED']);
const FAILED_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'CANCELLED', 'STALE']);

// The latest run of each check, as the pull request's page lists them. A run cancelled because a
// newer one replaced it (a workflow re-triggered by an edit to the pull request) still makes
// GitHub's combined state FAILURE, though the page shows the check green.
function latestRuns(nodes) {
  const latest = new Map();
  for (const node of nodes) {
    if (!node || node.__typename !== 'CheckRun') continue;
    const suite = node.checkSuite || {};
    const run = suite.workflowRun || {};
    const key = [suite.app && suite.app.slug, run.workflow && run.workflow.name, run.event, node.name].join('|');
    // A run that has not started yet is the newest of its check.
    const startedAt = node.startedAt || '9999';
    const known = latest.get(key);
    if (!known || startedAt > known.startedAt) latest.set(key, { ...node, startedAt });
  }
  return [...latest.values()];
}

function ciOfChecks(nodes) {
  const runs = latestRuns(nodes);
  const statuses = nodes.filter((node) => node && node.__typename === 'StatusContext');
  if (!runs.length && !statuses.length) return 'none';
  if (runs.some((run) => RUNNING_STATUSES.has(run.status)) || statuses.some((s) => ['PENDING', 'EXPECTED'].includes(s.state))) {
    return 'running';
  }
  if (runs.some((run) => FAILED_CONCLUSIONS.has(run.conclusion)) || statuses.some((s) => ['FAILURE', 'ERROR'].includes(s.state))) {
    return 'failing';
  }
  return 'passing';
}

// 'running', 'failing', 'passing' or 'none', from the latest run of each check: a check still
// running wins over one that failed. A commit whose checks could not all be read falls back to
// GitHub's combined state, with the counts of checks per state for the ones still running.
function ciOf(rollup) {
  const contexts = (rollup && rollup.contexts) || {};
  if (Array.isArray(contexts.nodes) && !(contexts.pageInfo && contexts.pageInfo.hasNextPage)) {
    return ciOfChecks(contexts.nodes);
  }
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
        `commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: ${MAX_CHECKS}) { ` +
        'pageInfo { hasNextPage endCursor } checkRunCountsByState { state count } ' +
        `statusContextCountsByState { state count } ${CHECK_FIELDS} } } } } } } }`,
    );
    const response = await graphql(`query { rateLimit { remaining resetAt } ${fields.join(' ')} }`, token);
    const data = response.data || {};
    rateLimit = data.rateLimit || rateLimit;
    for (const [i, pr] of batch.entries()) {
      const node = data[`pr${i}`] && data[`pr${i}`].pullRequest;
      if (!node) continue;
      const commit = node.commits && node.commits.nodes[0] && node.commits.nodes[0].commit;
      const rollup = commit && commit.statusCheckRollup;
      if (rollup && rollup.contexts) await readRemainingChecks(pr, rollup.contexts, token);
      const ci = ciOf(rollup);
      const conflicts = node.mergeStateStatus === 'DIRTY';
      results[pr.url] = { state: node.state, ci, conflicts, draft: Boolean(node.isDraft), ready: readyToMerge(node, ci) };
    }
  }
  return { results, rateLimit };
}

// Appends the checks past the first page to contexts, a page per query. Stops after a few pages or
// at an error, leaving hasNextPage set so ciOf falls back to GitHub's combined state.
async function readRemainingChecks(pr, contexts, token) {
  for (let page = 1; page < MAX_CHECK_PAGES && contexts.pageInfo && contexts.pageInfo.hasNextPage; page++) {
    let next;
    try {
      const response = await graphql(
        `query { repository(owner: "${pr.owner}", name: "${pr.repo}") { pullRequest(number: ${pr.number}) { ` +
          `commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: ${MAX_CHECKS}, ` +
          `after: ${JSON.stringify(contexts.pageInfo.endCursor)}) { pageInfo { hasNextPage endCursor } ${CHECK_FIELDS} } } } } } } } }`,
        token,
      );
      const repository = response.data && response.data.repository;
      const commit = repository && repository.pullRequest && repository.pullRequest.commits.nodes[0];
      next = commit && commit.commit.statusCheckRollup && commit.commit.statusCheckRollup.contexts;
    } catch {
      return;
    }
    if (!next || !Array.isArray(next.nodes)) return;
    contexts.nodes.push(...next.nodes);
    contexts.pageInfo = next.pageInfo;
  }
}

module.exports = { parsePullRequestUrl, githubAccounts, fetchPullRequests, ciOf };
