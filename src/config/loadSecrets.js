/**
 * Loads secrets from AWS at startup, BEFORE config/env.js validates process.env.
 *   SSM_INTERNAL_TOKEN_PARAM  -> INTERNAL_TOKEN   (SSM Parameter Store SecureString, encrypted with KMS)
 *   SECRET_DATABASE_URL_ID    -> DATABASE_URL     (AWS Secrets Manager)
 * Contract 3.3: the token is stored in Secrets Manager or SSM, never in the code.
 *
 * Works the same locally and in AWS: if AWS_ENDPOINT_URL is set (Floci, http://floci:4566) the SDK talks to Floci;
 * if not, it talks to real AWS using the task's IAM role. Credentials come from the usual AWS_* env vars.
 *
 * Precedence: a plain env var (INTERNAL_TOKEN / DATABASE_URL), if present, always wins (handy for quick local runs).
 * Both lookups retry for a while because, in docker compose, Floci / the init job may still be starting.
 */
const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const clientConfig = () => ({
  region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1',
  endpoint: process.env.AWS_ENDPOINT_URL || undefined,
});

async function withRetry(label, fn, { retries, delayMs }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries) throw new Error(`Could not read ${label}: ${err.message}`);
      console.log(`AWS not ready for ${label} (${err.name}), retrying ${attempt}/${retries}...`);
      await sleep(delayMs);
    }
  }
}

async function loadSecrets({ retries = 30, delayMs = 1000 } = {}) {
  let loaded = false;

  const param = process.env.SSM_INTERNAL_TOKEN_PARAM;
  if (param && !process.env.INTERNAL_TOKEN) {
    const ssm = new SSMClient(clientConfig());
    const out = await withRetry(`SSM parameter ${param}`,
      () => ssm.send(new GetParameterCommand({ Name: param, WithDecryption: true })), { retries, delayMs });
    process.env.INTERNAL_TOKEN = out.Parameter.Value;               // never logged
    console.log(`Loaded INTERNAL_TOKEN from SSM parameter ${param}`);
    loaded = true;
  }

  const secretId = process.env.SECRET_DATABASE_URL_ID;
  if (secretId && !process.env.DATABASE_URL) {
    const sm = new SecretsManagerClient(clientConfig());
    const out = await withRetry(`Secrets Manager secret ${secretId}`,
      () => sm.send(new GetSecretValueCommand({ SecretId: secretId })), { retries, delayMs });
    process.env.DATABASE_URL = out.SecretString;                    // never logged
    console.log(`Loaded DATABASE_URL from Secrets Manager secret ${secretId}`);
    loaded = true;
  }
  return loaded;
}

module.exports = { loadSecrets };
