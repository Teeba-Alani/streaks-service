const AppError = require('../utils/AppError');

/** zod issues -> contract details: [{ field, issue }]. Unknown body fields become one entry each (contract 3.4). */
function toDetails(issues) {
  const out = [];
  for (const i of issues) {
    if (i.code === 'unrecognized_keys') {
      for (const k of i.keys) out.push({ field: [...i.path, k].join('.'), issue: 'Unknown field.' });
    } else {
      out.push({ field: i.path.join('.') || 'body', issue: i.message });
    }
  }
  return out;
}

/**
 * validate({ params, query, body }) with zod schemas. Parsed values land in req.valid.* (Express 5's
 * req.query is read-only). Body schemas use .strict() so unknown fields are REJECTED, not ignored.
 */
const validate = (schemas) => (req, res, next) => {
  req.valid = {};
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue;
    const result = schemas[part].safeParse(part === 'body' ? req.body ?? {} : req[part]);
    if (!result.success)
      throw new AppError(400, 'VALIDATION_ERROR', 'Some fields are invalid.', toDetails(result.error.issues));
    req.valid[part] = result.data;
  }
  next();
};

module.exports = validate;
