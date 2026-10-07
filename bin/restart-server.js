#!/usr/bin/env node
'use strict';
const { PORT } = require('../lib/paths');
const { stopServer } = require('./stop-server');
const { ensureServer } = require('./ensure-server');

async function main() {
  await stopServer();
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await ensureServer()) {
      console.log(`server restarted on port ${PORT}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  console.log(`port ${PORT} is still busy; server not restarted`);
  process.exitCode = 1;
}

main();
