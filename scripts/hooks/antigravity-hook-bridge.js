#!/usr/bin/env node
'use strict';

/**
 * Antigravity Lifecycle Hook Bridge
 *
 * Bridges Google Antigravity's protojson hook contract (stdin/stdout JSON with
 * camelCase keys and { decision, reason } responses) to ECC's internal hook
 * runtime (exit-code/stderr based).
 */

const path = require('path');
const { spawnSync } = require('child_process');
const { runPreBash } = require('./bash-hook-dispatcher');
const { run: runGateGuard } = require('./gateguard-fact-force');
const { run: runDocFileWarning } = require('./doc-file-warning');
const { run: runPostEditAccumulator } = require('./post-edit-accumulator');
const { readStdinRaw, resolveMaxStdin } = require('./hook-input');
const { isHookEnabled, isDryRun } = require('../lib/hook-flags');

function parseArgs(argv) {
  const options = {
    mode: 'pre-tool-use',
    hook: null,
  };

  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--mode') {
      options.mode = argv[i + 1] || options.mode;
      i += 1;
    } else if (argv[i] === '--hook') {
      options.hook = argv[i + 1] || options.hook;
      i += 1;
    }
  }

  return options;
}

const TOOL_NAME_MAP = {
  run_command: 'Bash',
  write_to_file: 'Write',
  write_file: 'Write',
  replace_file_content: 'Edit',
  multi_replace_file_content: 'Edit',
  edit_file: 'Edit',
  read_file: 'Read',
  view_file: 'Read',
  call_mcp_tool: 'mcp__antigravity',
};

const MODE_EVENT_MAP = {
  'pre-tool-use': 'PreToolUse',
  'post-tool-use': 'PostToolUse',
  'pre-invocation': 'UserPromptSubmit',
  stop: 'Stop',
};

const PRE_TOOL_SCRIPT_HOOKS = {
  'pre:config-protection': { script: 'config-protection.js', timeout: 4000 },
  'pre:edit-write:suggest-compact': { script: 'suggest-compact.js', timeout: 5000 },
  'pre:hookify-runtime': { script: 'hookify-runtime.js', timeout: 5000, args: ['pre'] },
  'pre:observe': { script: 'observe-runner.js', timeout: 5000, args: ['pre'] },
  'pre:governance-capture': { script: 'governance-capture.js', timeout: 5000, args: ['pre'] },
  'pre:mcp-health-check': { script: 'mcp-health-check.js', timeout: 5000, args: ['pre'] },
};

const POST_TOOL_SCRIPT_HOOKS = {
  'post:observe': { script: 'observe-runner.js', timeout: 5000, args: ['post'] },
  'post:governance-capture': { script: 'governance-capture.js', timeout: 5000, args: ['post'] },
  'post:mcp-health-check': { script: 'mcp-health-check.js', timeout: 5000, args: ['post'] },
};

const STOP_SCRIPT_HOOKS = {
  'stop:format-typecheck': { script: 'stop-format-typecheck.js', timeout: 280000 },
  'stop:check-console-log': { script: 'check-console-log.js', timeout: 25000 },
  'stop:desktop-notify': { script: 'desktop-notify.js', timeout: 25000 },
  'stop:cost-tracker': { script: 'cost-tracker.js', timeout: 10000 },
  'stop:evaluate-session': { script: 'evaluate-session.js', timeout: 25000 },
  'stop:hookify-runtime': { script: 'hookify-runtime.js', timeout: 10000, args: ['stop'] },
  'stop:plan-canvas-pending': { script: 'plan-canvas-pending.js', timeout: 15000 },
};

function runChildHook(entry, eccJsonString, cwd) {
  const child = spawnSync(
    process.execPath,
    [path.join(__dirname, entry.script), ...(entry.args || [])],
    {
      input: eccJsonString,
      cwd: cwd || undefined,
      encoding: 'utf8',
      timeout: entry.timeout || 5000,
    }
  );
  return {
    exitCode: child.error || child.status === null ? 2 : child.status,
    stderr: child.stderr || '',
    stdout: typeof child.stdout === 'string' ? child.stdout : '',
  };
}

function adaptAntigravityInputToEcc(antigravityData, mode) {
  if (!antigravityData || typeof antigravityData !== 'object') {
    return { tool_name: '', tool_input: {} };
  }

  const toolCall = antigravityData.toolCall || {};
  const toolName = toolCall.name || antigravityData.tool_name || '';
  const args = toolCall.args || antigravityData.tool_input || {};

  // Normalize Antigravity tools to ECC tool conventions
  const toolInput = {
    ...args,
    command: args.CommandLine || args.command || '',
    file_path: args.TargetFile || args.file_path || args.path || '',
  };

  const mappedName = toolName === 'call_mcp_tool' && args.ServerName && args.ToolName
    ? `mcp__${args.ServerName}__${args.ToolName}`
    : (TOOL_NAME_MAP[toolName] || toolName);

  return {
    hook_event_name: MODE_EVENT_MAP[mode] || antigravityData.hook_event_name || '',
    tool_name: mappedName,
    tool_input: toolInput,
    tool_response: antigravityData.toolResult || antigravityData.tool_response || antigravityData.error || undefined,
    session_id: antigravityData.conversationId || antigravityData.session_id || '',
    cwd: args.Cwd || antigravityData.cwd || antigravityData.workspacePaths?.[0] || '',
    conversation_id: antigravityData.conversationId || '',
    workspace_paths: antigravityData.workspacePaths || [],
  };
}

function writeFailure(mode, reason) {
  process.stdout.write(JSON.stringify({
    decision: mode === 'pre-tool-use' ? 'deny' : 'allow',
    ...(mode === 'pre-tool-use' ? { reason } : {}),
  }));
}

async function main() {
  const options = parseArgs(process.argv);
  process.env.ECC_HOOK_CONFIG ||= path.resolve(__dirname, '../../ecc/setup.json');
  const profiles = options.hook === 'pre:bash:dispatcher' ? 'minimal,standard,strict' : undefined;
  if (!isHookEnabled(options.hook, { profiles }) || isDryRun()) {
    process.stdout.write(JSON.stringify(options.mode === 'post-tool-use' ? {} : { decision: 'allow' }));
    return;
  }
  const maxStdin = resolveMaxStdin(process.env.ECC_HOOK_INPUT_MAX_BYTES);

  let raw = '';
  try {
    const inputResult = await readStdinRaw(process.stdin, { maxStdin });
    if (inputResult.truncated) throw new Error('Incomplete hook input');
    raw = inputResult.raw;
  } catch (_err) {
    writeFailure(options.mode, 'ECC hook input could not be read completely');
    return;
  }

  let antigravityPayload = {};
  try {
    antigravityPayload = JSON.parse(raw);
    if (!antigravityPayload || typeof antigravityPayload !== 'object' || Array.isArray(antigravityPayload)) {
      throw new Error('Invalid hook input');
    }
  } catch (_parseErr) {
    writeFailure(options.mode, 'ECC hook input must be a valid JSON object');
    return;
  }

  const eccPayload = adaptAntigravityInputToEcc(antigravityPayload, options.mode);
  const eccJsonString = JSON.stringify(eccPayload);

  if (options.mode === 'pre-tool-use') {
    let result = { exitCode: 0, stderr: '' };

    if (options.hook === 'pre:bash:dispatcher') {
      result = runPreBash(eccJsonString);
    } else if (options.hook === 'pre:edit-write:gateguard-fact-force') {
      result = runGateGuard(eccJsonString);
    } else if (options.hook === 'pre:write:doc-file-warning') {
      result = runDocFileWarning(eccJsonString);
    } else if (PRE_TOOL_SCRIPT_HOOKS[options.hook]) {
      result = runChildHook(PRE_TOOL_SCRIPT_HOOKS[options.hook], eccJsonString, eccPayload.cwd);
    }

    const output = typeof result?.stdout === 'string'
      ? result.stdout
      : (typeof result?.output === 'string' ? result.output : null);
    let hookOutput = null;
    if (output) {
      try {
        const parsed = JSON.parse(output);
        hookOutput = parsed && typeof parsed === 'object' ? parsed.hookSpecificOutput : null;
      } catch {
        hookOutput = null;
      }
    }
    const denied = Boolean(
      (result && ((result.exitCode !== undefined && result.exitCode !== 0) || result.denied || result.blocked))
      || hookOutput?.permissionDecision === 'deny'
    );
    const context = result?.additionalContext || hookOutput?.additionalContext;
    const reason = denied
      ? hookOutput?.permissionDecisionReason || result?.stderr || result?.reason || 'Blocked by ECC safety hook'
      : (Array.isArray(context) ? context.join(' ') : context);
    process.stdout.write(JSON.stringify({
      decision: denied ? 'deny' : 'allow',
      ...(reason ? { reason: String(reason).replace(/\r?\n/g, ' ').trim() } : {}),
    }));
    return;
  }

  // Both accumulator and batch formatter use the same session-scoped temp file.
  if (eccPayload.session_id) process.env.CLAUDE_SESSION_ID = String(eccPayload.session_id);

  if (options.mode === 'post-tool-use') {
    if (options.hook === 'post:edit:accumulator' && !antigravityPayload.error) {
      runPostEditAccumulator(eccJsonString);
    } else if (POST_TOOL_SCRIPT_HOOKS[options.hook]) {
      runChildHook(POST_TOOL_SCRIPT_HOOKS[options.hook], eccJsonString, eccPayload.cwd);
    }
    process.stdout.write(JSON.stringify({}));
    return;
  }

  if (options.mode === 'pre-invocation') {
    let contextNote = '';
    if (options.hook === 'pre:context-gate') {
      const child = spawnSync(process.execPath, [path.join(__dirname, 'context-gate.js')], {
        input: eccJsonString,
        cwd: eccPayload.cwd || undefined,
        encoding: 'utf8',
        timeout: 8000,
      });
      if (child.stdout) {
        try {
          const parsed = JSON.parse(child.stdout);
          contextNote = parsed?.hookSpecificOutput?.additionalContext || '';
        } catch {
          contextNote = child.stdout.trim();
        }
      }
    }
    process.stdout.write(JSON.stringify({
      decision: 'allow',
      ...(contextNote ? { reason: String(contextNote).replace(/\r?\n/g, ' ').trim() } : {}),
    }));
    return;
  }

  if (options.mode === 'stop') {
    if (antigravityPayload.fullyIdle === false || antigravityPayload.continuation_active || antigravityPayload.continuationActive) {
      process.stdout.write(JSON.stringify({ decision: 'allow' }));
      return;
    }
    let stopResult = { exitCode: 0, stderr: '' };

    const stopEntry = STOP_SCRIPT_HOOKS[options.hook];
    if (stopEntry) {
      const childRes = runChildHook(stopEntry, eccJsonString, eccPayload.cwd);
      stopResult = {
        stderr: childRes.stderr || (childRes.exitCode === 2 ? 'ECC stop hook failed' : ''),
      };
    }

    if (stopResult && stopResult.stderr) {
      process.stdout.write(JSON.stringify({
        decision: 'continue',
        reason: stopResult.stderr.replace(/\r?\n/g, ' ').trim(),
      }));
      return;
    }

    process.stdout.write(JSON.stringify({ decision: 'allow' }));
    return;
  }

  // Default passthrough
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
}

if (require.main === module) {
  main().catch(() => {
    writeFailure(parseArgs(process.argv).mode, 'ECC safety hook failed unexpectedly');
  });
}

module.exports = {
  adaptAntigravityInputToEcc,
};
