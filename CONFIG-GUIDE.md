# Everything Gemini and Antigravity (EGA) — Master Configuration Guide

This guide details the high-end architecture, lifecycle automation, permissions system, and 37-server MCP catalog bundled within the global **EGA** plugin.

---

## 1. Architecture Overview

EGA bridges the entire operator layer to Gemini and Antigravity:
- **425 Skills**: 327 specialized domain workflows + 98 converted slash commands.
- **72 Subagents**: Architect, Planner, Code Reviewer, TDD Guide, Security Reviewer, and specialized language/framework specialists.
- **122 Rules**: Always-on and glob-matched contextual coding standards across Angular, TypeScript, Python, React, Rust, Go, Swift, and more.
- **6 Native Lifecycle Hooks**: Config protection, command safety, doc validation, edit batching, format/typechecking, and console.log inspection.
- **37 MCP Servers**: Complete developer ecosystem (Core tools active out-of-the-box, with optional services pre-wired for 1-click activation).

---

## 2. Lifecycle Hooks (`hooks.json`)

Hooks execute via `node ./scripts/hooks/antigravity-hook-bridge.js`, translating Antigravity's protojson hook contract (`PreToolUse`, `PostToolUse`, `Stop`) to execute local validations:

| Hook ID | Event | Target Tools | Purpose | Default State |
| :--- | :--- | :--- | :--- | :--- |
| `ega-command-safety` | `PreToolUse` | `run_command` | Intercepts dangerous operations (`--no-verify`, destructive deletes, git push checks). | **Enabled** |
| `ega-config-protection` | `PreToolUse` | `write_file`, `edit_file` | Blocks accidental corruption of linter, formatter, or security configs. | **Enabled** |
| `ega-doc-file-warning` | `PreToolUse` | `write_file` | Warns against scattering unstructured documentation outside project docs. | **Enabled** |
| `ega-post-edit-accumulator`| `PostToolUse`| `write_file`, `edit_file` | Tracks modified source files across a turn for batch linting. | **Enabled** |
| `ega-stop-format-typecheck`| `Stop` | Session end | Automatically runs Prettier/Biome formatting and TypeScript compiler checks. | **Enabled** |
| `ega-stop-check-console-log`| `Stop` | Session end | Audits modified code for leftover `console.log` statements before completion. | **Enabled** |

### Customizing Hook Behavior
You can adjust hook execution dynamically using environment variables or in `.env`:
- `EGA_HOOKS_ENABLED=false`: Master kill switch for all hooks.
- `EGA_HOOK_PROFILE=minimal|standard|strict`:
  - `minimal`: Command safety only.
  - `standard` (default): Balanced safety, warnings, and formatting.
  - `strict`: Enables extra fact-forcing confirmation gates on sensitive files.
- `EGA_DISABLED_HOOKS=hook1,hook2`: Disables specific hook IDs without altering others.

---

## 3. Permissions & Auto-Accept Strategy

Antigravity controls agent permissions centrally via `~/.gemini/settings.json`.
To give the agent frictionless productivity while retaining safety:
```json
{
  "permissions": {
    "allow": [
      "read_file",
      "list_directory",
      "search_file_content",
      "glob",
      "run_shell_command",
      "web_fetch",
      "edit_file",
      "write_file",
      "run_command",
      "manage_task"
    ]
  }
}
```
*Note: Because EGA's PreToolUse safety hooks inspect every command and file write before execution, having these tools in `allow` lets the agent work autonomously while safety gates block dangerous patterns.*

---

## 4. Unified Control Center (`scripts/ega.js` / `/ega`)

EGA manages **Skills, Subagents, MCP Servers, and Hooks** from one CLI ([`scripts/ega.js`](./scripts/ega.js)) backed by [`config/ega-profiles.json`](./config/ega-profiles.json) and [`config/mcp-registry.json`](./config/mcp-registry.json).
*(Legacy `scripts/ega-profile.js` and `scripts/mcp-manager.js` remain as thin shims.)*

- **20k Token Budget:** Defaults to `developer` (`85` skills + `30` agents, ~61.4% of Antigravity's 20k budget, **0 excluded**), with `341` skills and `42` agents staged in `catalog/` at zero token cost.
- **MCP Scopes:** Ships `7` verified zero-config servers in `mcp_config.json`; optional/credentialed servers activate in `~/.gemini/config/mcp_config.json` (upgrade-safe).

```bash
node scripts/ega.js status                               # Unified dashboard (budget, MCPs, hooks)
node scripts/ega.js budget                               # Estimate 20k customization budget
node scripts/ega.js profile developer                    # Default full-stack profile (0 exclusions)
node scripts/ega.js profile minimal                      # Fast print-mode (lean skills + HTTP-only MCPs)
node scripts/ega.js profile auto --cwd /path/to/repo     # Auto-detect workspace stacks + ready MCPs
node scripts/ega.js profile full                         # Activate all skills & 72 agents
node scripts/ega.js enable <name...>                     # Smart enable (skill, agent, MCP, or hook)
node scripts/ega.js disable <name...>                    # Smart disable (skill, agent, MCP, or hook)
node scripts/ega.js install token-optimizer              # Pre-warm npx MCP into ~/.gemini/ega-mcp-runtime/
node scripts/ega.js repair token-optimizer               # Clean-reinstall isolated runtime & probe
node scripts/ega.js doctor                               # Full check: budget + MCP handshakes + hooks
node scripts/ega.js rollback [mcp|hooks]                 # Restore previous config from .bak
```

### Optional MCP Server Categories
- **Developer Tools**: `github`, `jira`, `confluence`, `codescene`, `filesystem`, `token-optimizer`
- **Web Agents & Search**: `firecrawl`, `exa-web-search`, `browserbase`, `browser-use`, `parallel-search`, `arcmira`
- **Databases & Cloud**: `supabase`, `clickhouse`, `railway`, `vercel`, `cloudflare-workers-builds`, `cloudflare-workers-bindings`, `cloudflare-observability`
- **AI & Memory**: `fal-ai`, `memxus`, `omega-memory`, `deja-vu`, `longhand`, `nexus`, `ito-compute`, `devfleet`, `evalview`, `mnemosyne-os`, `ega-memory-vault`
