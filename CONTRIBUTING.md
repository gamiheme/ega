# Contributing to EGA

Contributions are welcome! Please keep changes focused, cross-platform (Windows + POSIX), and compliant with Antigravity's strict plugin limits.

## Before Opening a PR

1. Keep every active `SKILL.md` body under **24,000 bytes** (move overflow tables/examples to `references/`).
2. Keep the default `developer` profile under Antigravity's **20,000-token** customization ceiling (`node scripts/ega.js budget`).
3. Verify zero errors and zero warnings:
   ```bash
   node scripts/ega.js doctor
   agy plugin validate --strict ./
   ```
4. Use Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`).
