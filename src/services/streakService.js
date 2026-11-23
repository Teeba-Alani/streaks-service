/** Function 3: view streaks and challenge progress. Also the single place that turns a habit + check-ins into DTOs. */
const AppError = require('../utils/AppError');
const dto = require('./dto');
const habitService = require('./habitService');
const checkInRepo = require('../repositories/checkInRepo');
const resultRepo = require('../repositories/challengeResultRepo');
const { analyzeStreak } = require('../domain/streakEngine');
const { analyzeChallenge } = require('../domain/challengeEngine');

const EMPTY = new Map();

/** The pair the contract returns after a check-in / undo: normal habit => streak, challenge => challengeProgress. */
function computeFor(h, checkins, ctx, storedResult) {
  if (h.type === 'challenge')
    return { streak: null, challengeProgress: analyzeChallenge(h, checkins, ctx, storedResult) };
  return { streak: dto.streak(h, analyzeStreak(h, checkins, ctx)), challengeProgress: null };
}

async function getStreaks(ctx, sort = '-currentStreak') {
  const habits = (await habitService.list(ctx)).filter((h) => h.type === 'habit'); // challenges are not streaks
  const all = await checkInRepo.mapByHabit(ctx.userId, habits.map((h) => h.id));
  const data = habits.map((h) => dto.streak(h, analyzeStreak(h, all.get(h.id) || EMPTY, ctx)));
  const key = sort.replace('-', '');
  data.sort((a, b) => b[key] - a[key]);
  return { data };
}

async function getStreak(ctx, habitId) {
  const h = await habitService.getOrThrow(ctx, habitId);
  if (h.type === 'challenge')
    throw new AppError(409, 'INVALID_STATE', 'This habit is a challenge. Use /api/challenges/:habitId instead.');
  const all = await checkInRepo.mapByHabit(ctx.userId, [h.id]);
  return dto.streak(h, analyzeStreak(h, all.get(h.id) || EMPTY, ctx));
}

/** Progress for a list of challenge habits. Stores the result of ended ones the first time (set once). */
async function progressFor(ctx, challenges) {
  const ids = challenges.map((h) => h.id);
  const [all, stored] = await Promise.all([checkInRepo.mapByHabit(ctx.userId, ids), resultRepo.getMany(ctx.userId, ids)]);
  const out = [];
  for (const h of challenges) {
    const p = analyzeChallenge(h, all.get(h.id) || EMPTY, ctx, stored.get(h.id));
    if (p.state === 'ended' && !stored.has(h.id)) {
      await resultRepo.saveOnce({
        habitId: h.id, userId: ctx.userId, result: p.result,
        dueDaysTotal: p.dueDaysTotal, completedDays: p.completedDays, deadline: p.deadline,
      });
    }
    out.push(p);
  }
  return out;
}

async function getChallenges(ctx, state) {
  const challenges = (await habitService.list(ctx)).filter((h) => h.type === 'challenge');
  let data = await progressFor(ctx, challenges);
  if (state) data = data.filter((p) => p.state === state);
  data.sort((a, b) => a.deadline.localeCompare(b.deadline)); // nearest deadline first
  return { data };
}

async function getChallenge(ctx, habitId) {
  const h = await habitService.getOrThrow(ctx, habitId);
  if (h.type !== 'challenge') throw new AppError(404, 'NOT_FOUND', 'Challenge not found.');
  return (await progressFor(ctx, [h]))[0];
}

module.exports = { computeFor, getStreaks, getStreak, progressFor, getChallenges, getChallenge };
