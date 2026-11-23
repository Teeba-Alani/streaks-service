/**
 * A MOCK of habits-service (contract section 6) so you can run and try streaks-service alone.
 * NOT part of the real system: Ahmed's habits-service replaces it (same hostname/port in docker compose).
 *
 * Demo user: 00000000-0000-4000-8000-000000000001   (send it as X-User-Id)
 * Habits are created relative to today, so the demo always looks fresh.
 */
const http = require('node:http');

const TOKEN = process.env.INTERNAL_TOKEN || 'local-dev-internal-token-123';
const PORT = Number(process.env.PORT || 3001);
const DEMO_USER = '00000000-0000-4000-8000-000000000001';

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const mk = (n, over) => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`, userId: DEMO_USER, type: 'habit', description: null,
  category: 'study', tags: [], reminderTime: null, status: 'active', pausedUntil: null, challenge: null, templateId: null,
  startDate: day(-30), createdAt: `${day(-30)}T10:00:00Z`, updatedAt: `${day(-30)}T10:00:00Z`, ...over,
});

const habits = [
  mk(1, { name: 'Read before bed', schedule: { type: 'daily' } }),
  mk(2, { name: 'Gym', category: 'fitness', schedule: { type: 'weekdays', days: ['mon', 'wed', 'fri'] } }),
  mk(3, { name: 'Go for a walk', category: 'health', schedule: { type: 'times_per_week', count: 3 } }),
  mk(4, { name: '30 days of exercise', category: 'fitness', type: 'challenge', schedule: { type: 'daily' }, startDate: day(-5),
    challenge: { startDate: day(-5), deadline: day(24), state: 'active' } }),
];

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/health') return json(200, { status: 'ok', service: 'mock-habits-service' });
  if (req.headers['x-internal-token'] !== TOKEN) return json(401, { error: { code: 'UNAUTHENTICATED' } });

  const mine = habits.filter((h) => h.userId === url.searchParams.get('userId'));
  if (url.pathname === '/internal/habits/due') {
    const d = url.searchParams.get('date');
    return json(200, { data: mine.filter((h) => h.status === 'active' && (!h.challenge || (d >= h.challenge.startDate && d <= h.challenge.deadline))) });
  }
  if (url.pathname === '/internal/habits') {
    const ids = url.searchParams.get('ids');
    return json(200, { data: mine.filter((h) => h.status !== 'archived' && (!ids || ids.split(',').includes(h.id))) });
  }
  const m = url.pathname.match(/^\/internal\/habits\/(.+)$/);
  const h = m && mine.find((x) => x.id === m[1]);
  return h ? json(200, h) : json(404, { error: { code: 'NOT_FOUND' } });
}).listen(PORT, () => console.log(`mock habits-service on :${PORT} (demo user ${DEMO_USER})`));
