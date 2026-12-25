import { describe, expect, it } from 'vitest';
import { validateReadOnlySql } from '../src/modules/sql-lab/sqlValidator.js';

describe('sqlValidator security and syntax validation', () => {
  describe('accepts valid read-only queries', () => {
    it('accepts basic SELECT with optional trailing semicolon', () => {
      const res = validateReadOnlySql('SELECT id, total_amount FROM warehouse.orders LIMIT 10;');
      expect(res.valid).toBe(true);
      expect(res.normalizedSql).toBe('SELECT id, total_amount FROM warehouse.orders LIMIT 10');
    });

    it('accepts CTEs (WITH ... SELECT) and window functions', () => {
      const sql = `
        WITH ranked AS (
          SELECT
            customer_id,
            id,
            ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) AS rn
          FROM warehouse.orders
        )
        SELECT * FROM ranked WHERE rn = 1 LIMIT 25
      `;
      const res = validateReadOnlySql(sql);
      expect(res.valid).toBe(true);
    });

    it('accepts string literals that contain SQL keywords or semicolons', () => {
      const sql = `
        SELECT id, status
        FROM warehouse.orders
        WHERE status != 'DROP; DELETE FROM orders'
          AND region != 'pg_sleep'
        LIMIT 5
      `;
      const res = validateReadOnlySql(sql);
      expect(res.valid).toBe(true);
    });

    it('accepts harmless comments around valid SELECT statements', () => {
      const sql = `
        -- Annual revenue query
        /* Computes 2025 regional totals */
        SELECT region, SUM(total_amount) AS rev
        FROM warehouse.orders
        WHERE EXTRACT(YEAR FROM created_at) = 2025
        GROUP BY region
      `;
      const res = validateReadOnlySql(sql);
      expect(res.valid).toBe(true);
    });

    it('accepts SUBSTRING(... FROM ... FOR ...) without tripping FOR UPDATE check', () => {
      const sql = `SELECT SUBSTRING(email FROM 1 FOR 8) AS prefix FROM warehouse.customers LIMIT 5`;
      const res = validateReadOnlySql(sql);
      expect(res.valid).toBe(true);
    });
  });

  describe('rejects DDL, DML, and stacked statements', () => {
    const forbiddenCases = [
      ['DROP TABLE', 'DROP TABLE warehouse.orders'],
      ['DELETE', 'DELETE FROM warehouse.orders WHERE id = 1'],
      ['UPDATE', "UPDATE warehouse.orders SET status = 'cancelled' WHERE id = 1"],
      ['INSERT', "INSERT INTO warehouse.products (id, sku) VALUES (9999, 'X')"],
      ['CREATE INDEX', 'CREATE INDEX evil ON warehouse.orders(id)'],
      ['ALTER TABLE', 'ALTER TABLE warehouse.orders DROP COLUMN status'],
      ['TRUNCATE', 'TRUNCATE warehouse.orders'],
      ['GRANT', 'GRANT ALL ON warehouse.orders TO PUBLIC'],
      ['COPY', "COPY warehouse.orders TO '/tmp/leak.csv'"],
      ['VACUUM', 'VACUUM warehouse.orders'],
      ['SET statement_timeout', "SET statement_timeout = '0'"],
      ['SELECT INTO', 'SELECT * INTO warehouse.stolen FROM warehouse.orders'],
      ['WITH data-modifying CTE', 'WITH d AS (DELETE FROM warehouse.orders RETURNING *) SELECT * FROM d'],
      ['WITH UPDATE CTE', "WITH u AS (UPDATE warehouse.orders SET status='x' RETURNING *) SELECT * FROM u"],
      ['Stacked query with DROP', 'SELECT 1; DROP TABLE warehouse.orders'],
      ['Stacked SELECT queries', 'SELECT 1; SELECT 2'],
      ['Double trailing semicolons', 'SELECT 1;;'],
      ['Row locking FOR UPDATE', 'SELECT * FROM warehouse.orders LIMIT 10 FOR UPDATE'],
      ['Row locking FOR SHARE', 'SELECT * FROM warehouse.orders LIMIT 10 FOR SHARE'],
    ] as const;

    for (const [label, sql] of forbiddenCases) {
      it(`rejects ${label}`, () => {
        const res = validateReadOnlySql(sql);
        expect(res.valid).toBe(false);
        expect(res.reason).toBeTruthy();
      });
    }
  });

  describe('rejects dangerous admin functions and system catalog abuse', () => {
    const dangerousCases = [
      ['pg_sleep', 'SELECT pg_sleep(5)'],
      ['schema-qualified pg_sleep', 'SELECT pg_catalog.pg_sleep(5)'],
      ['quoted pg_sleep', 'SELECT "pg_sleep"(5)'],
      ['pg_sleep_for', "SELECT pg_sleep_for('5 seconds')"],
      ['pg_read_file', "SELECT pg_read_file('/etc/passwd')"],
      ['pg_ls_dir', "SELECT pg_ls_dir('.')"],
      ['pg_terminate_backend', 'SELECT pg_terminate_backend(12345)'],
      ['dblink', "SELECT * FROM dblink('host=evil', 'SELECT 1') AS t(a int)"],
      ['set_config', "SELECT set_config('statement_timeout', '0', false)"],
      ['lo_import', "SELECT lo_import('/etc/passwd')"],
      ['pg_shadow access', 'SELECT * FROM pg_shadow'],
      ['pg_stat_activity access', 'SELECT * FROM pg_stat_activity'],
      ['Unicode-escaped set_config', 'SELECT U&"set_\\0063onfig"(\'statement_timeout\', \'0\', false)'],
      ['Unicode-escaped pg_advisory_lock', 'SELECT U&"pg_advisory_\\006cock"(8429103)'],
      ['Unicode-escaped pg_stat_activity', 'SELECT * FROM U&"pg_stat_\\0061ctivity"'],
      ['Unicode-escaped string literal', "SELECT U&'hello\\0020world'"],
      ['UESCAPE clause', "SELECT 'abc' UESCAPE '!'"],
      ['query_to_xmlschema dynamic SQL', "SELECT query_to_xmlschema('SELECT 1', true, false, '')"],
      ['table_to_xmlschema', "SELECT table_to_xmlschema('warehouse.orders', true, false, '')"],
      ['table_to_xml_and_xmlschema', "SELECT table_to_xml_and_xmlschema('warehouse.orders', true, false, '')"],
      ['schema_to_xml', "SELECT schema_to_xml('warehouse', true, false, '')"],
      ['database_to_xmlschema', "SELECT database_to_xmlschema(true, false, '')"],
      ['cursor_to_xmlschema', "SELECT cursor_to_xmlschema('c', true, false, '')"],
      ['pg_advisory_xact_lock_shared', 'SELECT pg_advisory_xact_lock_shared(8429103)'],
      ['pg_try_advisory_xact_lock', 'SELECT pg_try_advisory_xact_lock(8429103)'],
      ['pg_ls_logdir', 'SELECT pg_ls_logdir()'],
      ['pg_ls_waldir', 'SELECT pg_ls_waldir()'],
    ] as const;

    for (const [label, sql] of dangerousCases) {
      it(`rejects ${label}`, () => {
        const res = validateReadOnlySql(sql);
        expect(res.valid).toBe(false);
        expect(res.reason).toBeTruthy();
      });
    }
  });

  describe('rejects comment obfuscation, dollar quotes, and malformed input', () => {
    it('rejects leading block comment hiding DROP', () => {
      const res = validateReadOnlySql('/* SELECT 1 */ DROP TABLE warehouse.orders');
      expect(res.valid).toBe(false);
    });

    it('rejects line comment hiding DELETE', () => {
      const res = validateReadOnlySql('-- SELECT * FROM warehouse.orders\nDELETE FROM warehouse.orders');
      expect(res.valid).toBe(false);
    });

    it('rejects block comment hiding stacked DML', () => {
      const res = validateReadOnlySql('SELECT 1 /* harmless */ ; DROP TABLE warehouse.orders');
      expect(res.valid).toBe(false);
    });

    it('rejects nested comment hiding DML inside CTE', () => {
      const res = validateReadOnlySql(
        'WITH x AS (/* outer /* inner */ */ DELETE FROM warehouse.orders RETURNING id) SELECT * FROM x'
      );
      expect(res.valid).toBe(false);
    });

    it('rejects dollar-quoted strings', () => {
      const res = validateReadOnlySql('SELECT $$hello$$');
      expect(res.valid).toBe(false);
    });

    it('rejects unclosed block comments and strings', () => {
      expect(validateReadOnlySql('SELECT 1 /* unclosed').valid).toBe(false);
      expect(validateReadOnlySql("SELECT 'unclosed").valid).toBe(false);
    });

    it('rejects empty or comment-only input', () => {
      expect(validateReadOnlySql('').valid).toBe(false);
      expect(validateReadOnlySql('   -- just a comment').valid).toBe(false);
    });
  });
});
