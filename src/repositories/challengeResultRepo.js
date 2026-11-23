// "result is set once" (contract 4.8): the first time an ended challenge is read, its result is stored and never changes.
const { query } = require('../db/pool');

/** Map<habitId, 'passed'|'failed'> */
async function getMany(userId, habitIds) {
  if (!habitIds.length) return new Map();
  const { rows } = await query(
    'SELECT habit_id, result FROM streaks_challenge_results WHERE user_id = $1 AND habit_id = ANY($2::uuid[])',
    [userId, habitIds]
  );
  return new Map(rows.map((r) => [r.habit_id, r.result]));
}

async function saveOnce({ habitId, userId, result, dueDaysTotal, completedDays, deadline }) {
  await query(
    `INSERT INTO streaks_challenge_results (habit_id, user_id, result, due_days_total, completed_days, deadline)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (habit_id) DO NOTHING`,
    [habitId, userId, result, dueDaysTotal, completedDays, deadline]
  );
}

async function deleteByHabit(habitId, userId) {
  await query('DELETE FROM streaks_challenge_results WHERE habit_id = $1 AND user_id = $2', [habitId, userId]);
}

/** Admin stats: counts by result for deadlines in [from, to]. No user ids. */
async function countByResult(from, to) {
  const { rows } = await query(
    `SELECT result, count(*)::int AS n FROM streaks_challenge_results
      WHERE deadline BETWEEN $1 AND $2 GROUP BY result`, [from, to]);
  const out = { passed: 0, failed: 0 };
  for (const r of rows) out[r.result] = r.n;
  return out;
}

module.exports = { getMany, saveOnce, deleteByHabit, countByResult };
