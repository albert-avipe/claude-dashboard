#!/usr/bin/env node
'use strict';
const http = require('http');
const { PORT } = require('../lib/paths');

function stopServer() {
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

module.exports = { stopServer };

if (require.main === module) {
  stopServer().then((stopped) => {
    console.log(stopped ? `server on port ${PORT} stopped` : `no server running on port ${PORT}`);
  });
}
