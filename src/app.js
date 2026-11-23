const express = require('express');
const helmet = require('helmet');
const { pool } = require('./db/pool');
const requestContext = require('./middleware/requestContext');
const { requireInternalToken } = require('./middleware/auth');
const { requireJsonContentType } = require('./middleware/requestRules');
const routes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();
app.disable('x-powered-by');
app.use(requestContext);                    // X-Request-Id + structured logs
app.use(helmet());

// Health checks are the one thing reachable without the internal token (load balancers cannot send it).
app.get('/health', (req, res) => res.json({ status: 'ok', service: 'streaks-service' }));
app.get('/ready', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'ready' }); }
  catch { res.status(503).json({ status: 'database unavailable' }); }
});

app.use(requireInternalToken);              // contract 3.3: no valid X-Internal-Token => 401 on everything else
app.use(requireJsonContentType);            // contract 3.4: 415
app.use(express.json({ limit: '10kb' }));   // contract 3.4: 413 above 10 KB
app.use(routes);
app.use(notFound);
app.use(errorHandler);

module.exports = app;
