/** One X-Request-Id per request (contract 3.3), echoed back and written in every log line. */
const crypto = require('crypto');
const config = require('../config/env');
const { log } = require('../utils/logger');

function requestContext(req, res, next) {
  req.requestId = req.get('x-request-id') || crypto.randomUUID();
  res.set('X-Request-Id', req.requestId);
  const started = Date.now();
  res.on('finish', () => {
    if (config.NODE_ENV === 'test') return;
    // Structured JSON, one line per request. Never log bodies, tokens or headers.
    log({
      requestId: req.requestId, method: req.method, path: req.path,
      status: res.statusCode, ms: Date.now() - started, userId: req.ctx?.userId,
    });
  });
  next();
}
module.exports = requestContext;
