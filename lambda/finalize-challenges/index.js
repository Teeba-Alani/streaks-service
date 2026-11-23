/**
 * AWS Lambda: runs once a day (EventBridge schedule).
 *   1. asks streaks-service to save the result of ended challenges   POST /internal/jobs/finalize-challenges
 *   2. reads the anonymous platform stats                            GET  /internal/stats?range=30d
 *   3. archives them in S3 as  stats/YYYY-MM-DD.json                 (no user ids: stats contain totals only)
 *
 * Environment variables (set when the function is created, see scripts/floci-init.sh):
 *   STREAKS_SERVICE_URL, SSM_INTERNAL_TOKEN_PARAM, REPORT_BUCKET, LAMBDA_AWS_ENDPOINT_URL (Floci only)
 * The AWS SDK v3 is already part of the Node 20 Lambda runtime, so nothing is bundled.
 */
const MAX_PAGES = 50;

function defaultDeps(env) {
  const endpoint = env.LAMBDA_AWS_ENDPOINT_URL || undefined;          // unset in real AWS
  const region = env.AWS_REGION || env.AWS_DEFAULT_REGION || 'us-east-1';
  return {
    env,
    fetchFn: (url, opts) => fetch(url, { ...opts, signal: AbortSignal.timeout(25_000) }),
    async getToken() {
      const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
      const out = await new SSMClient({ region, endpoint })
        .send(new GetParameterCommand({ Name: env.SSM_INTERNAL_TOKEN_PARAM, WithDecryption: true }));
      return out.Parameter.Value;
    },
    async putObject(params) {
      const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
      await new S3Client({ region, endpoint, forcePathStyle: true }).send(new PutObjectCommand(params));
    },
    now: () => new Date(),
  };
}

async function run(deps) {
  const { env, fetchFn, getToken, putObject, now } = deps;
  const base = env.STREAKS_SERVICE_URL;
  const token = await getToken();
  const headers = { 'x-internal-token': token, 'x-request-id': `lambda-${now().getTime()}` };

  const call = async (method, path) => {
    const res = await fetchFn(`${base}${path}`, { method, headers });
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);   // makes the Lambda run FAIL, so it shows in metrics/alarms
    return res.json();
  };

  let cursor = null; let pages = 0; let processed = 0; let finalized = 0;
  do {
    const page = await call('POST', `/internal/jobs/finalize-challenges${cursor ? `?after=${cursor}` : ''}`);
    processed += page.processed; finalized += page.finalized; cursor = page.nextCursor; pages += 1;
  } while (cursor && pages < MAX_PAGES);

  const stats = await call('GET', '/internal/stats?range=30d');
  const date = now().toISOString().slice(0, 10);
  const key = `stats/${date}.json`;
  await putObject({
    Bucket: env.REPORT_BUCKET, Key: key, ContentType: 'application/json',
    Body: JSON.stringify({ generatedAt: now().toISOString(), finalize: { processed, finalized, pages }, stats }),
  });
  return { statusCode: 200, key, processed, finalized };
}

exports.run = run;
exports.handler = async () => run(defaultDeps(process.env));
