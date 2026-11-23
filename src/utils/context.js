/**
 * Request context passed to every service: who, when ("today" in THEIR time zone) and how their week works.
 * Built from the headers the gateway sets (contract 3.3). Services never take a user id from a public body/query.
 */
const { isValidTimezone, todayInTimezone } = require('../domain/dates');

function buildCtx(req, userId, tzOverride) {
  const tzRaw = req.get('x-user-timezone') || tzOverride || 'UTC';
  const timezone = isValidTimezone(tzRaw) ? tzRaw : 'UTC';
  const week = (req.get('x-user-week-starts-on') || '').toLowerCase();
  return {
    userId,
    timezone,
    // Needed for times_per_week; NOT in the contract's header list yet (contract-issues.md #5). Default sunday = contract 4.1 default.
    weekStartsOn: week === 'monday' ? 'monday' : 'sunday',
    today: todayInTimezone(timezone),
    requestId: req.requestId,
  };
}

module.exports = { buildCtx };
