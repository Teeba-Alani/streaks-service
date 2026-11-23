/** Function 2: check off and undo, plus the check-in history list. */
const AppError = require('../utils/AppError');
const dto = require('./dto');
const habitService = require('./habitService');
const { computeFor } = require('./streakService');
const { assertDateInWindow } = require('./checklistService');
const checkInRepo = require('../repositories/checkInRepo');
const { isDueForCheckin } = require('../domain/streakEngine');
const { challengeState } = require('../domain/habitModel');

const challengeEnded = () => new AppError(409, 'CHALLENGE_ENDED', 'This challenge has ended and can no longer change.');

async function create(ctx, { habitId, date: dateIn }) {
  const date = dateIn || ctx.today;
  assertDateInWindow(date, ctx.today);

  const h = await habitService.getOrThrow(ctx, habitId);                       // 404 if missing / not the caller's
  if (h.status === 'archived' || h.status === 'paused')
    throw new AppError(409, 'INVALID_STATE', `The habit is ${h.status}.`);
  // Contract 4.8: after the deadline the challenge is LOCKED, whatever date is sent.
  if (challengeState(h, ctx.today) === 'ended') throw challengeEnded();

  const checkins = (await checkInRepo.mapByHabit(ctx.userId, [h.id])).get(h.id) || new Map();
  if (checkins.has(date)) throw new AppError(409, 'ALREADY_CHECKED_IN', 'This habit is already checked in for that date.');
  if (!isDueForCheckin(h, checkins, date, ctx))
    throw new AppError(409, 'NOT_DUE', 'This habit is not due on that date.');

  const row = await checkInRepo.insert(h.id, ctx.userId, date);
  if (!row) throw new AppError(409, 'ALREADY_CHECKED_IN', 'This habit is already checked in for that date.'); // double-click race
  checkins.set(date, row.id);

  return { checkin: dto.checkin(row), ...computeFor(h, checkins, ctx) };
}

async function remove(ctx, id) {
  const row = await checkInRepo.findById(id, ctx.userId);                       // filters by user => 404 for others
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Check-in not found.');

  const h = await habitService.getOrNull(ctx, row.habit_id);
  if (h && challengeState(h, ctx.today) === 'ended') throw challengeEnded();

  await checkInRepo.deleteById(id, ctx.userId);
  if (!h) return { streak: null, challengeProgress: null };                     // habit is gone: nothing to recompute

  const checkins = (await checkInRepo.mapByHabit(ctx.userId, [h.id])).get(h.id) || new Map();
  return computeFor(h, checkins, ctx);
}

async function list(ctx, q) {
  const { rows, total } = await checkInRepo.listPaged({ userId: ctx.userId, ...q });
  return dto.page(rows.map(dto.checkin), q.page, q.limit, total);
}

module.exports = { create, remove, list };
