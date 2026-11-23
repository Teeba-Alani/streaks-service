/**
 * Daily job (contract-issues.md #8): store the result of challenges that have ended, so platform stats
 * (passed / failed) are complete even if nobody opened those challenges again.
 *
 * Limits, on purpose:
 *  - It only knows habits that have check-ins (a challenge nobody checked in at all is never stored).
 *  - There is no user time zone here, so it only touches challenges that ended at least 2 UTC days ago
 *    (then they are over in EVERY time zone). Newer ones are stored when their owner next opens them.
 *  - times_per_week challenges are skipped: their scoring depends on the user's week-start setting.
 */
const { addDays, todayInTimezone } = require('../domain/dates');
const { isWeekly } = require('../domain/habitModel');
const checkInRepo = require('../repositories/checkInRepo');
const habitService = require('./habitService');
const { progressFor } = require('./streakService');

async function finalizeEndedChallenges({ after, limit = 100, requestId }) {
  const utcToday = todayInTimezone('UTC');
  const cutoff = addDays(utcToday, -2);
  const rows = await checkInRepo.listFinalizeCandidates({ cutoff, after, limit });

  const byUser = new Map();
  for (const r of rows) {
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, []);
    byUser.get(r.user_id).push(r.habit_id);
  }

  let finalized = 0;
  for (const [userId, habitIds] of byUser) {
    const ctx = { userId, timezone: 'UTC', weekStartsOn: 'sunday', today: utcToday, requestId };
    const habits = await habitService.list(ctx, { ids: habitIds });      // 503 if habits-service is down: the job retries tomorrow
    const wanted = new Set(habitIds);                                    // only what we asked about, even if habits-service sends more
    const ended = habits.filter((h) => wanted.has(h.id) && h.type === 'challenge' && !isWeekly(h) && h.challenge.deadline <= cutoff);
    if (ended.length) { await progressFor(ctx, ended); finalized += ended.length; }   // progressFor stores the results
  }

  return { processed: rows.length, finalized, nextCursor: rows.length === limit ? rows[rows.length - 1].habit_id : null };
}

module.exports = { finalizeEndedChallenges };
