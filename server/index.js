import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMongoStore } from './stores/mongoStore.js';
import { createDashboardRouter } from './routes/dashboard.js';
import { createPartiesRouter } from './routes/parties.js';
import { createStatementsRouter } from './routes/statements.js';
import { createSettingsRouter } from './routes/settings.js';

export function isConfiguredMongoUri(uri) {
  if (!uri || typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  if (trimmed.includes('<db_password>') || trimmed.includes('<password>')) return false;
  return trimmed.startsWith('mongodb://') || trimmed.startsWith('mongodb+srv://');
}

export async function createApp({ dataDir, mongoUri, mongoDbName } = {}) {
  const effectiveUri = mongoUri !== undefined ? mongoUri : (dataDir ? '' : process.env.MONGODB_URI);
  const effectiveDbName = mongoDbName || process.env.MONGODB_DB_NAME || 'party_ledger';
  const resolvedDataDir = dataDir || path.resolve(process.cwd(), 'data');

  let store;
  let dbStatus;

  if (isConfiguredMongoUri(effectiveUri)) {
    store = await createMongoStore(effectiveUri, {
      dbName: effectiveDbName,
      dataDir: resolvedDataDir
    });

    // If local SQLite database exists from before Atlas setup, migrate it automatically once when Atlas is empty
    const localDbFile = path.join(resolvedDataDir, 'ledger.db');
    let migrated = false;
    if (fs.existsSync(localDbFile)) {
      try {
        const { createSqliteStore } = await import('./stores/sqliteStore.js');
        const localStore = createSqliteStore(resolvedDataDir);
        try {
          const backup = await localStore.exportBackup();
          migrated = await store.seedFromBackupIfEmpty(backup);
        } finally {
          localStore.close();
        }
      } catch (err) {
        console.warn('[DB] Skipping optional SQLite migration:', err.message);
      }
    }

    dbStatus = {
      engine: 'mongodb',
      dbName: effectiveDbName,
      atlasConfigured: true,
      migratedFromSqlite: migrated
    };
    console.log(`[DB] Connected to MongoDB Atlas (database: "${effectiveDbName}")${migrated ? ' — migrated existing local data!' : ''}`);
  } else {
    const { createSqliteStore } = await import('./stores/sqliteStore.js');
    store = createSqliteStore(resolvedDataDir);
    const hasPlaceholder = Boolean(effectiveUri && effectiveUri.includes('<db_password>'));
    dbStatus = {
      engine: 'sqlite',
      dbName: 'ledger.db',
      atlasConfigured: false,
      needsPasswordInEnv: hasPlaceholder
    };
    if (hasPlaceholder) {
      console.log('[DB] Running on local SQLite fallback. Replace <db_password> in .env to connect to MongoDB Atlas.');
    }
  }

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      database: dbStatus
    });
  });

  app.use('/api/dashboard', createDashboardRouter(store));
  app.use('/api/parties', createPartiesRouter(store));
  app.use('/api/statements', createStatementsRouter(store));
  app.use('/api/settings', createSettingsRouter(store));

  // Serve built React frontend in production if dist/ exists
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    console.error('[Server Error]', err);
    res.status(err.status || 500).json({
      error: err.message || 'An unexpected server error occurred.'
    });
  });

  return { app, store, dbStatus };
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const port = Number(process.env.PORT || 3001);
  createApp()
    .then(({ app }) => {
      app.listen(port, () => {
        console.log(`Party Ledger API & Server listening on http://localhost:${port}`);
      });
    })
    .catch((err) => {
      console.error('[Startup Error] Failed to initialize database/server:', err.message);
      process.exit(1);
    });
}
