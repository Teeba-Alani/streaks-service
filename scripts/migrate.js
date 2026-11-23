/**
 * Minimal migration runner: applies migrations/*.sql in filename order, once each.
 * Uses the DIRECT Neon connection string (the PgBouncer pooler can break DDL).
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

(async () => {
  const url = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL_DIRECT (or DATABASE_URL)');
  if (url === 'memory') { console.log('DATABASE_URL=memory: tables are created automatically when the service starts. Nothing to migrate.'); return; }

  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query(`CREATE TABLE IF NOT EXISTS streaks_schema_migrations (
    name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);

  const dir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    const { rowCount } = await client.query('SELECT 1 FROM streaks_schema_migrations WHERE name = $1', [file]);
    if (rowCount) continue;
    console.log(`Applying ${file} ...`);
    try {
      await client.query('BEGIN'); // each migration is all-or-nothing
      await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      await client.query('INSERT INTO streaks_schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
  console.log('Migrations up to date.');
  await client.end();
})().catch((e) => { console.error(e); process.exit(1); });
