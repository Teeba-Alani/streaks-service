/** Service-to-service endpoints (contract section 6). Callers are trusted services, so userId comes from the query. */
const AppError = require('../utils/AppError');
const { buildCtx } = require('../utils/context');
const streaks = require('../services/streakService');
const internal = require('../services/internalService');
const jobs = require('../services/jobService');

/** Builds the per-user context. The calling service must forward X-User-Timezone / X-User-Week-Starts-On
 *  (or ?timezone=), otherwise "today" would be computed in UTC (contract-issues.md #4). */
function ctxFor(req) {
  const { userId, timezone } = req.valid.query;
  const header = req.get('x-user-id');
  if (header && header !== userId) throw new AppError(403, 'FORBIDDEN', 'X-User-Id does not match userId.');
  return buildCtx(req, userId, timezone);
}

exports.checkins = async (req, res) => {
  const { userId, from, to } = req.valid.query;
  res.json(await internal.getCheckIns(userId, from, to));
};
exports.missedNotes = async (req, res) => {
  const { userId, from, to } = req.valid.query;
  res.json(await internal.getMissedNotes(userId, from, to));
};
exports.streaks = async (req, res) => res.json(await streaks.getStreaks(ctxFor(req)));
exports.challenges = async (req, res) => res.json(await streaks.getChallenges(ctxFor(req)));
exports.deleteHabit = async (req, res) => {
  await internal.deleteHabitData(req.valid.query.userId, req.valid.params.habitId);
  res.status(204).end();
};
exports.stats = async (req, res) => res.json(await internal.getStats(req.valid.query.range));

// Called once a day by the Lambda function (lambda/finalize-challenges). Safe to call again: it is idempotent.
exports.finalizeChallenges = async (req, res) => {
  res.json(await jobs.finalizeEndedChallenges({ ...req.valid.query, requestId: req.requestId }));
};
