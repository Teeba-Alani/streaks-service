const { ZodError } = require('zod');
const AppError = require('../utils/AppError');
const { log } = require('../utils/logger');

const send = (res, req, status, code, message, details) =>
  res.status(status).json({
    error: { code, message, ...(details ? { details } : {}), requestId: req.requestId },
  });

const notFound = (req, res) => send(res, req, 404, 'NOT_FOUND', 'The requested resource was not found.');

// Contract 3.7: every error has exactly { error: { code, message, details?, requestId } } and never leaks
// stack traces, SQL, file paths or internal service names.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) return send(res, req, err.status, err.code, err.message, err.details);
  if (err instanceof ZodError)
    return send(res, req, 400, 'VALIDATION_ERROR', 'Some fields are invalid.',
      err.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })));
  if (err.type === 'entity.too.large') return send(res, req, 413, 'PAYLOAD_TOO_LARGE', 'The body is larger than 10 KB.');
  if (err.type === 'entity.parse.failed')
    return send(res, req, 400, 'VALIDATION_ERROR', 'Some fields are invalid.', [{ field: 'body', issue: 'Must be valid JSON.' }]);

  log({ level: 'error', requestId: req.requestId, message: err.message, stack: err.stack });
  return send(res, req, 500, 'INTERNAL_ERROR', 'Something went wrong.');
}

module.exports = { notFound, errorHandler };
