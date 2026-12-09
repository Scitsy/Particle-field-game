'use strict';
// Runs every tests/*.test.js in one process. Works three ways:
//   node --test tests/          (Node resolves the folder to tests/index.js, which loads this file)
//   node --test tests/run.js
//   node tests/run.js           (node:test also runs and reports when started without --test)
// Each test file can also be run on its own: node --test tests/fft.test.js
const fs = require('node:fs');
const path = require('node:path');

for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).sort()) require(path.join(__dirname, f));
