import { Client } from 'pg';
import { E2E_DB_NAME } from './setup-env';

/** Creates the dedicated e2e database if it does not exist yet. Never touches any other database. */
export async function ensureE2eDatabase(): Promise<void> {
  const admin = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: 'postgres',
  });
  await admin.connect();
  try {
    const exists = await admin.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [E2E_DB_NAME],
    );
    if (exists.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${E2E_DB_NAME}"`);
    }
  } finally {
    await admin.end();
  }
}
