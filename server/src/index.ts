import 'dotenv/config';
import { createApp } from './app.js';
import { closePool, getDatabaseStatus } from './core/db/pool.js';
import { runMigrations } from './core/db/migrations.js';
import { seedWarehouse } from './core/db/seed.js';

const PORT = Number(process.env.PORT || 8080);

async function bootstrap(): Promise<void> {
  console.log('[databench] Running database migrations...');
  await runMigrations();

  console.log('[databench] Checking synthetic warehouse seed state...');
  const seedResult = await seedWarehouse();
  if (seedResult.seeded) {
    console.log(
      `[databench] Seeded warehouse in ${seedResult.durationMs} ms:`,
      seedResult.counts
    );
  } else {
    console.log(
      `[databench] Warehouse already seeded (${seedResult.counts.orders} orders, ${seedResult.counts.order_items} order_items).`
    );
  }

  const status = await getDatabaseStatus();
  console.log(
    `[databench] Connected to PostgreSQL ${status.postgresVersion} (${status.totalWarehouseRows.toLocaleString('en-US')} warehouse rows, ${status.databaseSizePretty}).`
  );

  const app = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[databench] Server listening on http://localhost:${PORT}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[databench] Received ${signal}, shutting down cleanly...`);
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[databench] Fatal startup error:', err);
  process.exit(1);
});
