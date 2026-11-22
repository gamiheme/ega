#!/usr/bin/env node
/**
 * EGA Unified CLI (Everything Gemini and Antigravity)
 * Manages Skills, Subagents, MCP Servers, and Lifecycle Hooks from one command:
 *   status | budget | detect | profile | enable | disable | install | repair | doctor | rollback
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const PROFILES_PATH = path.join(PLUGIN_ROOT, 'config', 'ega-profiles.json');
const REGISTRY_PATH = path.join(PLUGIN_ROOT, 'config', 'mcp-registry.json');
const HOOKS_PATH = path.join(PLUGIN_ROOT, 'hooks.json');
const PLUGIN_MCP_PATH = path.join(PLUGIN_ROOT, 'mcp_config.json');
const USER_MCP_PATH = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
const RUNTIME_ROOT = path.join(os.homedir(), '.gemini', 'ega-mcp-runtime');

const ACTIVE_SKILLS = path.join(PLUGIN_ROOT, 'skills');
const ACTIVE_AGENTS = path.join(PLUGIN_ROOT, 'agents');
const CATALOG_SKILLS = path.join(PLUGIN_ROOT, 'catalog', 'skills');
const CATALOG_AGENTS = path.join(PLUGIN_ROOT, 'catalog', 'agents');
const ALWAYS_ACTIVE_SKILLS = new Set(['ega']);
const TOKEN_BUDGET = 20000;
const DEFAULT_PROBE_TIMEOUT_MS = 6000;

/** Load JSON safely, returning fallback when missing or empty. */
function readJsonSafe(filePath, fallback = {}) {
  if (!fs.existsSync(filePath)) return fallback;
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  return raw ? JSON.parse(raw) : fallback;
}

/** Write JSON atomically with a .bak snapshot. */
function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) fs.copyFileSync(filePath, `${filePath}.bak`);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

/** Move a file or directory across active/catalog folders, handling Windows EPERM locks. */
function moveSafe(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.renameSync(src, dst);
  } catch (err) {
    if (err.code !== 'EPERM' && err.code !== 'EBUSY' && err.code !== 'EXDEV') throw err;
    fs.cpSync(src, dst, { recursive: true, force: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

function listSkillDirs(rootDir) {
  if (!fs.existsSync(rootDir)) return [];
  return fs.readdirSync(rootDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(rootDir, d.name, 'SKILL.md')))
    .map((d) => d.name);
}

function listAgentNames(rootDir) {
  if (!fs.existsSync(rootDir)) return [];
  return fs.readdirSync(rootDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.md'))
    .map((d) => d.name.slice(0, -3));
}

function estimateFrontmatterTokens(mdPath) {
  const text = fs.readFileSync(mdPath, 'utf8');
  let fm = '';
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3);
    if (end !== -1) fm = text.slice(0, end + 4);
  }
  return Math.ceil(Buffer.byteLength(fm || text.slice(0, 400), 'utf8') / 3.4) + 16;
}

function computeBudget() {
  const activeSkills = listSkillDirs(ACTIVE_SKILLS);
  const activeAgents = listAgentNames(ACTIVE_AGENTS);
  const skillTokens = activeSkills.reduce((s, n) => s + estimateFrontmatterTokens(path.join(ACTIVE_SKILLS, n, 'SKILL.md')), 0);
  const agentTokens = activeAgents.reduce((s, n) => s + estimateFrontmatterTokens(path.join(ACTIVE_AGENTS, `${n}.md`)), 0);
  const estimatedTotal = skillTokens + agentTokens;
  return {
    activeSkills: activeSkills.length,
    catalogSkills: listSkillDirs(CATALOG_SKILLS).length,
    activeAgents: activeAgents.length,
    catalogAgents: listAgentNames(CATALOG_AGENTS).length,
    skillTokens,
    agentTokens,
    estimatedTotal,
    budget: TOKEN_BUDGET,
    pct: Number(((estimatedTotal / TOKEN_BUDGET) * 100).toFixed(1)),
  };
}

function moveSkill(name, toActive) {
  const src = path.join(toActive ? CATALOG_SKILLS : ACTIVE_SKILLS, name);
  const dst = path.join(toActive ? ACTIVE_SKILLS : CATALOG_SKILLS, name);
  if (!fs.existsSync(src)) return false;
  moveSafe(src, dst);
  return true;
}

function moveAgent(name, toActive) {
  const file = `${name}.md`;
  const src = path.join(toActive ? CATALOG_AGENTS : ACTIVE_AGENTS, file);
  const dst = path.join(toActive ? ACTIVE_AGENTS : CATALOG_AGENTS, file);
  if (!fs.existsSync(src)) return false;
  moveSafe(src, dst);
  return true;
}

function detectWorkspaceStacks(cwd) {
  const detected = new Set(['core-workflow', 'core-plus']);
  if (!fs.existsSync(cwd)) return [...detected];
  const has = (f) => fs.existsSync(path.join(cwd, f));
  const entries = fs.readdirSync(cwd);
  if (has('package.json') || has('tsconfig.json') || has('vite.config.js') || has('vite.config.ts')) detected.add('web');
  if (has('composer.json') || has('artisan')) detected.add('php-laravel');
  if (has('pyproject.toml') || has('requirements.txt') || has('manage.py')) detected.add('python');
  if (has('go.mod')) detected.add('go');
  if (has('Cargo.toml')) detected.add('rust');
  if (has('pom.xml') || has('build.gradle') || has('build.gradle.kts')) detected.add('java-kotlin');
  if (entries.some((e) => e.endsWith('.csproj') || e.endsWith('.sln'))) detected.add('dotnet');
  if (has('pubspec.yaml') || has('Package.swift')) detected.add('mobile');
  if (has('Dockerfile') || has('docker-compose.yml') || has('docker-compose.yaml')) detected.add('devops');
  if (has('prisma') || has('database') || has('migrations')) detected.add('database');
  return [...detected];
}

function loadMergedEnv() {
  const merged = { ...process.env };
  for (const envFile of [path.join(PLUGIN_ROOT, '.env'), path.join(process.cwd(), '.env')]) {
    if (!fs.existsSync(envFile)) continue;
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq <= 0) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!merged[k]) merged[k] = v;
    }
  }
  return merged;
}

function hasBinary(binName) {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  return spawnSync(cmd, [binName], { stdio: 'ignore', windowsHide: true }).status === 0;
}

function checkPreflight(entry, envMap) {
  const missingBins = (entry.requires?.binaries || []).filter((b) => !hasBinary(b));
  const missingEnv = (entry.requires?.env || []).filter((k) => !envMap[k]);
  const spec = entry.spec || {};
  const invalidArgs = spec.command === 'node' && (!Array.isArray(spec.args) || spec.args.length === 0);
  const reasons = [];
  if (missingBins.length) reasons.push(`missing binary: ${missingBins.join(', ')}`);
  if (missingEnv.length) reasons.push(`missing env: ${missingEnv.join(', ')}`);
  if (invalidArgs) reasons.push('node server has empty args');
  return { ready: reasons.length === 0, reasons };
}

function resolveSpecPlaceholders(spec, envMap) {
  const clone = JSON.parse(JSON.stringify(spec));
  const vars = { PLUGIN_ROOT: PLUGIN_ROOT.replace(/\\/g, '/'), ...envMap };
  if (Array.isArray(clone.args)) {
    clone.args = clone.args.map((a) => a.replace(/\$\{([A-Z0-9_]+)\}/g, (_, k) => vars[k] || `\${${k}}`));
  }
  return clone;
}

function extractNpxSpec(spec) {
  if (!spec || spec.command !== 'npx' || !Array.isArray(spec.args)) return null;
  const args = spec.args.filter((a) => a !== '-y');
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-p' && args[i + 1]) return { pkg: args[i + 1], trailingArgs: args.slice(i + 3) };
    if (!args[i].startsWith('-')) return { pkg: args[i], trailingArgs: args.slice(i + 1) };
  }
  return null;
}

function resolveRuntimeEntry(runtimeDir, pkgSpec) {
  const pkgName = pkgSpec.startsWith('@') ? `@${pkgSpec.slice(1).split('@')[0]}` : pkgSpec.split('@')[0];
  const pkgJsonPath = path.join(runtimeDir, 'node_modules', pkgName, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) return null;
  const pkgJson = readJsonSafe(pkgJsonPath);
  const binRel = typeof pkgJson.bin === 'string'
    ? pkgJson.bin
    : (pkgJson.bin && Object.values(pkgJson.bin)[0]) || pkgJson.main;
  if (!binRel) return null;
  const abs = path.resolve(path.dirname(pkgJsonPath), binRel);
  return fs.existsSync(abs) ? abs : null;
}

function resolveIsolatedSpec(name, baseSpec, envMap) {
  const resolved = resolveSpecPlaceholders(baseSpec, envMap);
  const runtimeDir = path.join(RUNTIME_ROOT, name);
  const runtimeNm = path.join(runtimeDir, 'node_modules');
  const npxInfo = extractNpxSpec(resolved);
  if (!npxInfo) {
    if (fs.existsSync(runtimeNm)) {
      return { ...resolved, env: { ...(resolved.env || {}), NODE_PATH: runtimeNm } };
    }
    return resolved;
  }
  if (!fs.existsSync(runtimeDir)) return resolved;
  const entry = resolveRuntimeEntry(runtimeDir, npxInfo.pkg);
  return entry ? { ...resolved, command: process.execPath, args: [entry, ...npxInfo.trailingArgs] } : resolved;
}

function applySkillsProfile(profilesCfg, profileName, flags) {
  const allSkills = new Set([...listSkillDirs(ACTIVE_SKILLS), ...listSkillDirs(CATALOG_SKILLS)]);
  const allAgents = new Set([...listAgentNames(ACTIVE_AGENTS), ...listAgentNames(CATALOG_AGENTS)]);
  let targetSkills;
  let targetAgents;

  if (profileName === 'full') {
    targetSkills = allSkills;
    targetAgents = allAgents;
  } else {
    const stackNames = profileName === 'auto'
      ? detectWorkspaceStacks(flags.cwd || process.cwd())
      : [...((profilesCfg.profiles[profileName] || {}).stacks || [])];
    if (!stackNames.length && profileName !== 'auto') {
      throw new Error(`Unknown profile "${profileName}". Available: ${Object.keys(profilesCfg.profiles).join(', ')}, auto`);
    }
    if (flags.with) {
      for (const item of flags.with.split(',').map((s) => s.trim()).filter(Boolean)) {
        if (profilesCfg.stacks[item]) stackNames.push(item);
      }
    }
    targetSkills = new Set(ALWAYS_ACTIVE_SKILLS);
    targetAgents = new Set();
    for (const sName of stackNames) {
      const st = profilesCfg.stacks[sName];
      if (!st) continue;
      for (const sk of st.skills || []) if (allSkills.has(sk)) targetSkills.add(sk);
      for (const ag of st.agents || []) if (allAgents.has(ag)) targetAgents.add(ag);
    }
    if (flags.with) {
      for (const item of flags.with.split(',').map((s) => s.trim()).filter(Boolean)) {
        if (allSkills.has(item)) targetSkills.add(item);
        if (allAgents.has(item)) targetAgents.add(item);
      }
    }
    if (flags.without) {
      for (const item of flags.without.split(',').map((s) => s.trim()).filter(Boolean)) {
        const st = profilesCfg.stacks[item];
        if (st) {
          for (const sk of st.skills || []) targetSkills.delete(sk);
          for (const ag of st.agents || []) targetAgents.delete(ag);
        }
        targetSkills.delete(item);
        targetAgents.delete(item);
      }
    }
    for (const req of ALWAYS_ACTIVE_SKILLS) if (allSkills.has(req)) targetSkills.add(req);
  }

  for (const s of listSkillDirs(ACTIVE_SKILLS)) if (!targetSkills.has(s)) moveSkill(s, false);
  for (const s of targetSkills) moveSkill(s, true);
  for (const a of listAgentNames(ACTIVE_AGENTS)) if (!targetAgents.has(a)) moveAgent(a, false);
  for (const a of targetAgents) moveAgent(a, true);
}

function applyMcpProfile(registry, profileName, flags) {
  const scope = flags.scope || 'plugin';
  const targetPath = scope === 'user' ? USER_MCP_PATH : PLUGIN_MCP_PATH;
  const envMap = loadMergedEnv();
  const current = readJsonSafe(targetPath, { mcpServers: {} });
  const mcpProf = profileName === 'auto'
    ? 'auto-ready'
    : (registry.profiles[profileName] ? profileName : 'standard');

  let selected;
  if (mcpProf === 'auto-ready') {
    selected = Object.entries(registry.servers)
      .filter(([, entry]) => checkPreflight(entry, envMap).ready)
      .map(([name]) => name);
  } else {
    selected = (registry.profiles[mcpProf]?.servers || []).filter((name) => {
      const pre = checkPreflight(registry.servers[name], envMap);
      if (!pre.ready && !flags.force) {
        console.warn(`Skipping MCP "${name}" (${pre.reasons.join('; ')})`);
        return false;
      }
      return true;
    });
  }

  const preserved = scope === 'user'
    ? Object.fromEntries(Object.entries(current.mcpServers || {}).filter(([k]) => !registry.servers[k]))
    : {};
  const nextServers = { ...preserved };
  for (const name of selected) {
    nextServers[name] = { ...resolveIsolatedSpec(name, registry.servers[name].spec, envMap), disabled: false };
  }
  writeJsonAtomic(targetPath, { ...current, mcpServers: nextServers });
  return selected.length;
}

/** Unified status dashboard across Skills/Agents budget, MCP servers, and Hooks. */
function cmdStatus(profilesCfg, registry, flags) {
  const envMap = loadMergedEnv();
  const budget = computeBudget();
  const pluginMcp = readJsonSafe(PLUGIN_MCP_PATH, { mcpServers: {} }).mcpServers || {};
  const userMcp = readJsonSafe(USER_MCP_PATH, { mcpServers: {} }).mcpServers || {};
  const hooksCfg = readJsonSafe(HOOKS_PATH, {});

  const mcpRows = Object.entries(registry.servers).map(([name, entry]) => {
    const inPlugin = Boolean(pluginMcp[name]);
    const inUser = Boolean(userMcp[name]);
    const pre = checkPreflight(entry, envMap);
    const state = (inPlugin || inUser) ? (pre.ready ? 'ACTIVE' : 'ACTIVE_WARN') : (pre.ready ? 'READY' : 'BLOCKED');
    const scope = [inPlugin ? 'plugin' : '', inUser ? 'user' : ''].filter(Boolean).join(',') || '-';
    return { name, category: entry.category, state, scope, reasons: pre.reasons };
  });

  const hookRows = Object.entries(hooksCfg).map(([name, def]) => ({ name, enabled: Boolean(def.enabled) }));

  if (flags.json) {
    console.log(JSON.stringify({ budget, profiles: Object.keys(profilesCfg.profiles), mcp: mcpRows, hooks: hookRows }, null, 2));
    return;
  }

  console.log(`\nEGA Unified Status`);
  console.log(`  Skills & Agents: ${budget.activeSkills} skills (${budget.skillTokens} tok) + ${budget.activeAgents} agents (${budget.agentTokens} tok) = ~${budget.estimatedTotal} / ${budget.budget} (${budget.pct}%)`);
  console.log(`  Cataloged:       ${budget.catalogSkills} skills, ${budget.catalogAgents} agents (0 token cost)`);
  console.log(`  Hooks:           ${hookRows.filter((h) => h.enabled).length} enabled / ${hookRows.length} total`);
  console.log(`  MCP Servers:     ${mcpRows.filter((m) => m.state === 'ACTIVE').length} active, ${mcpRows.filter((m) => m.state === 'READY').length} ready, ${mcpRows.filter((m) => m.state === 'BLOCKED').length} blocked\n`);
  console.log('MCP Registry:');
  for (const r of mcpRows) {
    const detail = r.reasons.length ? ` (${r.reasons.join('; ')})` : '';
    console.log(`  ${r.state.padEnd(11)} ${r.name.padEnd(28)} [${r.category.padEnd(9)}] scope=${r.scope}${detail}`);
  }
  console.log('\nHooks:');
  for (const h of hookRows) {
    console.log(`  ${(h.enabled ? 'ENABLED' : 'OPT-IN').padEnd(8)} ${h.name}`);
  }
  console.log('');
}

/** Smart auto-routing enable/disable across skills, subagents, MCP servers, and hooks. */
function cmdToggle(profilesCfg, registry, names, enable, flags) {
  if (!names.length) throw new Error('Specify at least one skill, agent, MCP server, or hook name.');
  const envMap = loadMergedEnv();
  const hooksCfg = readJsonSafe(HOOKS_PATH, {});
  const mcpScope = flags.scope || 'user';
  const mcpPath = mcpScope === 'plugin' ? PLUGIN_MCP_PATH : USER_MCP_PATH;
  const mcpCfg = readJsonSafe(mcpPath, { mcpServers: {} });
  let mcpChanged = false;
  let hooksChanged = false;

  for (const name of names) {
    if (registry.servers[name]) {
      mcpCfg.mcpServers = { ...(mcpCfg.mcpServers || {}) };
      if (enable) {
        const pre = checkPreflight(registry.servers[name], envMap);
        if (!pre.ready && !flags.force) throw new Error(`MCP preflight failed for "${name}": ${pre.reasons.join('; ')}`);
        mcpCfg.mcpServers[name] = { ...resolveIsolatedSpec(name, registry.servers[name].spec, envMap), ...(flags.eager ? { tools: { eager: true } } : {}), disabled: false };
        console.log(`MCP "${name}" enabled in ${mcpScope} scope.`);
      } else {
        delete mcpCfg.mcpServers[name];
        console.log(`MCP "${name}" removed from ${mcpScope} scope.`);
      }
      mcpChanged = true;
      continue;
    }

    if (hooksCfg[name]) {
      hooksCfg[name] = { ...hooksCfg[name], enabled: enable };
      hooksChanged = true;
      console.log(`Hook "${name}" ${enable ? 'enabled' : 'disabled'}.`);
      continue;
    }

    if (!enable && ALWAYS_ACTIVE_SKILLS.has(name)) {
      console.warn(`Skipping "${name}" (required EGA skill).`);
      continue;
    }
    if (moveSkill(name, enable) || moveAgent(name, enable)) {
      console.log(`${enable ? 'Enabled' : 'Disabled'} "${name}".`);
    } else {
      console.log(`"${name}" already ${enable ? 'active' : 'inactive'} or not found.`);
    }
  }

  if (mcpChanged) writeJsonAtomic(mcpPath, mcpCfg);
  if (hooksChanged) writeJsonAtomic(HOOKS_PATH, hooksCfg);
}

function probeHttpServer(name, urlStr, timeoutMs) {
  return new Promise((resolve) => {
    const client = urlStr.startsWith('https:') ? https : http;
    const req = client.request(urlStr, { method: 'HEAD', timeout: timeoutMs }, (res) => {
      res.resume();
      resolve({ name, ok: res.statusCode < 500, detail: `HTTP ${res.statusCode}` });
    });
    req.on('timeout', () => { req.destroy(); resolve({ name, ok: false, detail: `timeout (${timeoutMs}ms)` }); });
    req.on('error', (err) => resolve({ name, ok: false, detail: err.message }));
    req.end();
  });
}

function probeStdioServer(name, spec, timeoutMs) {
  return new Promise((resolve) => {
    if (!spec.command || (spec.command === 'node' && (!spec.args || !spec.args.length))) {
      resolve({ name, ok: false, detail: 'invalid command/empty args' });
      return;
    }
    const needsCmd = process.platform === 'win32' && ['npx', 'uvx'].includes(spec.command);
    const child = spawn(needsCmd ? 'cmd.exe' : spec.command, needsCmd ? ['/d', '/s', '/c', spec.command, ...(spec.args || [])] : (spec.args || []), {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(spec.env || {}) },
      windowsHide: true,
    });
    let settled = false;
    let buf = '';
    let errBuf = '';
    const finish = (ok, detail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (process.platform === 'win32' && child.pid) {
          spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        } else {
          child.kill();
        }
      } catch (_) {}
      resolve({ name, ok, detail });
    };
    const timer = setTimeout(() => finish(false, `handshake timeout (${timeoutMs}ms)${errBuf ? `: ${errBuf.trim().slice(0, 120)}` : ''}`), timeoutMs);
    child.on('error', (err) => finish(false, err.message));
    child.on('exit', (code) => { if (!settled) finish(false, `exited early (code ${code})`); });
    child.stderr.on('data', (chunk) => { errBuf += chunk.toString('utf8'); });
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (buf.includes('"result"') || buf.includes('"protocolVersion"')) finish(true, 'initialize OK');
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'ega-doctor', version: '1.0.0' } } })}\n`);
  });
}

async function cmdInstall(registry, names, flags, { clean = false } = {}) {
  if (!names.length) throw new Error('Specify at least one npx MCP server name.');
  const scope = flags.scope || 'user';
  const timeoutMs = Number(flags.timeout || 15000);
  const envMap = loadMergedEnv();
  const npmBin = process.platform === 'win32' ? 'cmd.exe' : 'npm';

  for (const name of names) {
    const entry = registry.servers[name];
    if (!entry) throw new Error(`Unknown MCP server: ${name}`);
    const npxInfo = extractNpxSpec(entry.spec);
    const runtimePkgs = entry.runtimePackages || (npxInfo ? [npxInfo.pkg] : null);
    if (!runtimePkgs || !runtimePkgs.length) throw new Error(`"${name}" needs no package install; use "enable ${name}".`);
    const runtimeDir = path.join(RUNTIME_ROOT, name);
    if (clean && fs.existsSync(runtimeDir)) fs.rmSync(runtimeDir, { recursive: true, force: true });
    fs.mkdirSync(runtimeDir, { recursive: true });
    if (!fs.existsSync(path.join(runtimeDir, 'package.json'))) {
      fs.writeFileSync(path.join(runtimeDir, 'package.json'), JSON.stringify({ name: `ega-runtime-${name}`, private: true }, null, 2));
    }
    const npmArgs = process.platform === 'win32'
      ? ['/d', '/s', '/c', 'npm', 'install', '--no-audit', '--no-fund', ...runtimePkgs]
      : ['install', '--no-audit', '--no-fund', ...runtimePkgs];
    const res = spawnSync(npmBin, npmArgs, { cwd: runtimeDir, stdio: 'inherit', windowsHide: true });
    if (res.status !== 0) throw new Error(`npm install failed for "${name}" (exit ${res.status})`);
    const spec = resolveIsolatedSpec(name, entry.spec, envMap);
    const probe = await probeStdioServer(name, spec, timeoutMs);
    if (!probe.ok) throw new Error(`Handshake probe failed for "${name}": ${probe.detail}`);
    console.log(`  [PASS] ${name}: ${probe.detail}`);
    const pre = checkPreflight(entry, envMap);
    if (pre.ready || flags.force) {
      const targetPath = scope === 'plugin' ? PLUGIN_MCP_PATH : USER_MCP_PATH;
      const cur = readJsonSafe(targetPath, { mcpServers: {} });
      writeJsonAtomic(targetPath, { ...cur, mcpServers: { ...(cur.mcpServers || {}), [name]: { ...spec, ...(flags.eager ? { tools: { eager: true } } : {}), disabled: false } } });
      console.log(`Activated "${name}" (direct node) in ${scope} scope.`);
    }
  }
}

async function cmdDoctor(flags) {
  const b = computeBudget();
  console.log(`\n[1/3] Token Budget: ~${b.estimatedTotal} / ${b.budget} (${b.pct}%) [${b.estimatedTotal <= b.budget ? 'PASS' : 'WARN'}]`);

  const timeoutMs = Number(flags.timeout || DEFAULT_PROBE_TIMEOUT_MS);
  const targets = [];
  for (const [scope, fp] of [['plugin', PLUGIN_MCP_PATH], ['user', USER_MCP_PATH]]) {
    if (flags.scope && flags.scope !== 'all' && flags.scope !== scope) continue;
    const cfg = readJsonSafe(fp, { mcpServers: {} });
    for (const [n, s] of Object.entries(cfg.mcpServers || {})) targets.push({ scope, name: n, spec: s });
  }
  console.log(`[2/3] Probing ${targets.length} active MCP server(s) (timeout=${timeoutMs}ms)...`);
  let failures = 0;
  for (const t of targets) {
    const res = t.spec.url ? await probeHttpServer(t.name, t.spec.url, timeoutMs) : await probeStdioServer(t.name, t.spec, timeoutMs);
    if (!res.ok) failures += 1;
    console.log(`  [${res.ok ? 'PASS' : 'FAIL'}] (${t.scope}) ${res.name.padEnd(24)} ${res.detail}`);
  }

  console.log(`[3/3] Hook Bridge Check...`);
  const bridge = spawnSync(process.execPath, [path.join(__dirname, 'hooks', 'antigravity-hook-bridge.js'), '--mode', 'pre-invocation', '--hook', 'pre:context-gate'], {
    cwd: PLUGIN_ROOT,
    input: JSON.stringify({ conversationId: 'doctor' }),
    encoding: 'utf8',
    timeout: 5000,
  });
  const bridgeOk = bridge.status === 0 && bridge.stdout.includes('"decision"');
  console.log(`  [${bridgeOk ? 'PASS' : 'FAIL'}] antigravity-hook-bridge.js`);
  if (!bridgeOk) failures += 1;

  console.log(`\nDoctor summary: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} failure(s)`}.\n`);
  if (failures > 0) process.exitCode = 1;
}

function cmdRollback(target, flags) {
  const fp = target === 'hooks' ? HOOKS_PATH : (flags.scope === 'user' ? USER_MCP_PATH : PLUGIN_MCP_PATH);
  const bak = `${fp}.bak`;
  if (!fs.existsSync(bak)) throw new Error(`No backup found at ${bak}`);
  fs.copyFileSync(bak, fp);
  console.log(`Restored ${fp} from ${bak}.`);
}

function cmdDashboard(positionals, flags) {
  const port = positionals[0] || '3456';
  if (flags.gui) {
    const py = process.platform === 'win32' ? 'python' : 'python3';
    const guiPath = path.join(PLUGIN_ROOT, 'ega_dashboard.py');
    const res = spawnSync(py, [guiPath], { cwd: PLUGIN_ROOT, stdio: 'inherit' });
    if (res.status === 0) return;
    console.warn('Tkinter GUI unavailable; falling back to browser dashboard...');
  }
  const webPath = path.join(PLUGIN_ROOT, 'scripts', 'dashboard-web.js');
  const child = spawn(process.execPath, [webPath, port], { cwd: PLUGIN_ROOT, stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code || 0));
}

function cmdWorkspace(targetDir, flags) {
  const destRoot = path.resolve(targetDir || process.cwd(), '.agents');
  const skills = listSkillDirs(ACTIVE_SKILLS);
  const agents = listAgentNames(ACTIVE_AGENTS);
  const rulesDir = path.join(PLUGIN_ROOT, 'rules');
  const rules = fs.existsSync(rulesDir) ? fs.readdirSync(rulesDir).filter((f) => f.endsWith('.md')) : [];

  if (flags['dry-run']) {
    console.log(`[dry-run] Would export to ${destRoot}: ${skills.length} skills, ${agents.length} agents, ${rules.length} rules.`);
    return;
  }

  for (const s of skills) {
    fs.cpSync(path.join(ACTIVE_SKILLS, s), path.join(destRoot, 'skills', s), { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(destRoot, 'agents'), { recursive: true });
  for (const a of agents) {
    fs.copyFileSync(path.join(ACTIVE_AGENTS, `${a}.md`), path.join(destRoot, 'agents', `${a}.md`));
  }
  fs.mkdirSync(path.join(destRoot, 'rules'), { recursive: true });
  for (const r of rules) {
    fs.copyFileSync(path.join(rulesDir, r), path.join(destRoot, 'rules', r));
  }
  console.log(`Exported EGA workspace layout to ${destRoot}: ${skills.length} skills, ${agents.length} agents, ${rules.length} rules.`);
}

function parseCli(argv) {
  const [cmd = 'help', ...rest] = argv;
  const positionals = [];
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const t = rest[i];
    if (['--json', '--force', '--eager', '--web', '--gui', '--dry-run'].includes(t)) flags[t.slice(2)] = true;
    else if (['--scope', '--timeout', '--cwd', '--with', '--without', '--only'].includes(t)) {
      flags[t.slice(2)] = rest[i + 1];
      i += 1;
    } else positionals.push(t);
  }
  return { cmd, positionals, flags };
}

function showHelp() {
  console.log(`Usage: node scripts/ega.js <command> [options]

Commands:
  status [--json]                               Unified dashboard (budget, MCPs, hooks)
  budget [--json]                               Estimate active Skills+Agents token budget (20k cap)
  detect [dir]                                  Detect workspace stacks for auto profile
  profile <name|auto> [--only skills|mcp]       Apply coordinated profile (minimal, core, developer, security, research, auto, full)
          [--cwd dir] [--with a,b] [--without x,y]
  enable <name...> [--scope user|plugin]        Smart enable (skill, agent, MCP, or hook)
  disable <name...> [--scope user|plugin]       Smart disable (skill, agent, MCP, or hook)
  install <mcp...> [--scope user|plugin]        Install npx MCP into isolated runtime, probe, and enable
  repair <mcp...> [--scope user|plugin]         Clean-reinstall isolated runtime, probe, and enable
  dashboard [--web|--gui] [port]                Launch Browser or Tkinter GUI dashboard
  workspace [dir] [--dry-run]                   Export active skills/agents/rules to <dir>/.agents/
  doctor [--timeout ms] [--scope all]           Full check: budget + MCP handshakes + hook bridge
  rollback [mcp|hooks] [--scope plugin|user]    Restore previous config from .bak`);
}

async function main() {
  const { cmd, positionals, flags } = parseCli(process.argv.slice(2));
  const profilesCfg = readJsonSafe(PROFILES_PATH);
  const registry = readJsonSafe(REGISTRY_PATH);

  switch (cmd) {
    case 'status': cmdStatus(profilesCfg, registry, flags); break;
    case 'budget': {
      const b = computeBudget();
      if (flags.json) console.log(JSON.stringify(b, null, 2));
      else console.log(`Active: ${b.activeSkills} skills (${b.skillTokens} tok) + ${b.activeAgents} agents (${b.agentTokens} tok) = ~${b.estimatedTotal} / ${b.budget} (${b.pct}%).`);
      break;
    }
    case 'detect': console.log('Detected stacks:', detectWorkspaceStacks(positionals[0] || process.cwd()).join(', ')); break;
    case 'profile': {
      const pName = positionals[0];
      if (!pName) throw new Error('Specify a profile name.');
      if (flags.only !== 'mcp') applySkillsProfile(profilesCfg, pName, flags);
      let mcpCount = null;
      if (flags.only !== 'skills') mcpCount = applyMcpProfile(registry, pName, flags);
      const b = computeBudget();
      console.log(`Applied profile "${pName}": ${b.activeSkills} skills + ${b.activeAgents} agents (~${b.estimatedTotal}/${b.budget}, ${b.pct}%)${mcpCount !== null ? `, ${mcpCount} MCPs` : ''}.`);
      break;
    }
    case 'enable': cmdToggle(profilesCfg, registry, positionals, true, flags); break;
    case 'disable': cmdToggle(profilesCfg, registry, positionals, false, flags); break;
    case 'install': await cmdInstall(registry, positionals, flags, { clean: false }); break;
    case 'repair': await cmdInstall(registry, positionals, flags, { clean: true }); break;
    case 'dashboard': cmdDashboard(positionals, flags); break;
    case 'workspace': cmdWorkspace(positionals[0], flags); break;
    case 'doctor': await cmdDoctor(flags); break;
    case 'rollback': cmdRollback(positionals[0] || 'mcp', flags); break;
    default: showHelp(); break;
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
