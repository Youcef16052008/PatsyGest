<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## PâtisGest — Live Architecture & Agent Guardrails

- **Code & SQL beat historical docs:** Do **not** read `../docs/archive/handoffs/` or `../docs/archive/guides/` (historical snapshots up to ~1 MB each) before inspecting live source code and migrations.
- **Database schema truth:** Latest migration is **71** (`supabase/01..71-*.sql`, flat directory), tracked in `migrations/repetition.json` and `src/lib/schema-version.ts`. Always verify the consolidated chain with `npm run build:chain -- --check`.
- **RBAC & cost isolation invariants:** Never weaken role/cost guards in `src/app/(app)/[module]/page.tsx` or `src/components/free-recipes-workspace.tsx` (verified by `tests/securite.test.mjs`, `tests/isolation-roles-sig.test.mjs`, `tests/matrice-app-schema.test.mjs`). The SIG bridge guard is `const isOwnerCosts = canReadCosts && !hidePricingUi && userRole === "proprietaire";`.
- **Modular boundaries:**
  - Deterministic assistant engine: `src/lib/assistant/{engine,analysis,read-response,nlu-deterministic,catalog-match,cloud-analysis}.ts` (use relative imports for direct Node test compatibility).
  - Assistant UI: `src/components/pati-assistant-drawer.tsx` (E2E contract: `pati-assistant-launcher`, `pati-assistant-drawer`, `pati-tab-cockpit`, `pati-tab-assistant`, `pati-action-preview` test IDs).
  - App module router: `src/app/(app)/[module]/page.tsx` (keep `const modules = { ... } as const;` verbatim — `tests/matrice-app-schema.test.mjs`).
  - Pricing Hub UI: `src/components/pricing-hub-workspace.tsx` + `src/components/pricing/*`.
  - Recipes UI: `src/components/free-recipes-workspace.tsx` + `src/components/recipes/*`.
- **Verification commands (from `patisgest-app/`):**
  - `npm run check:tessdata` · `npm run build:chain -- --check`
  - `npx tsc --noEmit` · `npx eslint . --max-warnings=0`
  - `NODE_ENV=production npm run build`
  - `npm test` (includes `src/lib/assistant/*.test.ts`)
