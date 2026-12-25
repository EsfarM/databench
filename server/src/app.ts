import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { getDatabaseStatus } from './core/db/pool.js';
import { createApiLimiter } from './core/middleware/rateLimit.js';
import { errorHandler } from './core/middleware/errorHandler.js';
import { createSqlLabRouter } from './modules/sql-lab/routes.js';
import { createWarehouseRouter } from './modules/warehouse/routes.js';

interface BackendModuleRegistration {
  id: string;
  basePath: string;
  createRouter: () => Router;
}

const BACKEND_MODULES: BackendModuleRegistration[] = [
  {
    id: 'sql-lab',
    basePath: '/api/sql-lab',
    createRouter: createSqlLabRouter,
  },
  {
    id: 'warehouse',
    basePath: '/api/warehouse',
    createRouter: createWarehouseRouter,
  },
];

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(cors());
  app.use(express.json({ limit: '256kb' }));
  app.use('/api', createApiLimiter());

  // Health & workbench status endpoint
  app.get('/api/health', async (_req, res, next) => {
    try {
      const database = await getDatabaseStatus();
      res.json({
        status: 'ok',
        service: 'databench',
        uptimeSeconds: Math.round(process.uptime()),
        modules: BACKEND_MODULES.map((m) => ({ id: m.id, basePath: m.basePath })),
        database,
      });
    } catch (err) {
      next(err);
    }
  });

  // Mount registered workbench modules
  for (const mod of BACKEND_MODULES) {
    app.use(mod.basePath, mod.createRouter());
  }

  // Serve compiled frontend assets in production / single-container mode
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDistPath = path.resolve(__dirname, '../..', 'client/dist');

  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      if (req.path.startsWith('/assets/')) {
        res.status(404).type('text/plain').send('Asset not found');
        return;
      }
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  app.use('/api/*', (_req, res) => {
    res.status(404).json({
      error: 'API route not found.',
      code: 'NOT_FOUND',
    });
  });

  app.use(errorHandler);

  return app;
}
