---
name: ega
description: Unified EGA control center for skill/subagent profiles, 20k token budget, MCP servers, and lifecycle hooks.
---

# EGA Unified CLI

Run `node ~/.gemini/config/plugins/ega/scripts/ega.js <command>` to manage skills, subagents, MCP servers, and hooks from one place:

- **Dashboard & budget:** `status` | `budget` | `detect [dir]`
- **Coordinated profiles** (`minimal`, `core`, `developer`, `security`, `research`, `auto`, `full`):
  `profile <name> [--only skills|mcp] [--cwd dir] [--with a,b] [--without x,y]`
- **Smart toggle** (auto-routes skill, subagent, MCP server, or hook):
  `enable <name...> [--scope user|plugin] [--eager]`
  `disable <name...> [--scope user|plugin]`
- **Isolated `npx` MCP runtime** (`~/.gemini/ega-mcp-runtime/`):
  `install <mcp...>` | `repair <mcp...>`
- **Visual Dashboard (Browser or Tkinter GUI):**
  `dashboard [--web|--gui] [port]`
- **Export team workspace `.agents/` layout:**
  `workspace [dir] [--dry-run]`
- **Full-stack health check** (budget + MCP handshakes + hook bridge):
  `doctor [--timeout ms]`
- **Restore `.bak` snapshot:** `rollback [mcp|hooks]`
