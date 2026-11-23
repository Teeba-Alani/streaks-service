/** Loads and VALIDATES environment variables once at startup (fail fast on a missing secret). */
require('dotenv').config();
const { z } = require('zod');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3002),
  DATABASE_URL: z.string().min(1),
  INTERNAL_TOKEN: z.string().min(16),
  HABITS_SERVICE_URL: z.string().url(),
  HABITS_TIMEOUT_MS: z.coerce.number().int().min(200).max(3000).default(2500),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
module.exports = Object.freeze(parsed.data);
