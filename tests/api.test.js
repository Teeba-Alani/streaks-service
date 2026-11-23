/**
 * Contract test against a database and a FAKE habits-service. Every status code asserted here comes from api-contract.md.
 *   npm test                                   -> in-memory database (PGlite), needs nothing installed
 *   TEST_DATABASE_URL=postgres://... npm test  -> a real Postgres (its streaks_* tables are DROPPED and recreated!)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DB = process.env.TEST_DATABASE_URL;
const U1 = crypto.randomUUID();
const U2 = crypto.randomUUID();
const TOKEN = 'test-internal-token-123456';
const TODAY = new Date().toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dow = new Date(`${TODAY}T00:00:00Z`).getUTCDay();
// Pick a week start so today is NOT the first day of its week (so "yesterday" is in the same week).
const WEEK = dow === 0 ? 'monday' : 'sunday';

const habits = new Map();   // id -> raw habit (fake habits-service data)
let habitsDown = false;
const add = (userId, over) => {
  const id = crypto.randomUUID();
  habits.set(id, { id, userId, type: 'habit', name: 'Read', category: 'study', status: 'active', pausedUntil: null,
    schedule: { type: 'daily' }, challenge: null, startDate: day(-30), createdAt: `${day(-30)}T10:00:00Z`, ...over });
  return id;
};

let base, closeAll, db;
const call = async (method, p, { user = U1, role = 'user', body, headers = {}, token = TOKEN, raw } = {}) => {
  const h = { 'x-user-timezone': 'UTC', 'x-user-week-starts-on': WEEK, ...headers };
  if (token) h['x-internal-token'] = token;
  if (user) h['x-user-id'] = user;
  if (role) h['x-user-role'] = role;
  if (body !== undefined && !raw) h['content-type'] = 'application/json';
  const res = await fetch(base + p, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const seed = (habitId, userId, dates) =>
  db.query('INSERT INTO streaks_checkins (habit_id, user_id, checkin_date) SELECT $1,$2,unnest($3::date[]) ON CONFLICT DO NOTHING', [habitId, userId, dates]);

test.before(async () => {
  if (DB) {                                           // real Postgres: start from clean tables
    const { Client } = require('pg');
    const admin = new Client({ connectionString: DB }); await admin.connect();
    await admin.query('DROP TABLE IF EXISTS streaks_checkins, streaks_missed_notes, streaks_challenge_results');
    await admin.query(fs.readFileSync(path.join(__dirname, '../migrations/001_init.sql'), 'utf8'));
    await admin.end();
  }

  // Fake habits-service implementing contract section 6 (habits side).
  const fake = http.createServer((req, res) => {
    if (habitsDown) return req.socket.destroy();
    const url = new URL(req.url, 'http://x');
    if (req.headers['x-internal-token'] !== TOKEN) { res.statusCode = 401; return res.end('{}'); }
    const uid = url.searchParams.get('userId');
    const mine = [...habits.values()].filter((h) => h.userId === uid);
    const json = (code, b) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (url.pathname === '/internal/habits/due') {
      const d = url.searchParams.get('date');
      return json(200, { data: mine.filter((h) => h.status === 'active' &&
        (!h.challenge || (d >= h.challenge.startDate && d <= h.challenge.deadline))) });
    }
    if (url.pathname === '/internal/habits') return json(200, { data: mine.filter((h) => h.status !== 'archived') });
    const m = url.pathname.match(/^\/internal\/habits\/(.+)$/);
    const h = m && mine.find((x) => x.id === m[1]);
    return h ? json(200, h) : json(404, {});
  });
  await new Promise((r) => fake.listen(0, r));

  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: DB || 'memory', INTERNAL_TOKEN: TOKEN,
    HABITS_SERVICE_URL: `http://127.0.0.1:${fake.address().port}`, HABITS_TIMEOUT_MS: '800',
  });
  const app = require('../src/app');
  db = require('../src/db/pool');
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  closeAll = async () => { server.close(); fake.close(); await db.pool.end(); };
});
test.after(async () => { if (closeAll) await closeAll(); });
const t = test;

// ------------------------------------------------------------------ global rules (contract 3.3, 3.4, 3.7)
t('no X-Internal-Token -> 401 UNAUTHENTICATED in the contract error shape, with requestId', async () => {
  const r = await call('GET', '/api/streaks', { token: null });
  assert.equal(r.status, 401); assert.equal(r.body.error.code, 'UNAUTHENTICATED');
  assert.ok(r.body.error.requestId); assert.deepEqual(Object.keys(r.body.error).sort(), ['code', 'message', 'requestId']);
});
t('no X-User-Id -> 401; admin role -> 403 FORBIDDEN (admins are blocked from habit data)', async () => {
  assert.equal((await call('GET', '/api/streaks', { user: null })).status, 401);
  const r = await call('GET', '/api/streaks', { role: 'admin' });
  assert.equal(r.status, 403); assert.equal(r.body.error.code, 'FORBIDDEN');
});
t('415 for a body that is not JSON, 413 above 10 KB, 400 for unknown fields and bad UUIDs', async () => {
  const h = add(U1, {});
  let r = await call('POST', '/api/checkins', { raw: 'habitId=1', headers: { 'content-type': 'text/plain' } });
  assert.equal(r.status, 415); assert.equal(r.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
  r = await call('POST', '/api/checkins', { body: { habitId: h, note: 'x'.repeat(11000) } });
  assert.equal(r.status, 413); assert.equal(r.body.error.code, 'PAYLOAD_TOO_LARGE');
  r = await call('POST', '/api/checkins', { body: { habitId: h, userId: U2 } });   // userId in a body is an ERROR
  assert.equal(r.status, 400); assert.deepEqual(r.body.error.details, [{ field: 'userId', issue: 'Unknown field.' }]);
  r = await call('GET', '/api/streaks/not-a-uuid');
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
  assert.equal((await call('GET', '/api/nothing-here')).status, 404);
});

// ------------------------------------------------------------------ check-ins and streaks
t('check in, duplicate, window rules, undo, ownership', async () => {
  const h = add(U1, {});
  await seed(h, U1, [-5, -4, -3, -2, -1].map(day));
  let r = await call('GET', '/api/streaks');
  assert.equal(r.status, 200);
  const s = r.body.data.find((x) => x.habitId === h);
  assert.deepEqual(s, { habitId: h, currentStreak: 5, longestStreak: 5, lastCompletedDate: day(-1), atRisk: true, unit: 'days' });

  r = await call('POST', '/api/checkins', { body: { habitId: h } });
  assert.equal(r.status, 201);
  assert.equal(r.body.streak.currentStreak, 6); assert.equal(r.body.streak.atRisk, false);
  assert.equal(r.body.challengeProgress, null); assert.equal(r.body.checkin.date, TODAY);
  assert.match(r.body.checkin.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);          // no milliseconds (contract 3.5)
  const id = r.body.checkin.id;

  assert.equal((await call('POST', '/api/checkins', { body: { habitId: h } })).body.error.code, 'ALREADY_CHECKED_IN');
  assert.equal((await call('POST', '/api/checkins', { body: { habitId: h, date: day(1) } })).status, 400);   // future
  assert.equal((await call('POST', '/api/checkins', { body: { habitId: h, date: day(-8) } })).status, 400);  // > 7 days back
  assert.equal((await call('POST', '/api/checkins', { body: { habitId: crypto.randomUUID() } })).status, 404);
  assert.equal((await call('POST', '/api/checkins', { user: U2, body: { habitId: h } })).status, 404);        // someone else's habit

  assert.equal((await call('DELETE', `/api/checkins/${id}`, { user: U2 })).status, 404);                       // someone else's check-in
  r = await call('DELETE', `/api/checkins/${id}`);
  assert.equal(r.status, 200); assert.equal(r.body.streak.currentStreak, 5);

  r = await call('GET', `/api/checkins?habitId=${h}`);
  assert.equal(r.body.total, 5); assert.deepEqual([r.body.page, r.body.limit], [1, 20]);
  assert.equal((await call('GET', `/api/checkins?from=${day(-3)}`)).status, 400);                              // from without to
});

t('paused / archived habit -> 409 INVALID_STATE; weekday habit on an off day -> 409 NOT_DUE', async () => {
  const p = add(U1, { status: 'paused' });
  assert.equal((await call('POST', '/api/checkins', { body: { habitId: p } })).body.error.code, 'INVALID_STATE');
  const offDays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].filter((d) => d !== ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][dow]);
  const w = add(U1, { schedule: { type: 'weekdays', days: offDays } });                // everything except today
  assert.equal((await call('POST', '/api/checkins', { body: { habitId: w } })).body.error.code, 'NOT_DUE');
});

t('times_per_week: target reached => no more check-ins that week, weekProgress on the checklist', async () => {
  const h = add(U1, { schedule: { type: 'times_per_week', count: 1 } });
  let r = await call('GET', '/api/checklists');
  assert.equal(r.body.items.find((i) => i.habitId === h).weekProgress.done, 0);
  assert.equal((await call('POST', '/api/checkins', { body: { habitId: h } })).status, 201);
  r = await call('POST', '/api/checkins', { body: { habitId: h, date: day(-1) } });      // same week, target (1) reached
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'NOT_DUE');
  r = await call('GET', '/api/checklists');
  const item = r.body.items.find((i) => i.habitId === h);
  assert.equal(item.done, true); assert.deepEqual(item.weekProgress, { done: 1, target: 1 });
  assert.equal((await call('GET', `/api/streaks/${h}`)).body.unit, 'weeks');
});

// ------------------------------------------------------------------ checklist
t('checklist shape (contract 5.3) and its date rules', async () => {
  const d = add(U2, { name: 'Daily', category: 'health' });
  const c = add(U2, { type: 'challenge', name: '30 days', category: 'fitness', challenge: { startDate: day(-9), deadline: day(20) }, startDate: day(-9) });
  await seed(c, U2, [-9, -8, -7, -6, -5, -4, -3, -2].map(day));                              // 8 of 9 past days
  const r = await call('GET', '/api/checklists', { user: U2 });
  assert.equal(r.status, 200); assert.equal(r.body.date, TODAY); assert.deepEqual(r.body.summary, { due: 2, done: 0 });
  const daily = r.body.items.find((i) => i.habitId === d); const ch = r.body.items.find((i) => i.habitId === c);
  assert.deepEqual([daily.type, daily.done, daily.checkinId, daily.currentStreak, daily.challenge], ['habit', false, null, 0, null]);
  assert.deepEqual([ch.type, ch.currentStreak], ['challenge', null]);
  assert.deepEqual(ch.challenge, { deadline: day(20), daysLeft: 20, completionRate: 0.89 });
  assert.equal((await call('GET', `/api/checklists?date=${day(1)}`, { user: U2 })).status, 400);
  assert.equal((await call('GET', `/api/checklists?date=${day(-8)}`, { user: U2 })).status, 400);
});

// ------------------------------------------------------------------ challenges
t('challenge progress: matches the contract example, ended challenges lock and store their result', async () => {
  const c = add(U1, { type: 'challenge', name: '30 days of exercise', challenge: { startDate: day(-9), deadline: day(20) }, startDate: day(-9) });
  await seed(c, U1, [-9, -8, -7, -6, -5, -4, -3, -2].map(day));
  let r = await call('POST', '/api/checkins', { body: { habitId: c } });
  assert.equal(r.status, 201); assert.equal(r.body.streak, null);
  assert.deepEqual(r.body.challengeProgress, { habitId: c, name: '30 days of exercise', startDate: day(-9), deadline: day(20), state: 'active',
    dueDaysTotal: 30, dueDaysSoFar: 10, completedDays: 9, completionRate: 0.9, daysLeft: 20, result: null });
  assert.equal((await call('GET', `/api/streaks/${c}`)).body.error.code, 'INVALID_STATE');   // challenges are not streaks
  assert.equal((await call('GET', `/api/challenges/${r.body.checkin.habitId}`)).status, 200);

  const ended = add(U1, { type: 'challenge', name: 'Old', challenge: { startDate: day(-40), deadline: day(-10) }, startDate: day(-40) });
  await seed(ended, U1, Array.from({ length: 25 }, (_, i) => day(-40 + i)));                 // 25 of 31 = 0.806 => passed
  r = await call('GET', `/api/challenges/${ended}`);
  assert.equal(r.body.state, 'ended'); assert.equal(r.body.result, 'passed'); assert.equal(r.body.dueDaysTotal, 31);
  const stored = await db.query('SELECT result FROM streaks_challenge_results WHERE habit_id = $1', [ended]);
  assert.equal(stored.rows[0].result, 'passed');

  assert.equal((await call('POST', '/api/checkins', { body: { habitId: ended, date: day(-3) } })).body.error.code, 'CHALLENGE_ENDED');
  const one = (await db.query('SELECT id FROM streaks_checkins WHERE habit_id = $1 LIMIT 1', [ended])).rows[0].id;
  assert.equal((await call('DELETE', `/api/checkins/${one}`)).body.error.code, 'CHALLENGE_ENDED');
  r = await call('GET', '/api/challenges?state=ended');
  assert.ok(r.body.data.every((p) => p.state === 'ended'));
  assert.equal((await call('GET', `/api/challenges/${crypto.randomUUID()}`)).status, 404);
});

// ------------------------------------------------------------------ missed notes
t('missed notes: reasons, pending form, validation, NOT_MISSED, NOTE_EXISTS, edit, delete', async () => {
  const h = add(U1, { name: 'Walk' });
  await seed(h, U1, [-8, -7, -6].map(day));                          // streak of 3, then missed from day(-5)
  let r = await call('GET', '/api/missed-notes/reasons');
  assert.deepEqual(r.body.data.map((x) => x.id), ['forgot', 'too_busy', 'unwell', 'low_motivation', 'other']);

  r = await call('GET', '/api/missed-notes/pending');
  assert.deepEqual(r.body.data.find((p) => p.habitId === h), { habitId: h, name: 'Walk', date: day(-5), streakLost: 3 });

  r = await call('POST', '/api/missed-notes', { body: { habitId: h, date: day(-5), reasonCode: 'other' } });
  assert.equal(r.status, 400); assert.deepEqual(r.body.error.details[0].field, 'note');       // "other" needs text
  assert.equal((await call('POST', '/api/missed-notes', { body: { habitId: h, date: day(-5), reasonCode: 'nope' } })).status, 400);
  assert.equal((await call('POST', '/api/missed-notes', { body: { habitId: h, date: TODAY, reasonCode: 'forgot' } })).status, 400); // not past
  assert.equal((await call('POST', '/api/missed-notes', { body: { habitId: h, date: day(-7), reasonCode: 'forgot' } })).body.error.code, 'NOT_MISSED'); // completed day

  r = await call('POST', '/api/missed-notes', { body: { habitId: h, date: day(-5), reasonCode: 'too_busy', note: '  Worked late  ' } });
  assert.equal(r.status, 201); assert.equal(r.body.note, 'Worked late'); assert.equal(r.body.reasonCode, 'too_busy');
  const id = r.body.id;
  assert.equal((await call('POST', '/api/missed-notes', { body: { habitId: h, date: day(-5), reasonCode: 'forgot' } })).body.error.code, 'NOTE_EXISTS');
  assert.equal((await call('GET', '/api/missed-notes/pending')).body.data.some((p) => p.habitId === h), false);

  assert.equal((await call('PATCH', `/api/missed-notes/${id}`, { user: U2, body: { note: 'x' } })).status, 404);
  r = await call('PATCH', `/api/missed-notes/${id}`, { body: { reasonCode: 'other', note: 'Family visit' } });
  assert.equal(r.body.reasonCode, 'other'); assert.equal(r.body.note, 'Family visit');
  assert.equal((await call('PATCH', `/api/missed-notes/${id}`, { body: { note: null } })).status, 400);     // other => note required
  assert.equal((await call('PATCH', `/api/missed-notes/${id}`, { body: {} })).status, 400);

  r = await call('GET', `/api/missed-notes?habitId=${h}`);
  assert.equal(r.body.total, 1);
  assert.equal((await call('DELETE', `/api/missed-notes/${id}`)).status, 204);
});

// ------------------------------------------------------------------ resilience + internal routes (contract 6)
t('habits-service down -> 503 SERVICE_UNAVAILABLE (never a 500)', async () => {
  habitsDown = true;
  const r = await call('GET', '/api/checklists');
  habitsDown = false;
  assert.equal(r.status, 503); assert.equal(r.body.error.code, 'SERVICE_UNAVAILABLE');
});

t('internal routes: token required, data for time-service, cleanup for habits-service, anonymous stats', async () => {
  assert.equal((await call('GET', `/internal/streaks?userId=${U1}`, { token: null, user: null, role: null })).status, 401);
  const h = add(U1, {});
  await seed(h, U1, [-2, -1].map(day));
  let r = await call('GET', `/internal/checkins?userId=${U1}&from=${day(-3)}&to=${TODAY}`, { user: null, role: null });
  assert.ok(r.body.data.filter((c) => c.habitId === h).length === 2);

  const noteHabit1 = add(U1, {});
  const noteHabit2 = add(U2, {});
  await db.query(`INSERT INTO streaks_missed_notes (habit_id, user_id, missed_date, reason_code, note)
    VALUES ($1, $2, $3, 'forgot', 'U1 note'), ($4, $5, $3, 'unwell', 'U2 note')`,
  [noteHabit1, U1, day(-2), noteHabit2, U2]);
  assert.equal((await call('GET', `/internal/missed-notes?userId=${U1}&from=${day(-3)}&to=${TODAY}`, { token: null, user: null, role: null })).status, 401);
  r = await call('GET', `/internal/missed-notes?userId=${U1}&from=${day(-3)}&to=${TODAY}`, { user: null, role: null });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.length, 1);
  assert.equal(r.body.data[0].note, 'U1 note');
  assert.equal((await call('GET', `/internal/missed-notes?userId=${U1}&from=${TODAY}&to=${day(-3)}`, { user: null, role: null })).status, 400);
  r = await call('GET', `/internal/streaks?userId=${U1}`, { user: null, role: null });
  assert.equal(r.body.data.find((s) => s.habitId === h).currentStreak, 2);
  assert.ok(Array.isArray((await call('GET', `/internal/challenges?userId=${U1}`, { user: null, role: null })).body.data));

  r = await call('GET', '/internal/stats?range=30d', { user: null, role: null });
  assert.equal(r.body.range, '30d'); assert.equal(r.body.checkinsPerDay.length, 30);
  assert.equal(r.body.activeUsers, 2);
  assert.ok(r.body.challenges.passed >= 1);
  assert.equal(JSON.stringify(r.body).includes(U1), false);                                 // no user ids in stats

  r = await call('DELETE', `/internal/habits/${h}?userId=${U1}`, { user: null, role: null });
  assert.equal(r.status, 204);
  assert.equal((await db.query('SELECT count(*)::int n FROM streaks_checkins WHERE habit_id = $1', [h])).rows[0].n, 0);
  assert.equal((await call('DELETE', `/internal/habits/${h}?userId=${U1}`, { user: null, role: null })).status, 204); // idempotent
});

// ------------------------------------------------------------------ daily job (called by the Lambda)
t('job: stores results of ended challenges nobody re-opened; skips normal and weekly habits; is idempotent', async () => {
  const c = add(U1, { type: 'challenge', name: 'Old2', challenge: { startDate: day(-30), deadline: day(-5) }, startDate: day(-30) });
  await seed(c, U1, Array.from({ length: 26 }, (_, i) => day(-30 + i)));                   // all 26 days done => passed
  const normal = add(U1, {}); await seed(normal, U1, [day(-20)]);
  const weekly = add(U1, { type: 'challenge', schedule: { type: 'times_per_week', count: 3 }, challenge: { startDate: day(-30), deadline: day(-5) }, startDate: day(-30) });
  await seed(weekly, U1, [day(-20)]);

  assert.equal((await call('POST', '/internal/jobs/finalize-challenges', { token: null, user: null, role: null })).status, 401);
  assert.equal((await call('POST', '/internal/jobs/finalize-challenges?limit=0', { user: null, role: null })).status, 400);
  assert.equal((await call('POST', '/internal/jobs/finalize-challenges?after=nope', { user: null, role: null })).status, 400);

  let r = await call('POST', '/internal/jobs/finalize-challenges', { user: null, role: null });
  assert.equal(r.status, 200); assert.ok(r.body.finalized >= 1); assert.equal(r.body.nextCursor, null);
  const stored = (id) => db.query('SELECT result FROM streaks_challenge_results WHERE habit_id = $1', [id]);
  assert.equal((await stored(c)).rows[0].result, 'passed');
  assert.equal((await stored(normal)).rows.length, 0);
  assert.equal((await stored(weekly)).rows.length, 0);                                       // left for the owner's next read (week-start unknown)

  r = await call('POST', '/internal/jobs/finalize-challenges', { user: null, role: null });
  assert.equal(r.body.finalized, 0);                                                         // nothing new the second time
  r = await call('POST', '/internal/jobs/finalize-challenges?limit=1', { user: null, role: null });
  assert.ok(r.body.nextCursor === null || /^[0-9a-f-]{36}$/.test(r.body.nextCursor));        // paging cursor is a habit id
});
