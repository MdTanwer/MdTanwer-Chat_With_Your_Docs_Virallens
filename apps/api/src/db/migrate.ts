import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { env } from '../config/env.ts';
import { logger } from '../config/logger.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, 'migrations');

function extractCredentials(
  connectionString: string,
  fallbackUser: string
): { username: string; password: string } {
  const url = new URL(connectionString);
  return {
    username: decodeURIComponent(url.username || fallbackUser),
    password: decodeURIComponent(url.password || ''),
  };
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

const MIGRATION_LOCK_ID = 42_000_001;

async function ensureRole(
  client: PoolClient,
  username: string,
  password?: string
): Promise<void> {
  const { rows } = await client.query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists',
    [username]
  );

  const ident = quoteIdent(username);
  if (!rows[0]?.exists) {
    if (password) {
      await client.query(
        `CREATE ROLE ${ident} LOGIN PASSWORD ${quoteLiteral(password)}`
      );
    } else {
      await client.query(`CREATE ROLE ${ident} NOLOGIN`);
    }
  } else if (password) {
    await client.query(
      `ALTER ROLE ${ident} WITH LOGIN PASSWORD ${quoteLiteral(password)}`
    );
  }
}

export async function runMigrations(): Promise<void> {
  const migrationUrl = env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL;
  const pool = new Pool({ connectionString: migrationUrl });
  pool.on('error', (err) => {
    logger.error({ err }, 'Unexpected migration pool error');
  });

  try {
    const client = await pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
      try {
        const appCreds = extractCredentials(env.DATABASE_URL, 'app_user');
        await ensureRole(client, appCreds.username, appCreds.password);

        if (env.PGBOSS_DATABASE_URL) {
          const bossCreds = extractCredentials(
            env.PGBOSS_DATABASE_URL,
            'pgboss_user'
          );
          await ensureRole(client, bossCreds.username, bossCreds.password);
        } else {
          // Schema ownership in 001_initial.sql only requires the role to exist; no hardcoded password.
          await ensureRole(client, 'pgboss_user');
        }

        await client.query(`
          CREATE TABLE IF NOT EXISTS schema_migrations (
            id TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);

        const entries = await fs.readdir(migrationsDir);
        const sqlFiles = entries.filter((name) => name.endsWith('.sql')).sort();

        for (const file of sqlFiles) {
          const applied = await client.query<{ id: string }>(
            'SELECT id FROM schema_migrations WHERE id = $1',
            [file]
          );
          if (applied.rowCount && applied.rowCount > 0) {
            continue;
          }

          const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
          await client.query('BEGIN');
          try {
            await client.query(sql);
            await client.query(
              'INSERT INTO schema_migrations (id) VALUES ($1)',
              [file]
            );
            await client.query('COMMIT');
            logger.info({ migration: file }, 'Applied database migration');
          } catch (err) {
            await client.query('ROLLBACK');
            throw err;
          }
        }
      } finally {
        await client
          .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID])
          .catch(() => undefined);
      }
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runMigrations()
    .then(() => {
      logger.info('Database migrations complete');
      process.exit(0);
    })
    .catch((err) => {
      logger.error({ err }, 'Database migration failed');
      process.exit(1);
    });
}
