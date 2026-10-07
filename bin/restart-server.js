#!/usr/bin/env node
'use strict';
const { PORT } = require('../lib/paths');
const { probePort } = require('../lib/server-probe');
const { stopServer } = require('./stop-server');
const { ensureServer, portBusyMessage } = require('./ensure-server');

async function main() {
  if ((await stopServer()) === 'stopped') {
    for (let attempt = 0; attempt < 20 && (await probePort()) !== 'free'; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  const result = await ensureServer();
  if (result === 'started' || result === 'running') {
    console.log(`server restarted on http://127.0.0.1:${PORT}`);
    return;
  }
  console.log(
    result === 'port-busy' ? portBusyMessage() : `server did not start on port ${PORT}; run "npm run serve" to see why`,
  );
  process.exitCode = 1;
}

main();
