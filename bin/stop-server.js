#!/usr/bin/env node
'use strict';
const http = require('http');
const { PORT } = require('../lib/paths');
const { probePort } = require('../lib/server-probe');

function requestShutdown() {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        method: 'POST',
        path: '/api/shutdown',
        headers: { 'Content-Type': 'application/json' },
        timeout: 2000,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode === 200));
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end('{}');
  });
}

// Resolves to 'stopped', 'not-running' or 'port-busy'. Only ever asks the dashboard itself to
// shut down; another program on the port is left alone.
async function stopServer() {
  const state = await probePort();
  if (state === 'free') return 'not-running';
  if (state === 'other') return 'port-busy';
  return (await requestShutdown()) ? 'stopped' : 'not-running';
}

module.exports = { stopServer };

if (require.main === module) {
  stopServer().then((result) => {
    const messages = {
      stopped: `server on port ${PORT} stopped`,
      'not-running': `no dashboard server running on port ${PORT}`,
      'port-busy': `port ${PORT} is used by another program, not by the dashboard; nothing stopped`,
    };
    console.log(messages[result]);
  });
}
