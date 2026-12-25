export interface SchemaPreset {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  ddl: string;
  defaultRowCounts: Record<string, number>;
  recommendedIndexDdl: string;
  queryALabel: string;
  queryBLabel: string;
  queryA: string;
  queryB: string;
  scenarioNote: string;
}

export const SCHEMA_PRESETS: readonly SchemaPreset[] = [
  {
    id: 'saas-events',
    name: 'Multi-Tenant SaaS Events',
    subtitle: 'tenants, users, events (JSONB + timestamps)',
    description:
      'High-volume tenant event stream with JSONB metadata, user foreign keys, and time-windowed analytics queries.',
    ddl: `CREATE TABLE tenants (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  plan_tier TEXT NOT NULL,
  region TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  is_active BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  user_id BIGINT REFERENCES users(id),
  event_type TEXT NOT NULL,
  status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  metadata JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL
);`,
    defaultRowCounts: {
      'public.tenants': 500,
      'public.users': 2000,
      'public.events': 35000,
    },
    recommendedIndexDdl:
      'CREATE INDEX idx_events_tenant_type_occurred ON events (tenant_id, event_type, occurred_at DESC) INCLUDE (duration_ms);',
    queryALabel: 'Non-Sargable Tenant Window (Baseline)',
    queryBLabel: 'Sargable Range + Composite Lookup (Optimized)',
    queryA: `SELECT
  t.slug,
  e.event_type,
  COUNT(*) AS event_count,
  ROUND(AVG(e.duration_ms)::numeric, 1) AS avg_duration_ms
FROM events e
JOIN tenants t ON t.id = e.tenant_id
WHERE e.tenant_id = 1
  AND LOWER(e.event_type) = 'api_call'
  AND EXTRACT(YEAR FROM e.occurred_at AT TIME ZONE 'UTC') = 2025
GROUP BY t.slug, e.event_type
ORDER BY event_count DESC;`,
    queryB: `SELECT
  t.slug,
  e.event_type,
  COUNT(*) AS event_count,
  ROUND(AVG(e.duration_ms)::numeric, 1) AS avg_duration_ms
FROM events e
JOIN tenants t ON t.id = e.tenant_id
WHERE e.tenant_id = 1
  AND e.event_type = 'api_call'
  AND e.occurred_at >= TIMESTAMPTZ '2025-01-01 00:00:00+00'
  AND e.occurred_at < TIMESTAMPTZ '2026-01-01 00:00:00+00'
GROUP BY t.slug, e.event_type
ORDER BY event_count DESC;`,
    scenarioNote:
      'Create the composite covering index on events (tenant_id, event_type, occurred_at DESC) INCLUDE (duration_ms), then compare Query A (expression-wrapped filters force Seq Scan) vs. Query B (Index Only Scan).',
  },
  {
    id: 'financial-ledger',
    name: 'Financial Ledger',
    subtitle: 'accounts, transactions, journal_entries',
    description:
      'Double-entry ledger schema with account hierarchies, monetary amounts, status skew, and posting timestamps.',
    ddl: `CREATE TABLE accounts (
  id BIGSERIAL PRIMARY KEY,
  account_code TEXT UNIQUE NOT NULL,
  account_name TEXT NOT NULL,
  account_type TEXT NOT NULL,
  currency TEXT NOT NULL,
  region TEXT NOT NULL,
  is_active BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE transactions (
  id BIGSERIAL PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES accounts(id),
  reference_code TEXT NOT NULL,
  status TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  fee_amount NUMERIC(10, 2) NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL,
  settled_at TIMESTAMPTZ
);

CREATE TABLE journal_entries (
  id BIGSERIAL PRIMARY KEY,
  transaction_id BIGINT NOT NULL REFERENCES transactions(id),
  account_id BIGINT NOT NULL REFERENCES accounts(id),
  entry_type TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  memo TEXT,
  created_at TIMESTAMPTZ NOT NULL
);`,
    defaultRowCounts: {
      'public.accounts': 2000,
      'public.transactions': 30000,
      'public.journal_entries': 40000,
    },
    recommendedIndexDdl:
      'CREATE INDEX idx_tx_status_posted_acct ON transactions (status, posted_at, account_id) INCLUDE (amount);',
    queryALabel: 'Non-Sargable Year Filter (Baseline)',
    queryBLabel: 'Sargable Range + Covering Index (Optimized)',
    queryA: `SELECT
  a.id AS account_id,
  a.account_code,
  COUNT(*) AS tx_count,
  SUM(t.amount) AS total_amount
FROM transactions t
JOIN accounts a ON a.id = t.account_id
WHERE LOWER(t.status) = 'pending'
  AND EXTRACT(YEAR FROM t.posted_at AT TIME ZONE 'UTC') = 2025
GROUP BY a.id, a.account_code
ORDER BY total_amount DESC, a.id ASC
LIMIT 25;`,
    queryB: `SELECT
  a.id AS account_id,
  a.account_code,
  COUNT(*) AS tx_count,
  SUM(t.amount) AS total_amount
FROM transactions t
JOIN accounts a ON a.id = t.account_id
WHERE t.status = 'pending'
  AND t.posted_at >= TIMESTAMPTZ '2025-01-01 00:00:00+00'
  AND t.posted_at < TIMESTAMPTZ '2026-01-01 00:00:00+00'
GROUP BY a.id, a.account_code
ORDER BY total_amount DESC, a.id ASC
LIMIT 25;`,
    scenarioNote:
      'Run A/B before creating an index (both Seq Scan), then add idx_tx_status_posted_acct on transactions (status, posted_at, account_id) INCLUDE (amount) and re-run to observe the Index Only Scan speedup.',
  },
  {
    id: 'logistics-tracking',
    name: 'Logistics Tracking',
    subtitle: 'carriers, packages, tracking_scans',
    description:
      'Parcel shipment tracking with carrier dimensions, composite package lookup patterns, and high-fanout scan histories.',
    ddl: `CREATE TABLE carriers (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  region TEXT NOT NULL,
  is_active BOOLEAN NOT NULL
);

CREATE TABLE packages (
  id BIGSERIAL PRIMARY KEY,
  carrier_id INTEGER NOT NULL REFERENCES carriers(id),
  tracking_number TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL,
  weight_kg NUMERIC(8, 2) NOT NULL,
  destination_region TEXT NOT NULL,
  shipped_at TIMESTAMPTZ NOT NULL,
  delivered_at TIMESTAMPTZ
);

CREATE TABLE tracking_scans (
  id BIGSERIAL PRIMARY KEY,
  package_id BIGINT NOT NULL REFERENCES packages(id),
  facility_code TEXT NOT NULL,
  scan_status TEXT NOT NULL,
  scanned_at TIMESTAMPTZ NOT NULL,
  notes TEXT
);`,
    defaultRowCounts: {
      'public.carriers': 100,
      'public.packages': 10000,
      'public.tracking_scans': 40000,
    },
    recommendedIndexDdl:
      'CREATE INDEX idx_scans_pkg_scanned_desc ON tracking_scans (package_id, scanned_at DESC) INCLUDE (scan_status, facility_code);',
    queryALabel: 'Correlated Subquery Latest Scan (Baseline)',
    queryBLabel: 'LATERAL Top-1 Index Lookup (Optimized)',
    queryA: `SELECT
  p.id AS package_id,
  p.tracking_number,
  p.destination_region,
  (
    SELECT ts.scan_status
    FROM tracking_scans ts
    WHERE ts.package_id = p.id
    ORDER BY ts.scanned_at DESC, ts.id DESC
    LIMIT 1
  ) AS latest_status
FROM packages p
WHERE p.carrier_id = 1
ORDER BY p.id ASC
LIMIT 50;`,
    queryB: `SELECT
  p.id AS package_id,
  p.tracking_number,
  p.destination_region,
  latest.scan_status AS latest_status
FROM packages p
LEFT JOIN LATERAL (
  SELECT ts.scan_status
  FROM tracking_scans ts
  WHERE ts.package_id = p.id
  ORDER BY ts.scanned_at DESC, ts.id DESC
  LIMIT 1
) AS latest ON TRUE
WHERE p.carrier_id = 1
ORDER BY p.id ASC
LIMIT 50;`,
    scenarioNote:
      'Add composite index idx_scans_pkg_scanned_desc on tracking_scans (package_id, scanned_at DESC) and optionally an index on packages (carrier_id, id) to eliminate repeated Seq Scans across 40,000 tracking scans.',
  },
];
