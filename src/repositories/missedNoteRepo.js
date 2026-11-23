const { query } = require('../db/pool');

async function insert({ habitId, userId, date, reasonCode, note }) {
  const { rows } = await query(
    `INSERT INTO streaks_missed_notes (habit_id, user_id, missed_date, reason_code, note)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT (habit_id, missed_date) DO NOTHING RETURNING *`,
    [habitId, userId, date, reasonCode, note]
  );
  return rows[0] || null; // null => 409 NOTE_EXISTS
}

async function findById(id, userId) {
  const { rows } = await query('SELECT * FROM streaks_missed_notes WHERE id = $1 AND user_id = $2', [id, userId]);
  return rows[0] || null;
}

async function update(id, userId, { reasonCode, note }) {
  const { rows } = await query(
    `UPDATE streaks_missed_notes SET reason_code = $3, note = $4, updated_at = now()
      WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, reasonCode, note]
  );
  return rows[0] || null;
}

async function remove(id, userId) {
  await query('DELETE FROM streaks_missed_notes WHERE id = $1 AND user_id = $2', [id, userId]);
}

async function listPaged({ userId, habitId, from, to, page, limit }) {
  const where = ['user_id = $1']; const p = [userId];
  if (habitId) { p.push(habitId); where.push(`habit_id = $${p.length}`); }
  if (from) { p.push(from); where.push(`missed_date >= $${p.length}`); }
  if (to) { p.push(to); where.push(`missed_date <= $${p.length}`); }
  const w = where.join(' AND ');
  const total = (await query(`SELECT count(*)::int AS n FROM streaks_missed_notes WHERE ${w}`, p)).rows[0].n;
  const { rows } = await query(
    `SELECT * FROM streaks_missed_notes WHERE ${w} ORDER BY missed_date DESC, created_at DESC
      LIMIT $${p.length + 1} OFFSET $${p.length + 2}`,
    [...p, limit, (page - 1) * limit]
  );
  return { rows, total };
}

/** Set of "habitId|date" that already have a note (used to build the "pending" list). */
async function keysSince(userId, since) {
  const { rows } = await query(
    'SELECT habit_id, missed_date FROM streaks_missed_notes WHERE user_id = $1 AND missed_date >= $2', [userId, since]);
  return new Set(rows.map((r) => `${r.habit_id}|${r.missed_date}`));
}

/** Every note of one user in a date range (internal route for time-service's calendar). */
async function listRange(userId, from, to) {
  const { rows } = await query(
    `SELECT * FROM streaks_missed_notes WHERE user_id = $1 AND missed_date BETWEEN $2 AND $3
      ORDER BY missed_date, created_at`, [userId, from, to]);
  return rows;
}

async function deleteByHabit(habitId, userId) {
  await query('DELETE FROM streaks_missed_notes WHERE habit_id = $1 AND user_id = $2', [habitId, userId]);
}

module.exports = { insert, findById, update, remove, listPaged, listRange, keysSince, deleteByHabit };
