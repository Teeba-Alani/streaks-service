const { loadSecrets } = require('./config/loadSecrets');
const { initLogging, closeLogging } = require('./utils/logger');

(async () => {
  // Secrets first: config/env.js validates process.env the moment it is required.
  await loadSecrets();
  await initLogging();            // CloudWatch Logs, only if CLOUDWATCH_LOG_GROUP is set

  const app = require('./app');
  const config = require('./config/env');
  const { pool } = require('./db/pool');

  const server = app.listen(config.PORT, () =>
    console.log(`streaks-service listening on :${config.PORT} [${config.NODE_ENV}]`));

  // Graceful shutdown: stop taking requests, finish in-flight ones, close DB connections.
  function shutdown(signal) {
    console.log(`${signal} received, shutting down...`);
    server.close(async () => { await closeLogging(); await pool.end(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
})().catch((err) => { console.error(err.message); process.exit(1); });
