/** Logic behind /internal/* (contract section 6) that is not already a user-facing service. */
const dto = require('./dto');
const AppError = require('../utils/AppError');
const { addDays, todayInTimezone } = require('../domain/dates');
const { MAX_RANGE_DAYS } = require('../domain/constants');
const checkInRepo = require('../repositories/checkInRepo');
const noteRepo = require('../repositories/missedNoteRepo');
const resultRepo = require('../repositories/challengeResultRepo');

async function getCheckIns(userId, from, to) {
  if (to < from) throw AppError.validation('to', 'Must be on or after "from".');
  if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > MAX_RANGE_DAYS * 86_400_000)
    throw AppError.validation('to', `Range cannot be longer than ${MAX_RANGE_DAYS} days.`);
  return { data: (await checkInRepo.listRange(userId, from, to)).map(dto.checkin) };
}

/** time-service's calendar shows which days have a missed note. Same range rules as check-ins. */
async function getMissedNotes(userId, from, to) {
  if (to < from) throw AppError.validation('to', 'Must be on or after "from".');
  if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > MAX_RANGE_DAYS * 86_400_000)
    throw AppError.validation('to', `Range cannot be longer than ${MAX_RANGE_DAYS} days.`);
  return { data: (await noteRepo.listRange(userId, from, to)).map(dto.missedNote) };
}

/** habits-service calls this when a habit is deleted. Idempotent: deleting nothing still succeeds (204). */
async function deleteHabitData(userId, habitId) {
  await Promise.all([
    checkInRepo.deleteByHabit(habitId, userId),
    noteRepo.deleteByHabit(habitId, userId),
    resultRepo.deleteByHabit(habitId, userId),
  ]);
}

/** Admin analytics input: platform-wide totals only. Nothing here identifies a user or a habit. */
async function getStats(range) {
  const days = range === '90d' ? 90 : 30;
  const to = todayInTimezone('UTC');
  const from = addDays(to, -(days - 1));
  const rows = new Map((await checkInRepo.countsPerDay(from, to)).map((r) => [r.date, r.count]));

  const checkinsPerDay = [];                                       // one entry per day, zeros included (easy to chart)
  for (let d = from; d <= to; d = addDays(d, 1)) checkinsPerDay.push({ date: d, count: rows.get(d) || 0 });

  return { range: `${days}d`, activeUsers: await checkInRepo.countActiveUsers(from, to), checkinsPerDay, challenges: await resultRepo.countByResult(from, to) };
}

module.exports = { getCheckIns, getMissedNotes, deleteHabitData, getStats };
