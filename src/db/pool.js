/**
 * Neon connection pool.
 *  - Use the POOLED connection string (host has "-pooler"): PgBouncer multiplexes connections.
 *  - Neon auto-suspends idle compute; the first query after a pause can take a second or two, so the connection
 *    timeout is generous and `query` retries once on connection-level failures (all writes are idempotent).
 */
const { Pool, types } = require('pg');
const config = require('../config/env');

// DATABASE_URL=memory -> in-process test database, no Postgres needed (see memoryDb.js).
if (config.DATABASE_URL === 'memory') {
  if (config.NODE_ENV === 'production') throw new Error('DATABASE_URL=memory is not allowed in production');
  module.exports = require('./memoryDb');
  return;
}

// `pg` turns DATE into a JS Date in the SERVER's time zone, which silently shifts days. Keep 'YYYY-MM-DD' strings.
types.setTypeParser(1082, (v) => v);

const pool = new Pool({
  connectionString: config.DATABASE_URL,
  ssl: /neon\.tech/.test(config.DATABASE_URL) ? { rejectUnauthorized: true } : undefined,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});
pool.on('error', (err) => console.error('[pg] idle client error:', err.message));

const RETRYABLE = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', '57P01', '08006', '08003']);

async function query(text, params) {
  try {
    return await pool.query(text, params);
  } catch (err) {
    if (!(RETRYABLE.has(err.code) || /Connection terminated|timeout/i.test(err.message))) throw err;
    await new Promise((r) => setTimeout(r, 500));
    return pool.query(text, params);
  }
}

module.exports = { pool, query };
