/**
 * CHALLENGE ENGINE (contract 4.8): "Challenges are not scored as streaks. They are scored as progress towards
 * the deadline."  Pure functions.
 *
 *   dueDaysTotal   due days between startDate and deadline
 *   dueDaysSoFar   due days that are finished (today only counts once it is done, like the streak engine)
 *   completedDays  due days that were completed
 *   completionRate completedDays / dueDaysSoFar, 2 decimals (0 if no day has passed)
 *   daysLeft       days from today to the deadline (0 once ended)
 *   result         null until the deadline passes, then 'passed' if completedDays/dueDaysTotal >= pass rate
 *
 * times_per_week challenges: the contract does not say what a "due day" is (contract-issues.md #6). Rule used:
 * each week contributes min(count, active days that week) due days, and min(done, target) completed days.
 * A week still in progress contributes min(done, target) to BOTH "so far" and "completed".
 */
const { addDays } = require('./dates');
const { isDayDue, isWeekly, challengeState } = require('./habitModel');
const { weekInfo, weekStarts } = require('./streakEngine');
const { CHALLENGE_PASS_RATE } = require('./constants');

const round2 = (x) => Math.round(x * 100) / 100;

function passes(completed, total) {
  // Integer maths: avoids float surprises like 0.7 * 100 = 70.00000000000001.
  return total > 0 && completed * 100 >= total * Math.round(CHALLENGE_PASS_RATE * 100);
}

/** @param storedResult 'passed' | 'failed' | undefined  (set-once value from streaks_challenge_results) */
function analyzeChallenge(h, checkins, ctx, storedResult) {
  const { today, weekStartsOn } = ctx;
  const { startDate, deadline } = h.challenge;
  const state = challengeState(h, today);
  let total = 0; let soFar = 0; let completed = 0;

  if (isWeekly(h)) {
    for (const ws of weekStarts(h, deadline, weekStartsOn)) {
      const w = weekInfo(h, checkins, ws, today, weekStartsOn);
      if (w.activeDays.length === 0) continue;
      total += w.target;
      const got = Math.min(w.done, w.target);
      if (w.closed) { soFar += w.target; completed += got; }
      else if (w.activeDays[0] <= today) { soFar += got; completed += got; } // week in progress
    }
  } else {
    for (let d = startDate; d <= deadline; d = addDays(d, 1)) {
      if (!isDayDue(h, d)) continue;
      total += 1;
      const done = checkins.has(d);
      if (d < today) { soFar += 1; if (done) completed += 1; }
      else if (d === today && done) { soFar += 1; completed += 1; }
    }
  }

  const daysLeft = state === 'ended' ? 0 : Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const computed = state === 'ended' ? (passes(completed, total) ? 'passed' : 'failed') : null;

  return {
    habitId: h.id, name: h.name, startDate, deadline, state,
    dueDaysTotal: total, dueDaysSoFar: soFar, completedDays: completed,
    completionRate: soFar > 0 ? round2(completed / soFar) : 0,
    daysLeft,
    result: state === 'ended' ? (storedResult || computed) : null,
  };
}

module.exports = { analyzeChallenge, passes };
