import { describe, expect, it } from 'vitest';
import { sanitizeDdl } from './ddlSanitizer';

describe('ddlSanitizer', () => {
  it('strips pg_dump --schema-only metadata while preserving CREATE TABLE and constraints', () => {
    const rawDump = `
--
-- PostgreSQL database dump
--
\\restrict abcdef123456
SET statement_timeout = 0;
SET lock_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET default_tablespace = '';
SET default_table_access_method = heap;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';

CREATE TABLE public.accounts (
    id bigint NOT NULL,
    code text NOT NULL,
    balance numeric(12,2) DEFAULT 0.00 NOT NULL
) TABLESPACE pg_default;

ALTER TABLE public.accounts OWNER TO prod_app_role;

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id) USING INDEX TABLESPACE pg_default;

CREATE INDEX idx_accounts_code ON public.accounts USING btree (code) TABLESPACE fast_ssd;

ALTER INDEX public.idx_accounts_code SET TABLESPACE pg_default;
\\unrestrict abcdef123456
`;

    const result = sanitizeDdl(rawDump, true);

    expect(result.removedCount).toBeGreaterThanOrEqual(14);
    expect(result.removedCategories).toContain('SET directives');
    expect(result.removedCategories).toContain('pg_catalog.set_config calls');
    expect(result.removedCategories).toContain('OWNER TO statements');
    expect(result.removedCategories).toContain('CREATE EXTENSION statements');
    expect(result.removedCategories).toContain('TABLESPACE directives');
    expect(result.removedCategories).toContain('psql meta-commands');

    // Noise must be gone
    expect(result.sanitizedSql).not.toMatch(/\bSET\s+statement_timeout/i);
    expect(result.sanitizedSql).not.toMatch(/set_config/i);
    expect(result.sanitizedSql).not.toMatch(/OWNER\s+TO/i);
    expect(result.sanitizedSql).not.toMatch(/CREATE\s+EXTENSION/i);
    expect(result.sanitizedSql).not.toMatch(/TABLESPACE/i);
    expect(result.sanitizedSql).not.toMatch(/\\restrict/i);

    // Valid DDL must remain intact
    expect(result.sanitizedSql).toContain('CREATE TABLE public.accounts');
    expect(result.sanitizedSql).toContain('ADD CONSTRAINT accounts_pkey PRIMARY KEY (id)');
    expect(result.sanitizedSql).toContain('CREATE INDEX idx_accounts_code ON public.accounts USING btree (code)');
  });

  it('preserves string literals and comments containing SQL keywords like TABLESPACE or SET', () => {
    const ddl = `
CREATE TABLE audit_notes (
  id SERIAL PRIMARY KEY,
  note TEXT DEFAULT 'SET default_tablespace and TABLESPACE pg_default are literals' NOT NULL
);
`;

    const result = sanitizeDdl(ddl, true);

    expect(result.removedCount).toBe(0);
    expect(result.sanitizedSql).toContain(
      "'SET default_tablespace and TABLESPACE pg_default are literals'"
    );
  });

  it('returns raw DDL untouched when sanitizer is disabled', () => {
    const raw = `SET lock_timeout = 0;\nCREATE TABLE t (id INT PRIMARY KEY);`;
    const result = sanitizeDdl(raw, false);

    expect(result.removedCount).toBe(0);
    expect(result.sanitizedSql).toBe(raw);
  });

  it('warns when input contains only pg_dump metadata and no table DDL', () => {
    const onlyNoise = `
SET statement_timeout = 0;
SELECT pg_catalog.set_config('search_path', '', false);
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
`;
    const result = sanitizeDdl(onlyNoise, true);

    expect(result.sanitizedSql).toBe('');
    expect(result.removedCount).toBe(3);
    expect(result.warnings.length).toBe(1);
  });

  it('preserves columns named tablespace and ALTER TABLE defaults mentioning OWNER TO', () => {
    const ddl = `
CREATE TABLESPACE fast_ssd LOCATION '/data';
CREATE TABLE nodes (
  id INT PRIMARY KEY,
  tablespace TEXT NOT NULL
);
ALTER TABLE nodes ADD COLUMN note TEXT DEFAULT 'Transfer owner to admin';
`;

    const result = sanitizeDdl(ddl, true);

    expect(result.sanitizedSql).not.toMatch(/CREATE\s+TABLESPACE/i);
    expect(result.sanitizedSql).toContain('tablespace TEXT NOT NULL');
    expect(result.sanitizedSql).toContain(
      "ALTER TABLE nodes ADD COLUMN note TEXT DEFAULT 'Transfer owner to admin';"
    );
  });

  it('handles E-escaped string literals, strips GRANT/REVOKE/CREATE SCHEMA public, and preserves non-empty search_path', () => {
    const ddl = `
CREATE SCHEMA public;
CREATE SCHEMA analytics;
SET search_path TO analytics, public;
SET search_path = '';
CREATE TABLE notes (
  id INT PRIMARY KEY,
  body TEXT DEFAULT E'can\\'t; SET x = 1' NOT NULL
);
GRANT SELECT ON TABLE notes TO readonly_prod;
REVOKE ALL ON TABLE notes FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA analytics GRANT SELECT ON TABLES TO readonly_prod;
`;

    const result = sanitizeDdl(ddl, true);

    expect(result.sanitizedSql).not.toMatch(/CREATE\s+SCHEMA\s+public/i);
    expect(result.sanitizedSql).toContain('CREATE SCHEMA analytics;');
    expect(result.sanitizedSql).toContain('SET search_path TO analytics, public;');
    expect(result.sanitizedSql).not.toContain("SET search_path = ''");
    expect(result.sanitizedSql).toContain("DEFAULT E'can\\'t; SET x = 1'");
    expect(result.sanitizedSql).not.toMatch(/\bGRANT\b/i);
    expect(result.sanitizedSql).not.toMatch(/\bREVOKE\b/i);
    expect(result.sanitizedSql).not.toMatch(/ALTER\s+DEFAULT\s+PRIVILEGES/i);
  });
});
