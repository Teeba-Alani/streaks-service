// Tests loadSecrets with the REAL AWS SDK against a tiny fake SSM endpoint (what Floci provides in docker).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { loadSecrets } = require('../src/config/loadSecrets');

function fakeSsm(value) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ target: req.headers['x-amz-target'], body: JSON.parse(body || '{}') });
      res.setHeader('content-type', 'application/x-amz-json-1.1');
      res.end(JSON.stringify({ Parameter: { Name: 'x', Type: 'SecureString', Value: value } }));
    });
  });
  return new Promise((r) => server.listen(0, () => r({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}
const reset = () => { for (const k of ['INTERNAL_TOKEN', 'SSM_INTERNAL_TOKEN_PARAM', 'AWS_ENDPOINT_URL']) delete process.env[k]; };
Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_DEFAULT_REGION: 'us-east-1' });

test('reads the token from SSM (decrypted) and puts it in INTERNAL_TOKEN', async () => {
  reset();
  const f = await fakeSsm('token-from-ssm-1234567890');
  Object.assign(process.env, { SSM_INTERNAL_TOKEN_PARAM: '/habit-tracker/internal-token', AWS_ENDPOINT_URL: f.url });
  assert.equal(await loadSecrets({ retries: 1 }), true);
  assert.equal(process.env.INTERNAL_TOKEN, 'token-from-ssm-1234567890');
  assert.equal(f.seen[0].target, 'AmazonSSM.GetParameter');
  assert.deepEqual(f.seen[0].body, { Name: '/habit-tracker/internal-token', WithDecryption: true });
  f.server.close(); reset();
});

test('an INTERNAL_TOKEN env var wins and SSM is not called', async () => {
  reset();
  const f = await fakeSsm('should-not-be-used');
  Object.assign(process.env, { SSM_INTERNAL_TOKEN_PARAM: '/p', AWS_ENDPOINT_URL: f.url, INTERNAL_TOKEN: 'from-env-1234567890123' });
  assert.equal(await loadSecrets({ retries: 1 }), false);
  assert.equal(process.env.INTERNAL_TOKEN, 'from-env-1234567890123'); assert.equal(f.seen.length, 0);
  f.server.close(); reset();
});

test('no SSM parameter configured: does nothing', async () => {
  reset();
  assert.equal(await loadSecrets(), false);
});

test('unreachable SSM: gives up after the retries with a clear error', async () => {
  reset();
  Object.assign(process.env, { SSM_INTERNAL_TOKEN_PARAM: '/p', AWS_ENDPOINT_URL: 'http://127.0.0.1:9' });
  await assert.rejects(loadSecrets({ retries: 2, delayMs: 10 }), /Could not read SSM parameter \/p/);
  reset();
});
