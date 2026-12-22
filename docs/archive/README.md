# Historical Documentation Archive

This directory stores large historical documents moved out of the active workspace to keep repository context focused and fast for developers and coding agents:

- `docs/archive/handoffs/` — superseded root session handoff snapshots.
- `docs/archive/guides/` — large historical reproduction guides superseded by live code.

## Important for Developers & Coding Agents
- **Do NOT ingest archived files by default.** They are historical snapshots (110 KB to 988 KB each) superseded by live source code and **Migration 71**.
- **Source of truth:**
  - Live application code under `patisgest-app/src/`
  - SQL migrations `patisgest-app/supabase/01..71-*.sql` and `patisgest-app/migrations/repetition.json`
  - Consolidated SQL chain `audit/sql/chain-01-58.sql` (verified via `npm --prefix patisgest-app run build:chain -- --check`)
  - Active operational guides in `docs/guides/` (`GUIDE-PILOTE.md`, `PATIASSISTANT-REPRISE.md`, `PROTOCOLE-QUALIFICATION-MATERIELLE.md`)
  - Agent guardrails in `patisgest-app/AGENTS.md`
