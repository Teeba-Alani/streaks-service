/**
 * In-memory database for LOCAL TESTING ONLY: set DATABASE_URL=memory and no Postgres / Neon is needed.
 * It is real Postgres compiled to WebAssembly (PGlite), so the SQL, constraints and migrations behave like
 * the real thing. Data disappears when the process stops. Never use it in production.
 *
 * It exposes the same { pool, query } interface as db/pool.js, so no other file knows which one is in use.
 */
const fs = require('fs');
const path = require('path');

let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = (async () => {
      // devDependency: it is not installed in the Docker image (`npm ci --omit=dev`) on purpose.
      const { PGlite } = require('@electric-sql/pglite');
      // Same fix as db/pool.js: keep DATE columns as 'YYYY-MM-DD' strings (OID 1082), not JS Dates.
      const db = new PGlite({ parsers: { 1082: (v) => v } });

      const dir = path.join(__dirname, '..', '..', 'migrations');
      for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort())
        await db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));   // tables are created automatically
      console.log('Using the IN-MEMORY database (DATABASE_URL=memory). Data is lost when the service stops.');
      return db;
    })();
  }
  return dbPromise;
}

const query = async (text, params) => (await open()).query(text, params);

const pool = {
  query,
  end: async () => { if (dbPromise) { const db = await dbPromise; await db.close(); dbPromise = null; } },
  on: () => {},
};

module.exports = { pool, query };
