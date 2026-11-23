/** Contract 3.4: a body without Content-Type: application/json gets 415. */
const AppError = require('../utils/AppError');

function requireJsonContentType(req, res, next) {
  const hasBody = Number(req.get('content-length') || 0) > 0 || req.get('transfer-encoding');
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && hasBody && !req.is('application/json'))
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'The body must be JSON (Content-Type: application/json).');
  next();
}
module.exports = { requireJsonContentType };
