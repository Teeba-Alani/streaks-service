/** Function 4: notes on missed days (reason dropdown + free text). */
const AppError = require('../utils/AppError');
const dto = require('./dto');
const habitService = require('./habitService');
const noteRepo = require('../repositories/missedNoteRepo');
const checkInRepo = require('../repositories/checkInRepo');
const { analyzeStreak, isMissedDay } = require('../domain/streakEngine');
const { challengeState } = require('../domain/habitModel');
const { addDays } = require('../domain/dates');
const { MISS_REASONS, MISS_LOOKBACK_DAYS } = require('../domain/constants');

const EMPTY = new Map();
const challengeEnded = () => new AppError(409, 'CHALLENGE_ENDED', 'This challenge has ended, so its notes are locked.');
const lockedIfEnded = (h, ctx) => { if (h && challengeState(h, ctx.today) === 'ended') throw challengeEnded(); };

const reasons = () => ({ data: MISS_REASONS });

/**
 * "If a user breaks a streak, show a small form": streak breaks of the last few days that have no note yet.
 * Only normal habits (challenges are not scored as streaks). The frontend remembers a closed form locally.
 */
async function getPending(ctx) {
  const since = addDays(ctx.today, -MISS_LOOKBACK_DAYS);
  const [habits, handled] = await Promise.all([habitService.list(ctx), noteRepo.keysSince(ctx.userId, since)]);
  const normal = habits.filter((h) => h.type === 'habit' && h.status !== 'archived');
  const all = await checkInRepo.mapByHabit(ctx.userId, normal.map((h) => h.id));

  const data = [];
  for (const h of normal) {
    const { breaks } = analyzeStreak(h, all.get(h.id) || EMPTY, ctx);
    const last = breaks[breaks.length - 1];                        // only the most recent break: don't nag about old ones
    if (!last || last.date < since || handled.has(`${h.id}|${last.date}`)) continue;
    data.push({ habitId: h.id, name: h.name, date: last.date, streakLost: last.streakLost });
  }
  return { data };
}

async function create(ctx, { habitId, date, reasonCode, note }) {
  const h = await habitService.getOrThrow(ctx, habitId);
  lockedIfEnded(h, ctx);
  if (date >= ctx.today) throw AppError.validation('date', 'Must be in the past.');

  const checkins = (await checkInRepo.mapByHabit(ctx.userId, [h.id])).get(h.id) || EMPTY;
  if (!isMissedDay(h, checkins, date, ctx))
    throw new AppError(409, 'NOT_MISSED', 'That day was completed, not due, or is not over yet.');

  const row = await noteRepo.insert({ habitId, userId: ctx.userId, date, reasonCode, note: note ?? null });
  if (!row) throw new AppError(409, 'NOTE_EXISTS', 'A note already exists for this habit and date.');
  return dto.missedNote(row);
}

async function list(ctx, q) {
  const { rows, total } = await noteRepo.listPaged({ userId: ctx.userId, ...q });
  return dto.page(rows.map(dto.missedNote), q.page, q.limit, total);
}

async function update(ctx, id, body) {
  const row = await noteRepo.findById(id, ctx.userId);              // user filter => 404 for someone else's note
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Note not found.');
  lockedIfEnded(await habitService.getOrNull(ctx, row.habit_id), ctx);

  const reasonCode = body.reasonCode ?? row.reason_code;
  const note = 'note' in body ? body.note ?? null : row.note;      // omitted = keep, null = clear
  if (reasonCode === 'other' && !note) throw AppError.validation('note', 'Required when the reason is "other".');

  return dto.missedNote(await noteRepo.update(id, ctx.userId, { reasonCode, note }));
}

async function remove(ctx, id) {
  const row = await noteRepo.findById(id, ctx.userId);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Note not found.');
  lockedIfEnded(await habitService.getOrNull(ctx, row.habit_id), ctx);
  await noteRepo.remove(id, ctx.userId);
}

module.exports = { reasons, getPending, create, list, update, remove };
