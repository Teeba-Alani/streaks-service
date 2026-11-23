/** Fetches habits from habits-service and normalizes them for the engines. */
const AppError = require('../utils/AppError');
const habitsClient = require('../clients/habitsClient');
const { normalizeHabit } = require('../domain/habitModel');

const notFound = () => new AppError(404, 'NOT_FOUND', 'Habit not found.');

async function list(ctx, opts) {
  return (await habitsClient.listHabits(ctx, opts)).map((raw) => normalizeHabit(raw, ctx));
}

async function listDue(ctx, date) {
  return (await habitsClient.listDueHabits(ctx, date)).map((raw) => normalizeHabit(raw, ctx));
}

/** Habit of THIS user, or 404 (never reveals that someone else's habit exists). */
async function getOrThrow(ctx, habitId) {
  const raw = await habitsClient.getHabit(ctx, habitId);
  if (!raw) throw notFound();
  return normalizeHabit(raw, ctx);
}

/** Same, but null instead of 404 (used when cleaning up after a habit that no longer exists). */
async function getOrNull(ctx, habitId) {
  const raw = await habitsClient.getHabit(ctx, habitId);
  return raw ? normalizeHabit(raw, ctx) : null;
}

module.exports = { list, listDue, getOrThrow, getOrNull };
