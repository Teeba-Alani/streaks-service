const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeHabit } = require('../src/domain/habitModel');
const { analyzeStreak, isMissedDay, isDueForCheckin } = require('../src/domain/streakEngine');
const { analyzeChallenge } = require('../src/domain/challengeEngine');

// 2026-11-22 is a SUNDAY. 23=Mon 25=Wed 27=Fri 30=Mon, Dec 2=Wed.
const mk = (raw, today) =>
  normalizeHabit({ id: 'h', name: 'x', type: 'habit', status: 'active', createdAt: '2026-11-01T10:00:00Z', ...raw }, { today, timezone: 'UTC' });
const M = (...d) => new Map(d.map((x, i) => [x, `id${i}`]));
const ctx = (today, weekStartsOn = 'sunday') => ({ today, weekStartsOn });
const DAILY = { schedule: { type: 'daily' } };

test('daily: consecutive days up to today', () => {
  const t = '2026-11-22';
  const r = analyzeStreak(mk(DAILY, t), M('2026-11-20', '2026-11-21', '2026-11-22'), ctx(t));
  assert.equal(r.currentStreak, 3); assert.equal(r.atRisk, false); assert.equal(r.unit, 'days');
});

test('daily: today still open keeps the streak and is atRisk (contract 4.7)', () => {
  const t = '2026-11-22';
  const r = analyzeStreak(mk(DAILY, t), M('2026-11-20', '2026-11-21'), ctx(t));
  assert.equal(r.currentStreak, 2); assert.equal(r.atRisk, true);
});

test('daily: missed day breaks it, longest is kept, break is reported', () => {
  const t = '2026-11-22';
  const r = analyzeStreak(mk(DAILY, t), M('2026-11-19', '2026-11-20'), ctx(t));
  assert.equal(r.currentStreak, 0); assert.equal(r.longestStreak, 2);
  assert.deepEqual(r.breaks.at(-1), { date: '2026-11-21', streakLost: 2 });
});

test('first days not done is not a broken streak', () => {
  const t = '2026-11-22';
  const r = analyzeStreak(mk({ ...DAILY, startDate: '2026-11-20' }, t), M(), ctx(t));
  assert.equal(r.currentStreak, 0); assert.equal(r.breaks.length, 0);
});

test('weekdays Mon/Wed/Fri: off days do not break, a missed due day does', () => {
  const sch = { schedule: { type: 'weekdays', days: ['mon', 'wed', 'fri'] } };
  const done = M('2026-11-23', '2026-11-25', '2026-11-27');
  assert.equal(analyzeStreak(mk(sch, '2026-11-30'), done, ctx('2026-11-30')).currentStreak, 3);      // Mon 30 still open
  const broken = analyzeStreak(mk(sch, '2026-12-02'), done, ctx('2026-12-02'));                      // Mon 30 missed
  assert.equal(broken.currentStreak, 0);
  assert.deepEqual(broken.breaks.at(-1), { date: '2026-11-30', streakLost: 3 });
});

test('paused days are frozen: they neither add to nor break the streak (contract 4.7)', () => {
  const t = '2026-11-22';
  const h = mk({ ...DAILY, pausedPeriods: [{ from: '2026-11-20', to: '2026-11-21' }] }, t);
  const r = analyzeStreak(h, M('2026-11-18', '2026-11-19', '2026-11-22'), ctx(t));
  assert.equal(r.currentStreak, 3);
});

const TPW3 = { schedule: { type: 'times_per_week', count: 3 } };

test('times_per_week: streak counts WEEKS in a row where the target was reached', () => {
  // Week Sun15..Sat21 reached (16,17,18). Today Sun 22 = new week, nothing yet => still 1, atRisk.
  const t = '2026-11-22';
  const r = analyzeStreak(mk(TPW3, t), M('2026-11-16', '2026-11-17', '2026-11-18'), ctx(t));
  assert.equal(r.currentStreak, 1); assert.equal(r.unit, 'weeks'); assert.equal(r.atRisk, true);
  assert.deepEqual(r.weekProgress, { done: 0, target: 3 });
});

test('times_per_week: reaching the target mid-week counts that week immediately', () => {
  const t = '2026-11-25';
  const r = analyzeStreak(mk(TPW3, t), M('2026-11-16', '2026-11-17', '2026-11-18', '2026-11-22', '2026-11-23', '2026-11-24'), ctx(t));
  assert.equal(r.currentStreak, 2); assert.equal(r.atRisk, false);
});

test('times_per_week: a closed week below target breaks the streak; break offers the last free day', () => {
  const t = '2026-11-22';
  // Week 8-14 reached (9,10,11), week 15-21 only 2 of 3 => the 1-week streak is broken.
  const r = analyzeStreak(mk(TPW3, t), M('2026-11-09', '2026-11-10', '2026-11-11', '2026-11-16', '2026-11-17'), ctx(t));
  assert.equal(r.currentStreak, 0);
  assert.deepEqual(r.breaks, [{ date: '2026-11-21', streakLost: 1 }]);
  // No streak existed before => nothing to "break", so no note form.
  assert.equal(analyzeStreak(mk(TPW3, t), M('2026-11-16', '2026-11-17'), ctx(t)).breaks.length, 0);
});

test('times_per_week: weekStartsOn changes which days form a week', () => {
  // Monday-start weeks: Mon16..Sun22. Done Mon/Tue/Wed => reached; Sunday 22 is still the same week.
  const t = '2026-11-22';
  const r = analyzeStreak(mk(TPW3, t), M('2026-11-16', '2026-11-17', '2026-11-18'), ctx(t, 'monday'));
  assert.equal(r.currentStreak, 1); assert.equal(r.atRisk, false);
});

test('times_per_week: habit created late in a week is only expected to do what fits (pro-rated target)', () => {
  const h = mk({ ...TPW3, createdAt: '2026-11-21T10:00:00Z' }, '2026-11-22'); // created Saturday
  assert.equal(analyzeStreak(h, M('2026-11-21'), ctx('2026-11-22')).currentStreak, 1);
});

test('isDueForCheckin: weekly habit stops being due once the week target is reached', () => {
  const t = '2026-11-25';
  const h = mk({ schedule: { type: 'times_per_week', count: 1 } }, t);
  assert.equal(isDueForCheckin(h, M(), '2026-11-25', ctx(t)), true);
  assert.equal(isDueForCheckin(h, M('2026-11-23'), '2026-11-25', ctx(t)), false);
});

test('isMissedDay: daily due-and-undone yes; done / future / not due no', () => {
  const t = '2026-11-22';
  const h = mk({ schedule: { type: 'weekdays', days: ['mon', 'wed', 'fri'] } }, t);
  assert.equal(isMissedDay(h, M('2026-11-23'), '2026-11-25', { ...ctx(t) }), false);   // future
  assert.equal(isMissedDay(h, M(), '2026-11-20', ctx(t)), true);                         // Fri missed
  assert.equal(isMissedDay(h, M(), '2026-11-21', ctx(t)), false);                        // Sat not due
  assert.equal(isMissedDay(h, M('2026-11-20'), '2026-11-20', ctx(t)), false);            // completed
});

const CH = (start, deadline, extra = {}) =>
  ({ type: 'challenge', schedule: { type: 'daily' }, challenge: { startDate: start, deadline }, ...extra });
const days = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10));

test('challenge: in progress reports totals, rate and days left', () => {
  const t = '2026-11-18';
  const p = analyzeChallenge(mk(CH('2026-11-16', '2026-11-25'), t), M('2026-11-16', '2026-11-17', '2026-11-18'), ctx(t));
  assert.deepEqual(
    { s: p.state, total: p.dueDaysTotal, so: p.dueDaysSoFar, c: p.completedDays, r: p.completionRate, d: p.daysLeft, res: p.result },
    { s: 'active', total: 10, so: 3, c: 3, r: 1, d: 7, res: null });
});

test('challenge: today open is not counted as missed yet', () => {
  const t = '2026-11-18';
  const p = analyzeChallenge(mk(CH('2026-11-16', '2026-11-25'), t), M('2026-11-16', '2026-11-17'), ctx(t));
  assert.equal(p.dueDaysSoFar, 2); assert.equal(p.completionRate, 1);
});

test('challenge: ended, pass mark is 0.8 (exactly 0.8 passes, below fails)', () => {
  const t = '2026-11-15';
  const base = mk(CH('2026-11-01', '2026-11-10'), t);
  assert.equal(analyzeChallenge(base, M(...days('2026-11-01', 8)), ctx(t)).result, 'passed');   // 8/10 = 0.8
  assert.equal(analyzeChallenge(base, M(...days('2026-11-01', 7)), ctx(t)).result, 'failed');   // 7/10
  assert.equal(analyzeChallenge(base, M(), ctx(t)).daysLeft, 0);
});

test('challenge: stored result wins (result is set once)', () => {
  const t = '2026-11-15';
  const p = analyzeChallenge(mk(CH('2026-11-01', '2026-11-10'), t), M(), ctx(t), 'passed');
  assert.equal(p.result, 'passed');
});

test('challenge: upcoming', () => {
  const p = analyzeChallenge(mk(CH('2026-12-01', '2026-12-10'), '2026-11-22'), M(), ctx('2026-11-22'));
  assert.equal(p.state, 'upcoming'); assert.equal(p.dueDaysSoFar, 0); assert.equal(p.completionRate, 0);
});

test('challenge with times_per_week schedule: weeks contribute min(count, active days)', () => {
  const t = '2026-11-30';
  const h = mk(CH('2026-11-22', '2026-12-05', { schedule: { type: 'times_per_week', count: 3 } }), t);
  const p = analyzeChallenge(h, M('2026-11-22', '2026-11-23', '2026-11-24'), ctx(t));
  assert.equal(p.dueDaysTotal, 6); assert.equal(p.completedDays, 3); assert.equal(p.dueDaysSoFar, 3);
});
