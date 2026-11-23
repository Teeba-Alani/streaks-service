/**
 * HTTP client for habits-service internal routes (contract section 6). streaks-service NEVER reads habits tables:
 * it asks the owner. Every call carries X-Internal-Token and X-User-Id, and has a hard timeout; if habits-service
 * does not answer, the caller gets 503 SERVICE_UNAVAILABLE (contract 6).
 */
const config = require('../config/env');
const AppError = require('../utils/AppError');

const unavailable = () => new AppError(503, 'SERVICE_UNAVAILABLE', 'A required service is not answering. Try again shortly.');

async function call(ctx, path, query = {}) {
  const url = new URL(path, config.HABITS_SERVICE_URL);
  for (const [k, v] of Object.entries({ userId: ctx.userId, ...query }))
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));

  let res;
  try {
    res = await fetch(url, {
      headers: {
        'x-internal-token': config.INTERNAL_TOKEN,
        'x-user-id': ctx.userId,
        'x-user-role': 'user',
        'x-user-timezone': ctx.timezone,
        'x-user-week-starts-on': ctx.weekStartsOn,
        'x-request-id': ctx.requestId,           // same id in every service's logs
      },
      signal: AbortSignal.timeout(config.HABITS_TIMEOUT_MS),
    });
  } catch {
    throw unavailable();
  }
  if (res.status === 404) return null;           // not found OR not this user's (contract: never revealed)
  if (!res.ok) throw unavailable();
  return res.json();
}

const asList = (body) => (Array.isArray(body) ? body : body?.data ?? []);

/** Contract: GET /internal/habits?userId=&ids=&includeArchived= */
const listHabits = async (ctx, { ids, includeArchived = false } = {}) =>
  asList(await call(ctx, '/internal/habits', { ids: ids?.join(','), includeArchived }));

/** Contract: GET /internal/habits/due?userId=&date= */
const listDueHabits = async (ctx, date) => asList(await call(ctx, '/internal/habits/due', { date }));

/** Contract: GET /internal/habits/:id?userId=   -> Habit, or null when it is not that user's */
const getHabit = (ctx, habitId) => call(ctx, `/internal/habits/${encodeURIComponent(habitId)}`);

module.exports = { listHabits, listDueHabits, getHabit };
