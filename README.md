# DataBench

[![CI](https://github.com/EsfarM/databench/actions/workflows/ci.yml/badge.svg)](https://github.com/EsfarM/databench/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live-databench.app-06B6D4?logo=googlecloud&logoColor=white)](https://databench.app)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-Multi--Stage-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981.svg)](./LICENSE)

> **Live Demo:** [https://databench.app](https://databench.app) (Google Cloud Run + Neon PostgreSQL)
> Direct module links: [SQL Lab](https://databench.app/sql-lab) | [Plan Diff](https://databench.app/plan-diff) | [Schema Sandbox](https://databench.app/sandbox) | [Warehouse Explorer](https://databench.app/warehouse)

**DataBench** is a public, cloud-ready **Modular Data Engineering Workbench** built with React, TypeScript, Express, PostgreSQL, and in-browser PGlite WebAssembly. It pairs a plugin-style platform shell and shared ~236,000-row synthetic warehouse (`warehouse` schema) with four live modules: **SQL Performance Lab** (live A/B query benchmarking and curated index tuning), **Zero-Trust Plan Diff** (100% browser-local `EXPLAIN JSON` diffing and PR Markdown export), **Schema Sandbox** ("Clone the Shape, Not the Data" in-browser PostgreSQL WASM with skewed synthetic row generation and freeform index tuning), and **Warehouse Explorer**.

---

## Screenshots

### SQL Performance Lab: Side-by-Side A/B Benchmarking & Index Playground
![SQL Performance Lab Benchmark](docs/sql-lab-benchmark.png)

### Interactive Execution Plan Tree Diff & Bottleneck Insights
![Execution Plan Diff Visualizer](docs/plan-diff.png)

### Zero-Trust Plan Diff: 100% Local EXPLAIN JSON Comparison & PR Export
![Zero-Trust Plan Diff Tool](docs/plan-diff-tool.png)

### Schema Sandbox: In-Browser PostgreSQL WASM, Synthetic Skew & Index Lab
![Schema Sandbox](docs/schema-sandbox.png)

### Warehouse Explorer: Schema Catalog, Sizes & Live Previews
![Warehouse Explorer](docs/warehouse-explorer.png)

---

## Key Features (v1)

### Module 1: SQL Performance Lab (`/sql-lab`)
- **Side-by-Side A/B Query Benchmarker:** Dual CodeMirror 6 editors with PostgreSQL syntax highlighting, single-query toggle, configurable iterations (`1x`, `3x`, `5x` for cold vs. warm cache effects), median/min/max timing, planning time, and buffer hit/read ratios.
- **Deterministic Result Equivalence Verification:** Compares row counts and sorted raw PostgreSQL `row_to_json` SHA-256 fingerprints between Query A and Query B (`Output Matches`, `Output Differs`, or `Inconclusive (>5,000 unordered rows)`) while preserving duplicate column names and full >53-bit `BIGINT` / high-precision `NUMERIC` digits so optimizations cannot cheat by altering query results.
- **Interactive Execution Plan Diff Visualizer:** Parses real PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` output into expandable plan trees showing exclusive vs. inclusive times, percentage runtime bars, buffer hits/reads, heap fetches, and **Row Estimation Accuracy badges** flagging >10x planner mismatches.
- **Automated Bottleneck Insights:** Surfaces plain-English observations for high-waste sequential scans, external disk sorts, repeated nested loops, and zero-heap-fetch index-only scans.
- **Curated Index Playground & Per-Session Planner Switches:** Toggle 8 allowlisted candidate indexes (B-Tree, composite, partial `WHERE status = 'pending'`, covering `INCLUDE (...)`, and expression `LOWER(email)`) with live build time, disk size (`pg_relation_size`), `ANALYZE`, and one-click PK-only reset. Independently toggle `enable_seqscan`, `enable_indexscan`, `enable_bitmapscan`, `enable_hashjoin`, `enable_mergejoin`, and `enable_nestloop` per run via `SET LOCAL`.
- **6 Built-In Optimization Challenges:** Non-Sargable Date Filter, Correlated Subquery vs. Window Function, Deep OFFSET vs. Keyset Pagination, Covering Index-Only Scan, Partial Index for Hot Queue, and Join & Aggregation Bottleneck.
- **Saved Runs & Shareable Permalinks:** Persist benchmark snapshots in `workbench.benchmark_runs` with shareable `/sql-lab/run/:id` permalinks and a Recent Benchmarks history drawer.
- **One-Click PR Markdown Export:** Copy a GitHub-ready comparison table (Execution Time, Planning Time, Shared Buffers Read/Hit, Primary Scan/Join Change) and bottleneck summary directly from live benchmark results.

### Module 2: Zero-Trust Plan Diff (`/plan-diff`)
- **100% Client-Side Execution (Zero-Trust):** Runs the exact same pure TypeScript `planAnalyzer.ts` engine locally in the browser. Pasted `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` plans never leave your device and trigger zero network requests.
- **Resilient Auto-Cleaning Input Parser:** Accepts standard PostgreSQL JSON arrays, single JSON objects, raw `psql` terminal copy-paste (automatically strips `QUERY PLAN` headers, divider lines, `+` line continuations, and `(1 row)` footers), and DBeaver/DataGrip/pgAdmin quoted CSV strings. Detects plain-text `EXPLAIN` output with a 1-click `Copy EXPLAIN Command` helper.
- **Side-by-Side Diff & Built-In Samples:** Compare Baseline vs. Optimized plans or inspect a single plan with custom labels, Execution/Planning/Buffer deltas, Scan & Spill transition badges (e.g. disk sort eliminated, `Seq Scan -> Index Only Scan`, `Nested Loop -> Hash Join`), and 2 built-in sample pairs.
- **GitHub-Ready PR Markdown Exporter:** Preview and copy a formatted Markdown diff table, resolved/remaining bottleneck findings, and optional collapsed `<details>` SQL snippets.

### Module 3: Schema Sandbox (`/sandbox`)
- **"Clone the Shape, Not the Data" In-Browser PostgreSQL (WASM):** Powered by `@electric-sql/pglite` running inside a dedicated ES Web Worker (`pglite.worker.ts`) with strict FIFO request serialization, singleton initialization, automatic timeout and fatal-crash worker recovery, and a pure-TypeScript SHA-256 fallback (`sha256.ts`) for non-HTTPS HTTP/LAN deployments. Lazy-loaded via `React.lazy` only on `/sandbox` so visitors on `/sql-lab` or `/plan-diff` never download the WASM bundle.
- **Paste DDL + `pg_dump` Sanitizer + 3 Schema Presets:** Paste your own `CREATE TABLE` DDL or `pg_dump --schema-only` dumps (`ddlSanitizer.ts` strips `SET`, `pg_catalog.set_config`, `OWNER TO`, `TABLESPACE`, `CREATE EXTENSION`, `GRANT`/`REVOKE`, `ALTER DEFAULT PRIVILEGES`, `CREATE SCHEMA public`, and `psql` meta-commands while preserving `E'...'` escape literals, non-empty `SET search_path`, and columns named `tablespace`) or load 1-click presets (`Multi-Tenant SaaS Events`, `Financial Ledger`, `Logistics Tracking`) with a live introspected Schema Tree.
- **Smart Synthetic Data Generator:** Topologically orders parent tables before child tables from `pg_constraint` foreign keys, aligns composite FKs on a shared parent row index, handles composite PK/UNIQUE FK join tables with mixed-radix indexing and cardinality clamping, populates nullable self-referencing FKs safely in a second pass, supports Uniform vs. Skewed (80/20 power-law) distributions, configurable NULL ratios (`0%`, `10%`, `30%`), rich Postgres type mapping (`NUMERIC(p, p)`, short `VARCHAR(n) UNIQUE`, typed arrays, enums, quoted `CHECK` constraints, `jsonb`, `uuid`, `macaddr`, `interval`, range types), a 150,000-row browser memory guardrail, and automatic `VACUUM ANALYZE` so newly seeded tables achieve true 0-heap-fetch Index Only Scans.
- **Freeform Custom Index Console & Local A/B Benchmarker:** Validate and execute `CREATE [UNIQUE] INDEX`, `DROP INDEX`, `REINDEX`, `ANALYZE`, and `VACUUM` statements with live `pg_relation_size` metrics and constraint-backed `UNIQUE` index protection, run side-by-side `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` benchmarks inside read-only transactions with 6 per-session `SET LOCAL` planner switches, verify raw `row_to_json` SHA-256 `Output Matches` equivalence, inspect `PlanTreeDiff`, export PR Markdown, or reset the WASM worker at any time.

### Warehouse Explorer (`/warehouse`)
- Inspect all 5 shared `warehouse.*` tables (`customers`, `products`, `orders`, `order_items`, `shipments`) with exact row counts, table vs. index disk footprints, column schemas, active index definitions, and live 20-row previews.

---

## Modular Platform Architecture

DataBench separates core platform infrastructure from isolated feature modules so future engineering labs plug in without rewriting the shell or database layer:

```text
server/src/
  core/                  # Pool, migrations, deterministic warehouse seed, rate limits, error handler
  modules/
    sql-lab/             # Module 1: validator, plan analyzer, benchmark service, index manager, challenges
    warehouse/           # Shared warehouse catalog introspection and previews
    <future-module>/     # Module 2 (etl-lab), Module 3 (quality) mount in server/src/app.ts

client/src/
  core/                  # AppShell, collapsible ModuleRail, TopBar, ThemeToggle, moduleRegistry.ts
  modules/
    sql-lab/             # Isolated SQL Performance Lab UI
    plan-diff/           # Zero-Trust 100% local EXPLAIN JSON diff & PR Markdown exporter
    sandbox/             # Lazy-loaded PGlite WASM Schema Sandbox, DDL sanitizer & data synthesizer
    warehouse/           # Warehouse Explorer UI
    roadmap/             # Planned module architecture previews (ETL Lab, Data Quality Monitor)
```

### Shared Synthetic Warehouse (`warehouse` schema)
DataBench deterministically seeds ~236,000 rows on first startup using fast set-based PostgreSQL `generate_series` queries, starts with primary keys only so baseline bottlenecks are genuine, and runs `VACUUM ANALYZE` immediately so planner estimates and visibility maps are accurate:

| Table | Rows | Purpose |
| :--- | ---: | :--- |
| `warehouse.customers` | 10,000 | Regional and segment skewed accounts with mixed-case emails |
| `warehouse.products` | 1,000 | Catalog SKUs across 8 categories and 12 synthetic brands |
| `warehouse.orders` | 60,000 | Historical orders (2020-2025) with ~2.5% pending hot queue and realistic unshipped NULLs |
| `warehouse.order_items` | 120,000 | Line items linking orders and products with quantities, prices, and discounts |
| `warehouse.shipments` | 45,000 | Carrier fulfillment records with realistic transit and delivery NULL ratios |

Workbench metadata (such as saved benchmark runs) lives separately in the `workbench` schema.

---

## Security Model (Public SQL Sandbox)

DataBench is engineered to safely execute user-submitted PostgreSQL queries on a public deployment:

1. **Strict Lexical SQL Validator (`sqlValidator.ts`):**
   - Tokenizes comments (`--` and nested `/* ... */`), string literals (including `E'...'` escapes), and quoted identifiers before validation so comment-obfuscated DML is rejected.
   - Permits only a single `SELECT` or `WITH ... SELECT` statement. Rejects stacked `;` statements, dollar-quoted strings (`$$`), PostgreSQL Unicode-escaped identifiers/literals (`U&"..."` / `U&'...'` / `UESCAPE`), DDL/DML keywords (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `CREATE`, `ALTER`, `TRUNCATE`, `COPY`, `SET`, `SELECT INTO`, `FOR UPDATE`), and data-modifying CTEs.
   - Blocks dangerous administrative, dynamic-SQL, lock, and DoS functions (`pg_sleep*`, `pg_read_*`, `pg_ls_*`, `pg_terminate_backend`, `pg_advisory_*`, `pg_try_advisory_*`, `*_to_xml*` including `query_to_xmlschema`, `dblink*`, `set_config`, `lo_*`) and sensitive system catalogs (`pg_shadow`, `pg_authid`, `pg_roles`, `pg_user`, `pg_stat_activity`).
2. **Database-Enforced Read-Only Isolation & Memory Guards:**
   - Every benchmark query and preview executes inside `BEGIN TRANSACTION READ ONLY` with `SET LOCAL statement_timeout = '4000ms'` and `SET LOCAL lock_timeout = '1000ms'`, destroying pooled connections on rollback failure (`client.release(true)`).
   - Result equivalence sampling caps fetched rows (`LIMIT 5001`), per-row payload size (16 KB inside PostgreSQL), and cumulative fingerprint buffer size (16 MB) to prevent server OOM.
3. **Strict Index Allowlist & Transactional Locking:**
   - Index toggles accept only curated IDs from a server-side allowlist map (never raw DDL), serialized via an in-process queue and transactional `pg_advisory_xact_lock` with `SET LOCAL lock_timeout = '5000ms'`.
4. **Rate Limiting:**
   - Benchmark and index-toggle routes are protected with `express-rate-limit` to safeguard free-tier cloud compute.

---

## Quickstart

### Option 1: Docker Compose (Recommended)
Run PostgreSQL 16 and the compiled DataBench container with a single command:

```bash
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080). Initial schema migration and deterministic seeding of ~236,000 rows completes automatically in a few seconds.

### Option 2: Local Development
Prerequisites: Node.js 22+, PostgreSQL 16 (or Neon `DATABASE_URL`).

```bash
cp .env.example .env
# Edit .env with your DATABASE_URL

# Install dependencies
cd server && npm install
cd ../client && npm install

# Start backend API (port 8080) and Vite dev server (port 5173) in separate terminals
cd server && npm run dev
cd client && npm run dev
```

### Running Tests, Typecheck & Lint

```bash
# Backend (uses DATABASE_URL if set, or embedded PostgreSQL 16 automatically)
cd server && npm run typecheck && npm run lint && npm test

# Frontend
cd client && npm run typecheck && npm run lint && npm test && npm run build
```

---

## Cloud Deployment (Google Cloud Run + Neon)

DataBench is live at [https://databench.app](https://databench.app) and compiles both frontend and backend into a single multi-stage `Dockerfile` (with `.dockerignore` isolating Alpine dependencies and clean `404` responses for missing `/assets/*` files) listening on `$PORT` (default `8080`), with automatic SSL handling for Neon (`sslmode=require`).

See [deploy/GCP_DEPLOYMENT.md](deploy/GCP_DEPLOYMENT.md) and [deploy/gcp-deploy.sh](deploy/gcp-deploy.sh) for step-by-step Cloud Run deployment in `us-east1` (`--min-instances=0 --max-instances=3 --memory=512Mi`).

---

## License

MIT License. See [LICENSE](LICENSE).
