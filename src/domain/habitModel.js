/**
 * Turns a Habit from habits-service (contract 4.3) into the shape the engines use, and answers
 * "is this habit active / due on this date?". Pure functions, no I/O.
 *
 * The contract's Habit does not (yet) carry everything streak maths needs. This module reads the missing
 * pieces as OPTIONAL fields and falls back to a best guess when they are absent (see contract-issues.md):
 *   - startDate     : first local day of a normal habit        (fallback: createdAt in the user's time zone)
 *   - pausedPeriods : [{ from, to|null }] past + current pauses (fallback: paused from today onwards)
 */
const { addDays, weekday, dateInTimezone } = require('./dates');

const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function normalizeSchedule(s) {
  if (s?.type === 'weekdays') return { type: 'weekdays', days: (s.days || []).map((d) => DAY_INDEX[d]) };
  if (s?.type === 'times_per_week') return { type: 'times_per_week', count: s.count };
  return { type: 'daily' };
}

/** @param raw  Habit object from habits-service   @param ctx { today, timezone } */
function normalizeHabit(raw, ctx) {
  const isChallenge = raw.type === 'challenge' && raw.challenge;
  const startDate =
    (isChallenge && raw.challenge.startDate) || raw.startDate || dateInTimezone(raw.createdAt, ctx.timezone);

  let pausedPeriods = Array.isArray(raw.pausedPeriods) ? raw.pausedPeriods : null;
  if (!pausedPeriods) {
    // Contract only exposes the CURRENT pause (status + pausedUntil), not when it began.
    pausedPeriods = raw.status === 'paused'
      ? [{ from: ctx.today, to: raw.pausedUntil ? addDays(raw.pausedUntil, -1) : null }]
      : [];
  }

  return {
    id: raw.id,
    name: raw.name,
    category: raw.category,
    type: isChallenge ? 'challenge' : 'habit',
    status: raw.status || 'active',        // active | paused | archived
    schedule: normalizeSchedule(raw.schedule),
    startDate,
    challenge: isChallenge ? { startDate, deadline: raw.challenge.deadline } : null,
    pausedPeriods,
  };
}

const isWeekly = (h) => h.schedule.type === 'times_per_week';

/** Single hook for "which schedule applied on this date". If habits-service ever sends schedule history,
 *  this is the only place to change. */
const scheduleOn = (h /* , date */) => h.schedule;

function isPausedOn(h, date) {
  return h.pausedPeriods.some((p) => date >= p.from && (p.to == null || date <= p.to));
}

/** Inside the habit's life (started, not past a challenge deadline) and not paused. */
function isActiveOn(h, date) {
  if (date < h.startDate) return false;
  if (h.challenge && date > h.challenge.deadline) return false;
  return !isPausedOn(h, date);
}

/** Day-based schedules only (daily / weekdays). times_per_week is week-based and handled by the engine. */
function isDayDue(h, date) {
  if (!isActiveOn(h, date)) return false;
  const s = scheduleOn(h, date);
  if (s.type === 'daily') return true;
  if (s.type === 'weekdays') return s.days.includes(weekday(date));
  return false;
}

/** 'upcoming' | 'active' | 'ended' (contract 4.3), worked out from today's date. */
function challengeState(h, today) {
  if (!h.challenge) return null;
  if (today < h.challenge.startDate) return 'upcoming';
  if (today > h.challenge.deadline) return 'ended';
  return 'active';
}

module.exports = { normalizeHabit, isWeekly, scheduleOn, isPausedOn, isActiveOn, isDayDue, challengeState };
