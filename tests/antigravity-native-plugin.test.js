#!/usr/bin/env node
/**
 * EGA Native Antigravity Plugin Integration Test
 * Validates and imports EGA into a disposable HOME/USERPROFILE without touching
 * real user configuration or authentication. Skips cleanly if `agy` is absent.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ega-agy-native-'));
const loaderHome = path.join(tmpRoot, 'home');
fs.mkdirSync(loaderHome, { recursive: true });

const env = {
  PATH: process.env.PATH,
  HOME: loaderHome,
  USERPROFILE: loaderHome,
  XDG_CONFIG_HOME: path.join(loaderHome, '.config'),
  XDG_DATA_HOME: path.join(loaderHome, '.local', 'share'),
  XDG_CACHE_HOME: path.join(loaderHome, '.cache'),
  ...(process.platform === 'win32'
    ? { SystemRoot: process.env.SystemRoot, APPDATA: loaderHome, LOCALAPPDATA: loaderHome }
    : {}),
};

function agy(args) {
  return spawnSync('agy', args, { env, cwd: tmpRoot, encoding: 'utf8', timeout: 90000 });
}

try {
  const ver = agy(['--version']);
  if (ver.error?.code === 'ENOENT' || ver.status !== 0) {
    console.log(`SKIP: agy CLI not available (${ver.error?.message || ver.stderr || 'not found'}).`);
    process.exit(0);
  }

  console.log(`Testing against agy ${ver.stdout.trim()} in disposable HOME...`);

  const val = agy(['plugin', 'validate', '--strict', PLUGIN_ROOT]);
  assert.strictEqual(val.status, 0, `Strict validation failed:\n${val.stdout}\n${val.stderr}`);
  assert.match(val.stdout, /Validation passed/);

  const inst = agy(['plugin', 'install', PLUGIN_ROOT]);
  assert.strictEqual(inst.status, 0, `Plugin install failed:\n${inst.stdout}\n${inst.stderr}`);

  const listRes = agy(['plugin', 'list', '--json']);
  assert.strictEqual(listRes.status, 0, `Plugin list failed:\n${listRes.stdout}\n${listRes.stderr}`);
  const parsed = JSON.parse(listRes.stdout);
  const plugins = Array.isArray(parsed) ? parsed : (parsed.plugins || []);
  const ega = plugins.find((p) => p.name === 'ega');
  assert.ok(ega, 'Native CLI must list installed EGA plugin');

  console.log(`PASS: agy ${ver.stdout.trim()} validated (--strict) and imported EGA cleanly.`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
