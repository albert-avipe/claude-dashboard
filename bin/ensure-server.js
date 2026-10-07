'use strict';
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, PORT } = require('../lib/paths');

function isListening() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: PORT });
    const done = (up) => {
      socket.destroy();
      resolve(up);
    };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function ensureServer() {
  if (await isListening()) return false;
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return true;
}

module.exports = { ensureServer };

if (require.main === module) {
  ensureServer().then((started) => {
    console.log(started ? `server started on port ${PORT}` : `server already running on port ${PORT}`);
  });
}
