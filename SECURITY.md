# Security Policy

## Reporting a Vulnerability

If you discover a security issue in EGA (such as a hook bypass, command injection, or credential leak):
1. **Do not** open a public issue with exploit details.
2. Open a private security advisory on GitHub (`Security` → `Advisories` → `Report a vulnerability`).

## Design Guarantees
- **Zero bundled secrets:** All credentialed MCP servers live in `config/mcp-registry.json` and require explicit user-provided environment variables.
- **Safety hooks:** `ega-command-safety` and `ega-config-protection` are enabled by default.
- **No external telemetry:** EGA does not transmit workspace files or secrets to third parties.
