#!/usr/bin/env node
/** Backward-compatible shim delegating to scripts/ega.js. */
'use strict';

const path = require('path');
const { spawnSync } = require('child_process');

const args = process.argv.slice(2);
const mapped = args[0] === 'profile' ? ['profile', ...args.slice(1), '--only', 'mcp'] : args;

const res = spawnSync(process.execPath, [path.join(__dirname, 'ega.js'), ...mapped], { stdio: 'inherit' });
process.exit(res.status === null ? 1 : res.status);
