// Repository = the ONLY place with SQL for streaks_checkins.
const { query } = require('../db/pool');

/** Returns the new row, or null if (habit, date) already has one => caller answers 409 ALREADY_CHECKED_IN. */
async function insert(habitId, userId, date) {
  const { rows } = await query(
    `INSERT INTO streaks_checkins (habit_id, user_id, checkin_date) VALUES ($1,$2,$3)
     ON CONFLICT (habit_id, checkin_date) DO NOTHING RETURNING *`,
    [habitId, userId, date]
  );
  return rows[0] || null;
}

// Every lookup filters by user_id: ownership is enforced in the query itself (contract 7).
async function findById(id, userId) {
  const { rows } = await query('SELECT * FROM streaks_checkins WHERE id = $1 AND user_id = $2', [id, userId]);
  return rows[0] || null;
}

async function deleteById(id, userId) {
  await query('DELETE FROM streaks_checkins WHERE id = $1 AND user_id = $2', [id, userId]);
}

/** Map<habitId, Map<date, checkinId>> for the given habits (or all of the user's if habitIds is null). One query, no N+1. */
async function mapByHabit(userId, habitIds = null) {
  const { rows } = await query(
    `SELECT id, habit_id, checkin_date FROM streaks_checkins
      WHERE user_id = $1 AND ($2::uuid[] IS NULL OR habit_id = ANY($2::uuid[]))`,
    [userId, habitIds]
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.habit_id)) map.set(r.habit_id, new Map());
    map.get(r.habit_id).set(r.checkin_date, r.id);
  }
  return map;
}

async function listPaged({ userId, habitId, from, to, page, limit }) {
  const where = ['user_id = $1']; const p = [userId];
  if (habitId) { p.push(habitId); where.push(`habit_id = $${p.length}`); }
  if (from) { p.push(from); where.push(`checkin_date >= $${p.length}`); }
  if (to) { p.push(to); where.push(`checkin_date <= $${p.length}`); }
  const w = where.join(' AND ');
  const total = (await query(`SELECT count(*)::int AS n FROM streaks_checkins WHERE ${w}`, p)).rows[0].n;
  const { rows } = await query(
    `SELECT * FROM streaks_checkins WHERE ${w} ORDER BY checkin_date DESC, created_at DESC
      LIMIT $${p.length + 1} OFFSET $${p.length + 2}`,
    [...p, limit, (page - 1) * limit]
  );
  return { rows, total };
}

async function listRange(userId, from, to) {
  const { rows } = await query(
    `SELECT * FROM streaks_checkins WHERE user_id = $1 AND checkin_date BETWEEN $2 AND $3
      ORDER BY checkin_date, created_at`,
    [userId, from, to]
  );
  return rows;
}

async function deleteByHabit(habitId, userId) {
  await query('DELETE FROM streaks_checkins WHERE habit_id = $1 AND user_id = $2', [habitId, userId]);
}

/** Platform total for admin analytics: users with at least one check-in in the range. No user data. */
async function countActiveUsers(from, to) {
  const { rows } = await query(
    'SELECT count(DISTINCT user_id)::int AS n FROM streaks_checkins WHERE checkin_date BETWEEN $1 AND $2', [from, to]);
  return rows[0].n;
}

/** Admin stats: totals only, no user ids ever leave this query. */
async function countsPerDay(from, to) {
  const { rows } = await query(
    `SELECT checkin_date AS date, count(*)::int AS count FROM streaks_checkins
      WHERE checkin_date BETWEEN $1 AND $2 GROUP BY checkin_date ORDER BY checkin_date`,
    [from, to]
  );
  return rows;
}

/**
 * Habits that MIGHT be ended challenges with no stored result yet. The service does not know which habits are
 * challenges (habits-service owns that), so the necessary condition is: no check-in after `cutoff`
 * (an ended challenge has none) and no row in streaks_challenge_results. Keyset-paged by habit_id.
 */
async function listFinalizeCandidates({ cutoff, after, limit }) {
  const { rows } = await query(
    `SELECT c.user_id, c.habit_id
       FROM streaks_checkins c
       LEFT JOIN streaks_challenge_results r ON r.habit_id = c.habit_id
      WHERE r.habit_id IS NULL AND ($2::uuid IS NULL OR c.habit_id > $2::uuid)
      GROUP BY c.user_id, c.habit_id
     HAVING max(c.checkin_date) <= $1
      ORDER BY c.habit_id
      LIMIT $3`,
    [cutoff, after || null, limit]
  );
  return rows;
}

module.exports = { listFinalizeCandidates, insert, findById, deleteById, mapByHabit, listPaged, listRange, deleteByHabit, countActiveUsers, countsPerDay };
