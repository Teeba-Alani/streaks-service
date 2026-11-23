// The Lambda's logic with fake HTTP and fake AWS (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('../lambda/finalize-challenges/index.js');

const env = { STREAKS_SERVICE_URL: 'http://streaks-service:3002', REPORT_BUCKET: 'reports' };
const now = () => new Date('2026-11-23T03:00:00Z');
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('walks every page of the finalize job, then archives the anonymous stats in S3', async () => {
  const calls = []; const puts = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, method: opts.method, token: opts.headers['x-internal-token'] });
    if (url.includes('/internal/jobs/finalize-challenges?after=cursor-1')) return json(200, { processed: 1, finalized: 0, nextCursor: null });
    if (url.includes('/internal/jobs/finalize-challenges')) return json(200, { processed: 2, finalized: 1, nextCursor: 'cursor-1' });
    return json(200, { range: '30d', checkinsPerDay: [], challenges: { passed: 1, failed: 0 } });
  };
  const out = await run({ env, fetchFn, getToken: async () => 'secret-token', putObject: async (p) => puts.push(p), now });

  assert.deepEqual(calls.map((c) => `${c.method} ${c.url.replace(env.STREAKS_SERVICE_URL, '')}`), [
    'POST /internal/jobs/finalize-challenges',
    'POST /internal/jobs/finalize-challenges?after=cursor-1',
    'GET /internal/stats?range=30d',
  ]);
  assert.ok(calls.every((c) => c.token === 'secret-token'));
  assert.equal(out.key, 'stats/2026-11-23.json');
  assert.equal(puts[0].Bucket, 'reports'); assert.equal(puts[0].Key, 'stats/2026-11-23.json');
  const body = JSON.parse(puts[0].Body);
  assert.deepEqual(body.finalize, { processed: 3, finalized: 1, pages: 2 });
  assert.deepEqual(body.stats.challenges, { passed: 1, failed: 0 });
  assert.equal(JSON.stringify(body).includes('userId'), false);        // the archive never contains user ids
});

test('a failing service makes the run FAIL (so it shows up in metrics) and nothing is written to S3', async () => {
  const puts = [];
  const fetchFn = async () => json(503, {});
  await assert.rejects(run({ env, fetchFn, getToken: async () => 't', putObject: async (p) => puts.push(p), now }), /answered 503/);
  assert.equal(puts.length, 0);
});
