# streaks-service (Teeba)

Check-ins, streaks, challenge progress and missed-day notes for the habit tracker.
Built against `gateway/docs/api-contract.md` v0.1. Problems found in the contract are in **`contract-issues.md`**.
Stack: Node 18+, Express 5, PostgreSQL via `pg`, zod. Port **3002**.

```
Browser ──▶ Gateway :3000 ──▶ streaks-service :3002 ──▶ habits-service :3001   (pull: due habits, habit details)
                                   ▲
              time-service :3003 ──┘   (pull: check-ins, streaks, challenges, stats)
habits-service ──▶ DELETE /internal/habits/:habitId   (when a habit is deleted)
```
streaks-service owns only `streaks_*` tables and never reads another service's data directly: it asks habits-service.

## Folder structure
```
migrations/001_init.sql        streaks_checkins, streaks_missed_notes, streaks_challenge_results
scripts/migrate.js             npm run migrate (direct PostgreSQL URL)
tests/engine.test.js           unit tests: streak + challenge rules (no DB)
tests/api.test.js              contract tests: real Postgres + fake habits-service
src/
  server.js · app.js
  config/env.js                validated env vars
  db/pool.js                   PostgreSQL pool
  domain/                      PURE logic (no DB, no HTTP)
    streakEngine.js            streaks: daily, weekdays, times_per_week, paused days
    challengeEngine.js         challenge progress + pass/fail (CHALLENGE_PASS_RATE)
    habitModel.js              normalizes a Habit from habits-service; "is it due/active on this date?"
    dates.js · constants.js
  clients/habitsClient.js      calls habits-service internal routes (timeout -> 503)
  routes/                      URL + validation schema + controller (nothing else)
  controllers/                 HTTP in/out: read req, call ONE service, send res
  services/                    business rules (checklist, checkin, streak, missedNote, internal, habit)
  repositories/                SQL only
  middleware/                  auth (X-Internal-Token, X-User-*), validate, content-type, errors, request id
```
Layers: **routes → controllers → services → repositories → DB**; `domain/` is pure and used by services.

## Run with the team stack

Use the [gateway repository](https://github.com/Teeba-Alani/habitTracker-gateway) for the full app. The [Floci EC2 deployment](https://github.com/Teeba-Alani/habitTracker-gateway/tree/main/aws) uses PostgreSQL 16 on a dedicated emulated EC2 instance. The quicker Docker Compose mode uses a PostgreSQL container. Both modes supply `DATABASE_URL` and run the Service B migrations. Service B owns only the `streaks_*` tables.

## Standalone development

Set the database URL, internal token and Service A URL in `.env` before migrating.

```bash
npm install
cp .env.example .env
npm run migrate
npm run dev
npm test                                   # engine tests (API tests are skipped without a database)
TEST_DATABASE_URL=postgres://... npm test  # full contract suite against a real Postgres
```

## Routes implemented (all from the contract)
| Route | Status codes covered |
|---|---|
| `GET /api/checklists?date=` | 200, 400, 503 |
| `POST /api/checkins` `{habitId, date?}` | 201, 400, 404, 409 `ALREADY_CHECKED_IN` / `NOT_DUE` / `INVALID_STATE` / `CHALLENGE_ENDED`, 413, 415 |
| `DELETE /api/checkins/:id` | 200, 400, 404, 409 `CHALLENGE_ENDED` |
| `GET /api/checkins?habitId&from&to&page&limit` | 200, 400 |
| `GET /api/streaks?sort=` · `GET /api/streaks/:habitId` | 200, 400, 404, 409 `INVALID_STATE` (a challenge) |
| `GET /api/challenges?state=` · `GET /api/challenges/:habitId` | 200, 400, 404 |
| `POST /api/missed-notes` | 201, 400, 404, 409 `NOT_MISSED` / `NOTE_EXISTS` / `CHALLENGE_ENDED` |
| `GET /api/missed-notes` · `PATCH` / `DELETE /api/missed-notes/:id` | 200 / 204, 404, 409 `CHALLENGE_ENDED` |
| `GET /internal/checkins` · `/internal/missed-notes` · `/internal/streaks` · `/internal/challenges` · `/internal/stats` | 200 (token required) |

`GET /internal/missed-notes?userId=&from=&to=` returns `{ data: [MissedNote, ...] }` for the requested user's date range (same range validation as `/internal/checkins`). `/internal/stats` includes `activeUsers`, the number of distinct users with at least one check-in in the selected period; it exposes no user identifiers.

| `DELETE /internal/habits/:habitId?userId=` | 204, idempotent |

**Proposed additions (see contract-issues.md #1, #5, #7):**
`GET /api/missed-notes/reasons` (dropdown options), `GET /api/missed-notes/pending` (which broken streaks to ask about),
`reasonCode` on missed notes, `unit` on Streak, `weekProgress` on checklist items, header `X-User-Week-Starts-On`.

Global rules done: every route except `/health` needs `X-Internal-Token` (401); `/api/*` needs `X-User-Id` (UUID) and role `user` (admin gets 403);
415 / 413 (10 KB) / unknown body fields rejected with `400`; error shape `{ error: { code, message, details?, requestId } }`;
UUID ids; `YYYY-MM-DD` dates in the user's time zone; timestamps without milliseconds; camelCase; ownership filtered in every query (others' items are `404`);
`X-Request-Id` echoed and written in every JSON log line.

## What the other services/gateway must provide
**Gateway:** forward `X-Internal-Token`, `X-User-Id`, `X-User-Role`, `X-User-Timezone`, `X-Request-Id`, and add `X-User-Week-Starts-On`.

**habits-service** (internal routes, contract §6): `GET /internal/habits?userId=&ids=&includeArchived=`, `GET /internal/habits/due?userId=&date=`, `GET /internal/habits/:id?userId=` (404 if not that user's).
The Habit object should also carry **`startDate`** and **`pausedPeriods`** (`[{from, to|null}]`, with `to` inclusive). Ahmed is adding these fields to habits-service; streaks-service already reads them. Without them streaks are wrong after a pause or across time zones (contract-issues.md #3).
When a habit is deleted it must call `DELETE {streaks}/internal/habits/:habitId?userId=`.
`due` should list `times_per_week` habits every day; this service hides the ones whose weekly target is met (#2).

**time-service:** call `/internal/streaks`, `/internal/challenges`, `/internal/checkins`, `/internal/missed-notes` (calendar `hasMissedNote`), `/internal/stats` with `X-Internal-Token`, and forward `X-User-Timezone` and `X-User-Week-Starts-On` (or `?timezone=`) (#4). Day milestones apply to streaks with `unit: "days"` only (#7).

## Key design decisions
- **Streaks are recomputed from `streaks_checkins`** on every read, never stored as a counter, so undo/backfill can't corrupt anything and a streak that dies at midnight needs no job.
- **Today is "open":** not yet done neither counts nor breaks.
- **Paused / not-due days are skipped.** `times_per_week` streak counts weeks (target reached mid-week counts at once).
- **Challenges are scored as progress**, not streaks. `result` is stored the first time an ended challenge is read (`streaks_challenge_results`), then never changes.
- **No foreign keys** to other services' tables; cleanup arrives through `DELETE /internal/habits/:habitId`.
- **Checklist asks habits-service for due habits** and returns `503 SERVICE_UNAVAILABLE` if it does not answer in time (`HABITS_TIMEOUT_MS`, default 2500 ms).

## PostgreSQL notes

Use `DATABASE_URL` for runtime and optionally `DATABASE_URL_DIRECT` for a separate migration connection. Use the TLS settings required by your database host. `/ready` checks database connectivity. DATE columns are parsed as plain strings in `db/pool.js`.

## Frontend notes (React)
Only call the gateway. Send `X-User-Timezone`. Never build "today" with `toISOString()`. Use the `streak`/`challengeProgress` returned by `POST`/`DELETE /api/checkins` to update the UI without refetching; make the checkbox optimistic and roll back on error. Refetch on window focus (a tab left open overnight has a stale "today"). After loading the checklist call `GET /api/missed-notes/pending`; show the form with options from `/reasons`; when "other" is picked require the text field; remember "not now" locally. Show `completedDays / dueDaysTotal` for challenges and `weekProgress` ("2 of 3 this week") for `times_per_week`. Show `unit` ("weeks") next to those streaks.

## IAM permissions (Floci / AWS)

Two least-privilege roles are created by `scripts/floci-init.sh` from the templates in `infra/iam/`:

- `streaks-service-role` (`service-policy.json`): read the internal token from SSM, read the database URL from Secrets Manager, write its own CloudWatch logs.
- `streaks-lambda-role` (`lambda-policy.json`): read the internal token from SSM, write daily reports to S3 under `stats/`, write its own CloudWatch logs.

kms:Decrypt only on the project key (habit-tracker secrets), not on every key in the account.

The templates contain placeholders (`__ACCOUNT_ID__`, `__REGION__`, `__BUCKET__`, `__KEY_ARN__`) that the script fills in. Running the script again also updates policies that already exist, and it fails if a rendered policy still contains `key/*` or an unreplaced placeholder.
