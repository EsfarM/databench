# AGENTS.md

Guidelines for coding agents and contributors working on **DataBench** (`EsfarM/databench`).

## Verification Commands

Always run typecheck, lint, tests, and build for any touched package before finishing a task.

### Server (`server/`)
```bash
# Using npm
npm --prefix server run typecheck
npm --prefix server run lint
npm --prefix server run test
npm --prefix server run build

# Or using pnpm
pnpm --dir server typecheck
pnpm --dir server lint
pnpm --dir server test
pnpm --dir server build
```

Note: `server` integration tests automatically use `DATABASE_URL` when set (as in GitHub Actions CI) and fall back to an ephemeral embedded PostgreSQL 16 instance locally when `DATABASE_URL` is unset.

### Client (`client/`)
```bash
# Using npm
npm --prefix client run typecheck
npm --prefix client run lint
npm --prefix client run test
npm --prefix client run build

# Or using pnpm
pnpm --dir client typecheck
pnpm --dir client lint
pnpm --dir client test
pnpm --dir client build
```

### Root Convenience Scripts
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Architecture Boundaries

DataBench follows a strict modular layout so new workbench modules (such as ETL Pipeline Lab and Data Quality Monitor) plug into the platform without modifying unrelated module code.

### Backend (`server/src/`)
- `core/`: Shared infrastructure only (PostgreSQL connection pool, migrations, deterministic `warehouse` schema seed, rate limiters, and error handler). Must never import from `modules/*`.
- `modules/sql-lab/`: Isolated Module 1 implementation (`sqlValidator.ts`, `planAnalyzer.ts`, `benchmarkService.ts`, `indexManager.ts`, `challenges.ts`, `routes.ts`).
- `modules/warehouse/`: Isolated shared warehouse catalog introspection and 20-row table previews (`routes.ts`).
- `app.ts`: Central module registration (`BACKEND_MODULES`) mounting module routers under `/api/<module-id>` and serving compiled frontend assets in production.

### Frontend (`client/src/`)
- `core/`: Platform shell (`AppShell.tsx`, `ModuleRail.tsx`, `TopBar.tsx`, `ThemeToggle.tsx`, `ThemeContext.tsx`) and central `moduleRegistry.ts`. Must not contain module-specific business logic.
- `modules/sql-lab/`: Isolated Module 1 UI (`SqlLabPage.tsx`, `EditorPanel.tsx`, `PlanTreeDiff.tsx`, `IndexPanel.tsx`, `ChallengePicker.tsx`, `RunHistory.tsx`, and tests).
- `modules/warehouse/`: Isolated Warehouse Explorer UI (`WarehouseExplorerPage.tsx`).
- `modules/roadmap/`: Architectural preview cards for planned modules (`PlannedModulePreview.tsx`).

### Database Schemas
- `warehouse`: Shared synthetic retail dataset (`customers`, `products`, `orders`, `order_items`, `shipments`; ~236,000 rows, primary keys only by default).
- `workbench`: Workbench metadata (e.g. `workbench.benchmark_runs`). Never mix app metadata tables into `warehouse`.

## Non-Negotiable Rules

1. **Strict Read-Only SQL Sandbox:**
   - User-submitted SQL must pass `server/src/modules/sql-lab/sqlValidator.ts` (single `SELECT` or `WITH ... SELECT` statement only; reject stacked semicolons, DDL/DML keywords, comment-obfuscated mutations, dollar-quoted strings, row locking clauses, and admin/DoS functions like `pg_sleep`, `pg_read_file`, `pg_terminate_backend`, `dblink`).
   - Always execute user queries inside `BEGIN TRANSACTION READ ONLY` with `SET LOCAL statement_timeout = '4000ms'`, `SET LOCAL lock_timeout = '1000ms'`, and a row cap safety net.
   - Index toggles must only accept curated IDs from the server-side allowlist in `indexManager.ts` (never raw user DDL) and stay rate-limited.
2. **Zero Em Dashes Anywhere:**
   - Never use em dashes in code comments, docstrings, UI copy, README, docs, or commit messages. Use commas, periods, or standard hyphens (`-`) instead.
3. **Public & Secret-Free Repository:**
   - Never commit `.env` files, database credentials, API keys, or proprietary/employer names or code. Keep all warehouse data 100% synthetic and deterministic.
4. **Parallel Agent Worktrees:**
   - Keep temporary git worktrees under `.worktrees/` (ignored by `.gitignore`).
