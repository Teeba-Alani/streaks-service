// Secrets Manager loading and CloudWatch Logs sending, tested with the REAL AWS SDK against tiny fake endpoints.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { CloudWatchLogsClient } = require('@aws-sdk/client-cloudwatch-logs');
const { loadSecrets } = require('../src/config/loadSecrets');
const CloudWatchSink = require('../src/utils/cloudwatchSink');

Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_DEFAULT_REGION: 'us-east-1' });
const reset = () => {
  for (const k of ['INTERNAL_TOKEN', 'DATABASE_URL', 'SSM_INTERNAL_TOKEN_PARAM', 'SECRET_DATABASE_URL_ID', 'AWS_ENDPOINT_URL', 'AWS_MAX_ATTEMPTS'])
    delete process.env[k];
};

/** handler(target, body) -> [status, json]. Records every call. */
function fakeAws(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const target = req.headers['x-amz-target']; const body = JSON.parse(raw || '{}');
      calls.push({ target, body });
      const [status, json] = handler(target, body);
      res.statusCode = status; res.setHeader('content-type', 'application/x-amz-json-1.1');
      if (status >= 400) res.setHeader('x-amzn-errortype', json.__type);
      res.end(JSON.stringify(json));
    });
  });
  return new Promise((r) => server.listen(0, () => r({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

test('Secrets Manager: DATABASE_URL is read from the secret; SSM token too, in one call', async () => {
  reset();
  const f = await fakeAws((t) => t === 'secretsmanager.GetSecretValue'
    ? [200, { SecretString: 'postgres://u:p@db.example/streaks' }]
    : [200, { Parameter: { Name: 'x', Value: 'token-from-ssm-1234567890' } }]);
  Object.assign(process.env, { AWS_ENDPOINT_URL: f.url, SECRET_DATABASE_URL_ID: 'habit-tracker/streaks/database-url', SSM_INTERNAL_TOKEN_PARAM: '/p' });
  assert.equal(await loadSecrets({ retries: 1 }), true);
  assert.equal(process.env.DATABASE_URL, 'postgres://u:p@db.example/streaks');
  assert.equal(process.env.INTERNAL_TOKEN, 'token-from-ssm-1234567890');
  assert.deepEqual(f.calls.find((c) => c.target === 'secretsmanager.GetSecretValue').body, { SecretId: 'habit-tracker/streaks/database-url' });
  f.server.close(); reset();
});

test('a DATABASE_URL env var wins and Secrets Manager is not called', async () => {
  reset();
  const f = await fakeAws(() => [200, { SecretString: 'should-not-be-used' }]);
  Object.assign(process.env, { AWS_ENDPOINT_URL: f.url, SECRET_DATABASE_URL_ID: 's', DATABASE_URL: 'memory' });
  assert.equal(await loadSecrets({ retries: 1 }), false);
  assert.equal(process.env.DATABASE_URL, 'memory'); assert.equal(f.calls.length, 0);
  f.server.close(); reset();
});

test('CloudWatch sink: creates group + stream (existing is fine) and sends batched events', async () => {
  reset();
  const f = await fakeAws((t) => t === 'Logs_20140328.CreateLogGroup'
    ? [400, { __type: 'ResourceAlreadyExistsException', message: 'exists' }] : [200, {}]);
  const client = new CloudWatchLogsClient({ region: 'us-east-1', endpoint: f.url, maxAttempts: 1 });
  const sink = new CloudWatchSink({ group: '/habit-tracker/streaks-service', client, flushMs: 60_000 });
  await sink.start();                                           // must not throw although the group already exists
  sink.write({ requestId: 'r1', path: '/api/streaks', status: 200 });
  sink.write({ requestId: 'r2', path: '/api/checkins', status: 201 });
  await sink.close();
  const put = f.calls.find((c) => c.target === 'Logs_20140328.PutLogEvents').body;
  assert.equal(put.logGroupName, '/habit-tracker/streaks-service');
  assert.equal(put.logEvents.length, 2);
  assert.equal(JSON.parse(put.logEvents[1].message).requestId, 'r2');
  f.server.close();
});

test('CloudWatch sink: a failing endpoint never throws into the request path', async () => {
  const f = await fakeAws((t) => (t === 'Logs_20140328.PutLogEvents' ? [500, { __type: 'InternalFailure', message: 'boom' }] : [200, {}]));
  const client = new CloudWatchLogsClient({ region: 'us-east-1', endpoint: f.url, maxAttempts: 1 });
  const sink = new CloudWatchSink({ group: 'g', client, flushMs: 60_000 });
  await sink.start();
  sink.write({ a: 1 });
  await assert.doesNotReject(sink.close());
  f.server.close();
});

test('initLogging: CloudWatch unreachable => service keeps running (returns false, does not throw)', async () => {
  reset();
  Object.assign(process.env, { CLOUDWATCH_LOG_GROUP: 'g', AWS_ENDPOINT_URL: 'http://127.0.0.1:9', AWS_MAX_ATTEMPTS: '1' });
  const { initLogging } = require('../src/utils/logger');
  assert.equal(await initLogging(), false);
  delete process.env.CLOUDWATCH_LOG_GROUP; reset();
});
