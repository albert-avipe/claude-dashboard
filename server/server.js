'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { ROOT, PORT } = require('../lib/paths');
const { buildBoard, saveColumns, saveGroupName, saveTitle, saveNotes, markSeen, markUnseen, getNotes, getHistory } = require('./board');
const { APP_ID } = require('../lib/server-probe');
const { startPullRequestPoller, refreshPullRequest } = require('./pr-poller');
const { startArchiveWatcher } = require('./archive-watcher');

const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_BODY = 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; " +
  "connect-src 'self'; frame-ancestors 'none'";

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value));
}

function hostAllowed(req) {
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  return host === '127.0.0.1' || host === 'localhost';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(res, urlPath) {
  const relative = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'forbidden' });
  fs.readFile(file, (error, data) => {
    if (error) return sendJson(res, 404, { error: 'not found' });
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

async function handle(req, res) {
  if (!hostAllowed(req)) return sendJson(res, 403, { error: 'forbidden host' });
  const { pathname } = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && pathname === '/api/health') return sendJson(res, 200, { app: APP_ID });
  if (req.method === 'GET' && pathname === '/api/board') return sendJson(res, 200, buildBoard());
  if (req.method === 'GET' && pathname === '/api/history') return sendJson(res, 200, getHistory());

  const notesMatch = /^\/api\/notes\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (req.method === 'GET' && notesMatch) {
    const notes = getNotes(notesMatch[1]);
    return notes ? sendJson(res, 200, notes) : sendJson(res, 404, { error: 'no card' });
  }

  if (req.method === 'POST' && pathname === '/api/shutdown') {
    if (!String(req.headers['content-type'] || '').includes('application/json')) {
      return sendJson(res, 415, { error: 'json required' });
    }
    sendJson(res, 200, { ok: true });
    server.close();
    setTimeout(() => process.exit(0), 100);
    return undefined;
  }

  const writes = {
    '/api/board': (payload) => saveColumns(payload.columns, payload.groups),
    '/api/group-name': (payload) => saveGroupName(payload.id, payload.name),
    '/api/title': (payload) => saveTitle(payload.id, payload.title),
    '/api/notes': (payload) => saveNotes(payload.id, payload.notes),
    '/api/seen': (payload) => markSeen(payload.id),
    '/api/unseen': (payload) => markUnseen(payload.id),
    '/api/pr-refresh': (payload) => refreshPullRequest(payload.url),
  };
  if (req.method === 'POST' && writes[pathname]) {
    if (!String(req.headers['content-type'] || '').includes('application/json')) {
      return sendJson(res, 415, { error: 'json required' });
    }
    try {
      await writes[pathname](JSON.parse(await readBody(req)));
      return sendJson(res, 200, { ok: true });
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  if (req.method === 'GET') return serveStatic(res, pathname);
  return sendJson(res, 405, { error: 'method not allowed' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => sendJson(res, 500, { error: error.message }));
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') process.exit(0);
  throw error;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Claude Dashboard on http://127.0.0.1:${PORT}`);
  startPullRequestPoller();
  startArchiveWatcher();
});
