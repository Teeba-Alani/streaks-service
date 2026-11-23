/**
 * Contract 3.3. The gateway verifies the JWT and forwards:
 *   X-Internal-Token  proof the call came from the gateway / another service
 *   X-User-Id         UUID            X-User-Role  'user' | 'admin'
 *   X-User-Timezone   IANA zone       X-User-Week-Starts-On  'sunday' | 'monday' (proposed addition)
 */
const crypto = require('crypto');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const { buildCtx } = require('../utils/context');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Constant-time compare (hash first so both buffers have equal length). */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** EVERY route except /health: "Services reject any request without a valid X-Internal-Token with 401 UNAUTHENTICATED". */
function requireInternalToken(req, res, next) {
  if (!safeEqual(req.get('x-internal-token'), config.INTERNAL_TOKEN))
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  next();
}

/** /api/* : a logged-in USER. Admins are blocked on purpose (contract 7: admins never see private habit data). */
function requireUser(req, res, next) {
  const id = req.get('x-user-id');
  if (!id || !UUID_RE.test(id)) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  if (req.get('x-user-role') !== 'user')
    throw new AppError(403, 'FORBIDDEN', 'You are not allowed to do this.');
  req.ctx = buildCtx(req, id);
  next();
}

module.exports = { requireInternalToken, requireUser, UUID_RE };
