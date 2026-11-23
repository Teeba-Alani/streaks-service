/** Function 1: today's checklist. habits-service says what is due; we say what is done. */
const AppError = require('../utils/AppError');
const { addDays } = require('../domain/dates');
const { MAX_PAST_DAYS } = require('../domain/constants');
const { analyzeStreak, weekInfo, isDueForCheckin } = require('../domain/streakEngine');
const { analyzeChallenge } = require('../domain/challengeEngine');
const { isWeekly } = require('../domain/habitModel');
const habitService = require('./habitService');
const checkInRepo = require('../repositories/checkInRepo');

const EMPTY = new Map();

/** Contract 5.3: date is today or at most 7 days in the past, never the future => otherwise 400. */
function assertDateInWindow(date, today) {
  if (date > today) throw AppError.validation('date', 'Cannot be in the future.');
  if (date < addDays(today, -MAX_PAST_DAYS))
    throw AppError.validation('date', `Cannot be more than ${MAX_PAST_DAYS} days in the past.`);
}

async function getChecklist(ctx, date) {
  assertDateInWindow(date, ctx.today);

  const due = await habitService.listDue(ctx, date);   // 503 if habits-service is down
  const all = await checkInRepo.mapByHabit(ctx.userId, due.map((h) => h.id));

  const items = [];
  for (const h of due) {
    const checkins = all.get(h.id) || EMPTY;
    const done = checkins.has(date);

    // times_per_week: habits-service cannot know the week's progress (it does not own check-ins), so it lists
    // them every day. We hide the ones whose weekly target is already met, unless done on this very day
    // (so the user can still see and undo today's tick).
    if (isWeekly(h) && !done && !isDueForCheckin(h, checkins, date, ctx)) continue;

    let weekProgress = null;
    if (isWeekly(h)) {
      const w = weekInfo(h, checkins, date, ctx.today, ctx.weekStartsOn);
      weekProgress = { done: w.done, target: w.target };
    }

    let currentStreak = null; let challenge = null;
    if (h.type === 'challenge') {
      const p = analyzeChallenge(h, checkins, ctx);
      challenge = { deadline: p.deadline, daysLeft: p.daysLeft, completionRate: p.completionRate };
    } else {
      currentStreak = analyzeStreak(h, checkins, ctx).currentStreak;
    }

    items.push({
      habitId: h.id, name: h.name, type: h.type, category: h.category,
      done, checkinId: done ? checkins.get(date) : null,
      currentStreak, challenge, weekProgress,
    });
  }

  return { date, items, summary: { due: items.length, done: items.filter((i) => i.done).length } };
}

module.exports = { getChecklist, assertDateInWindow };
