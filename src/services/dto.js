// Maps DB rows / engine output to the exact JSON objects of contract section 4.
const { isoSeconds } = require('../domain/dates');

const checkin = (r) => ({ id: r.id, habitId: r.habit_id, date: r.checkin_date, createdAt: isoSeconds(r.created_at) });

// 4.9 Missed note. `reasonCode` is the proposed addition for the dropdown (contract-issues.md #1).
const missedNote = (r) => ({
  id: r.id, habitId: r.habit_id, date: r.missed_date,
  reasonCode: r.reason_code, note: r.note,
  createdAt: isoSeconds(r.created_at), updatedAt: isoSeconds(r.updated_at),
});

// 4.7 Streak. `unit` ('days' | 'weeks') is an additive field: times_per_week streaks count weeks (contract-issues.md #7).
const streak = (h, a) => ({
  habitId: h.id, currentStreak: a.currentStreak, longestStreak: a.longestStreak,
  lastCompletedDate: a.lastCompletedDate, atRisk: a.atRisk, unit: a.unit,
});

const page = (data, p, limit, total) => ({ data, page: p, limit, total });

module.exports = { checkin, missedNote, streak, page };
