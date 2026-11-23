/** Errors thrown on purpose. The error middleware turns them into the contract 3.7 JSON shape. */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details; // [{ field, issue }], only for VALIDATION_ERROR
  }
}

/** Shortcut for a single-field validation problem raised inside a service. */
AppError.validation = (field, issue) =>
  new AppError(400, 'VALIDATION_ERROR', 'Some fields are invalid.', [{ field, issue }]);

module.exports = AppError;
