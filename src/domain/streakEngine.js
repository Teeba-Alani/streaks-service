/**
 * STREAK ENGINE: pure functions, no database, no HTTP.  (contract 4.7)
 *
 * "A streak counts DUE days in a row that were completed. Days when the habit is not due, or is paused,
 *  neither add to nor break the streak. For times_per_week habits the streak counts WEEKS in a row where
 *  the target was reached."
 *
 * Everything is replayed from the check-ins on every read: undo, backfill and edits can never leave a stored
 * counter wrong, and a streak that dies at midnight needs no cron job.
 *
 * `checkins` is a Map<'YYYY-MM-DD', checkinId> (only .has() is used) for ONE habit.
 */
const { addDays, weekStart } = require('./dates');
const { isActiveOn, isDayDue, isWeekly, scheduleOn } = require('./habitModel');

/** Last day we need to look at: today, or the challenge deadline if that is earlier. */
const lastDayOf = (h, today) => (h.challenge && h.challenge.deadline < today ? h.challenge.deadline : today);

// --------------------------------------------------------------------------------------------
// Week helpers (times_per_week)
// --------------------------------------------------------------------------------------------

/**
 * Facts about the week containing `date`.
 *   activeDays : days of that week the habit actually existed and was not paused
 *   target     : min(count, activeDays)  -> a habit created on Saturday is not expected to do 3x that week
 *   done       : check-ins on activeDays
 *   closed     : the week is over (its last active day is before today) so a missed target is final
 */
function weekInfo(h, checkins, date, today, weekStartsOn) {
  const ws = weekStart(date, weekStartsOn);
  const activeDays = [];
  for (let i = 0; i < 7; i += 1) {
    const d = addDays(ws, i);
    if (isActiveOn(h, d)) activeDays.push(d);
  }
  const count = scheduleOn(h).count;
  const done = activeDays.filter((d) => checkins.has(d)).length;
  const target = Math.min(count, activeDays.length);
  const lastActive = activeDays[activeDays.length - 1];
  return { weekStart: ws, activeDays, target, done, closed: activeDays.length > 0 && lastActive < today };
}

/** Week starts that overlap the habit's life up to `lastDay`. */
function* weekStarts(h, lastDay, weekStartsOn) {
  for (let ws = weekStart(h.startDate, weekStartsOn); ws <= lastDay; ws = addDays(ws, 7)) yield ws;
}

// --------------------------------------------------------------------------------------------
// The engine
// --------------------------------------------------------------------------------------------

/**
 * @param h        normalized habit (habitModel.normalizeHabit)
 * @param checkins Map<date, id>
 * @param ctx      { today, weekStartsOn }
 */
function analyzeStreak(h, checkins, ctx) {
  return isWeekly(h) ? analyzeWeekly(h, checkins, ctx) : analyzeDaily(h, checkins, ctx);
}

function analyzeDaily(h, checkins, { today }) {
  let run = 0; let longest = 0; let lastCompletedDate = null;
  const breaks = []; // every time a streak > 0 was broken (feeds "why did you miss?")

  for (let d = h.startDate; d <= lastDayOf(h, today); d = addDays(d, 1)) {
    if (!isDayDue(h, d)) continue;          // not due / paused: skipped, neither adds nor breaks
    if (checkins.has(d)) {
      run += 1; lastCompletedDate = d;
      if (run > longest) longest = run;
    } else if (d === today) {
      // Today is still open: not a miss yet, the streak stays alive until midnight.
    } else {
      if (run > 0) breaks.push({ date: d, streakLost: run });
      run = 0;
    }
  }

  const dueToday = isDayDue(h, today);
  const doneToday = checkins.has(today);
  return {
    unit: 'days', currentStreak: run, longestStreak: longest, lastCompletedDate,
    dueToday, doneToday, atRisk: dueToday && !doneToday, breaks,
  };
}

function analyzeWeekly(h, checkins, { today, weekStartsOn }) {
  let run = 0; let longest = 0; let lastCompletedDate = null;
  const breaks = [];

  for (const ws of weekStarts(h, lastDayOf(h, today), weekStartsOn)) {
    const w = weekInfo(h, checkins, ws, today, weekStartsOn);
    if (w.activeDays.length === 0) continue;             // fully paused / outside life: skipped

    if (w.done >= w.target) {                            // target reached (even mid-week) => counts
      run += 1;
      lastCompletedDate = [...w.activeDays].reverse().find((d) => checkins.has(d)) || lastCompletedDate;
      if (run > longest) longest = run;
    } else if (w.closed) {                               // week over and target missed => broken
      // Offer the LAST free day of that week as "the missed day" for the note form.
      // Like the daily engine, only a streak that actually existed can be "broken".
      if (run > 0) {
        const missed = [...w.activeDays].reverse().find((d) => !checkins.has(d));
        breaks.push({ date: missed, streakLost: run });
      }
      run = 0;
    }
    // else: current week still in progress and target not reached yet: neither counts nor breaks.
  }

  const wk = weekInfo(h, checkins, today, today, weekStartsOn);
  const dueToday = isActiveOn(h, today) && wk.done < wk.target;
  const doneToday = checkins.has(today);
  return {
    unit: 'weeks', currentStreak: run, longestStreak: longest, lastCompletedDate,
    dueToday, doneToday, atRisk: dueToday && !doneToday, breaks,
    weekProgress: { done: wk.done, target: wk.target },
  };
}

// --------------------------------------------------------------------------------------------
// Questions the services ask
// --------------------------------------------------------------------------------------------

/** Is the habit due on `date` for a NEW check-in? (weekly: only until that week's target is reached) */
function isDueForCheckin(h, checkins, date, ctx) {
  if (!isWeekly(h)) return isDayDue(h, date);
  if (!isActiveOn(h, date)) return false;
  const w = weekInfo(h, checkins, date, ctx.today, ctx.weekStartsOn);
  return w.done < w.target;
}

/** Contract 5.3 POST /api/missed-notes: "a due day that was NOT completed" (and already over). */
function isMissedDay(h, checkins, date, ctx) {
  if (date >= ctx.today || checkins.has(date)) return false;
  if (!isWeekly(h)) return isDayDue(h, date);
  if (!isActiveOn(h, date)) return false;
  const w = weekInfo(h, checkins, date, ctx.today, ctx.weekStartsOn);
  return w.closed && w.done < w.target;                  // the whole week failed its target
}

module.exports = { analyzeStreak, weekInfo, weekStarts, lastDayOf, isDueForCheckin, isMissedDay };
