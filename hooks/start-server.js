'use strict';
const { run } = require('../lib/hook-input');
const { ensureServer } = require('../bin/ensure-server');

ensureServer().then(
  () => run(() => {}),
  () => run(() => {}),
);
