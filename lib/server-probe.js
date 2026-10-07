'use strict';
const http = require('http');
const { PORT } = require('./paths');

const APP_ID = 'claude-dashboard';

// What answers on the dashboard port: 'dashboard' (this app), 'other' (a different program)
// or 'free' (nothing listening).
function probePort(port = PORT) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/health', timeout: 1500 },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 4096) body += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body).app === APP_ID ? 'dashboard' : 'other');
          } catch {
            resolve('other');
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve('other');
    });
    req.on('error', (error) => resolve(error.code === 'ECONNREFUSED' ? 'free' : 'other'));
  });
}

module.exports = { probePort, APP_ID };
