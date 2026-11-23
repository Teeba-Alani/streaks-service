# API contract v0.1: problems found while building streaks-service

Found while implementing and testing every streaks-service route against `api-contract.md`.
Each item says **where** (section), **what is wrong**, **why it matters**, and **the fix**.
Items 1 to 8 block a correct implementation. 9 to 13 are smaller.

Contract rule 9 ("Changes") says adding an optional field or endpoint is safe and anything breaking needs all three members' approval. Items marked **needs approval** are breaking.

---

## 1. Missed note has no reason dropdown, and no way to know when to show the form
**Where:** §4.9 Missed note, §5.3 `POST` / `PATCH /api/missed-notes`
**Problem:** The project requirement is a small form with a dropdown of 5 predefined reasons (last one "other", which makes the user type their own) plus free text. The contract only has `note` (1 to 500 chars, required). There is also no endpoint telling the frontend *which* broken streaks to ask about, or the dropdown options.
**Why it matters:** Without `reasonCode` the dropdown cannot be stored or validated. Without a "pending" endpoint the frontend would have to recompute streak breaks itself.
**Fix (implemented in the code):**
- Missed note gains `reasonCode`: `forgot | too_busy | unwell | low_motivation | other`.
- `note` becomes optional, but required when `reasonCode` is `other`. **Needs approval** (`reasonCode` is required on `POST`).
- New `GET /api/missed-notes/reasons` returns `{ data: [{ id, label }] }`, same shape as `/api/categories`.
- New `GET /api/missed-notes/pending` returns `{ data: [{ habitId, name, date, streakLost }] }`, the latest un-noted streak break of the last 7 days.

## 2. Circular dependency: habits-service is asked to filter by check-ins it does not own
**Where:** §5.2 Function 7 and §6 `GET /internal/habits/due`: "leaves out `times_per_week` habits whose weekly count is already reached"
**Problem:** Check-ins live in streaks-service (§2). habits-service cannot know a weekly count without reading them, which breaks "no service reads another service's tables" or forces a new habits→streaks call. §2.1 only lists habits→streaks for deletes, and streaks→habits already exists, so this would create a loop.
**Fix:** `due` returns every habit that is *eligible* that day (a `times_per_week` habit is always eligible). streaks-service, which owns check-ins, hides the ones whose weekly target is met (but still shows a habit already ticked that day so it can be undone). The public `GET /api/habits/due` should say the same.

## 3. The Habit object lacks what streak maths needs
**Where:** §4.3 Habit, §4.7 ("paused days neither add nor break the streak"), §5.2 pause and `PATCH`
**Problem:**
- A normal habit has no `startDate`, only `createdAt` (a UTC timestamp). A habit created at 23:30 UTC is "tomorrow" for a user in Cairo, and the user's time zone can change later.
- Only the *current* pause is exposed (`status`, `pausedUntil`), not *when it began*, so past paused days are unknown. After resuming, those days would count as missed and break the streak.
- Editing `schedule` (allowed by `PATCH`) silently rewrites history: yesterday may become "due" retroactively.

**Fix:** habits-service exposes, at least on the internal routes (§6):
- `startDate`: the user's local date at creation.
- `pausedPeriods: [{ "from": "2026-11-10", "to": "2026-11-12" }]` (`to` is `null` while paused).
- Either schedule history (`[{ effectiveFrom, schedule }]`) or "a schedule change applies from today only".

streaks-service already reads `startDate` and `pausedPeriods` when present. Without them it falls back to `createdAt` and "paused from today", which is wrong for past pauses. A single hook (`scheduleOn` in `habitModel.js`) is ready for schedule history.

## 4. Internal calls don't say how to pass the user's time zone
**Where:** §6 internal routes, §3.3
**Problem:** `GET /internal/streaks?userId=` and `/internal/challenges?userId=` depend on "today", which depends on the user's time zone. The contract only lists `userId` and an optional `X-User-Id`. The gateway headers (§3.3) are not said to be forwarded between services.
**Fix:** state that every service forwards `X-User-Timezone`, `X-Request-Id` and the week-start header (item 5) on internal calls (streaks-service also accepts `?timezone=`). Also pick one way to pass the user: the table uses `?userId=`, the text says `X-User-Id`. The code takes the query and rejects a header that disagrees.

## 5. `weekStartsOn` never reaches the services
**Where:** §4.1 (`settings.weekStartsOn`), §4.2 (`times_per_week`), §3.3 headers
**Problem:** "A week" is needed to count `times_per_week` and its streak. The setting lives in the gateway's `gw_users`, and no header carries it.
**Fix:** the gateway adds `X-User-Week-Starts-On: sunday|monday` (default `sunday`, per §4.1). streaks-service reads it.

## 6. `times_per_week` is undefined in several places
**Where:** §4.2, §4.7, §4.8, §5.3 (`NOT_MISSED`)
**Problem and rule used in the code (please confirm):**
- *First partial week:* a habit created on Saturday cannot do 3x that week. Rule: the week's target = `min(count, days the habit existed and was not paused that week)`.
- *Streak:* a week counts the moment its target is reached; a week still in progress neither counts nor breaks; a closed week below target breaks.
- *Challenge scoring (§4.8 speaks of "due days"):* a weekly challenge has no per-day due days. Rule: each week contributes `min(count, active days)` due days and `min(done, target)` completed days. A week in progress contributes only what is done.
- *Missed note on a weekly habit:* allowed on any unchecked day of a *closed* week that missed its target.
- `atRisk` (§4.7, "today is due and not done") means "target not reached yet and not done today", true on most days of a week.

## 7. Streak is in weeks for `times_per_week`, but milestones are in days
**Where:** §4.7 vs §4.10 (milestones at 7, 14, 21, 30, 50, 100 *days*)
**Problem:** a 21-week streak would earn the "21 days" milestone.
**Fix:** `Streak` gets `unit: "days" | "weeks"` (added, optional). time-service applies the day milestones only to `unit: "days"`, or the team defines week milestones.

## 8. Where challenge results and platform stats are stored is not defined
**Where:** §2 table list, §4.8 ("`result` is set once"), §5.4 `GET /api/admin/analytics`, §6 `GET /internal/stats`
**Problems:**
- "Set once" needs storage, but the tables listed (`streaks_checkins`, `streaks_streaks`, `streaks_missed_notes`) have none.
- `streaks_streaks` cannot be right: a stored streak goes stale at midnight with no job to update it. The code recomputes from check-ins and does not use it.
- Admin analytics needs `challenges: { active, passed, failed }`. `passed/failed` need all users' ended challenges, but habits-service only offers per-user reads, and nothing says who supplies `active`. It also needs `activeUsers` (distinct users with at least one check-in in the selected range).
- Results are only stored the first time an ended challenge is read, so platform totals undercount challenges nobody has opened.

**Fix:** add `streaks_challenge_results` to §2 (done in migration `001`), drop `streaks_streaks`, and either add a habits-service bulk route (e.g. `GET /internal/challenges/ended?since=`) plus a daily job that finalizes results, or accept the undercount. Say that habits-service supplies `challenges.active`. streaks-service now supplies `activeUsers` as a distinct-user count from check-ins in the selected date range; this aggregate contains no user identifiers.

## 9. Wrong or conflicting error rules on check-ins
**Where:** §5.3 `POST /api/checkins`, §4.8, §8 step 7
- `409 CHALLENGE_ENDED (date ... before the start)`: a check-in *before the start* is not an "ended" challenge. It should be `409 NOT_DUE`. (The code does this.)
- §5.3 says `CHALLENGE_ENDED` when the *date* is after the deadline. §4.8 and §8 say *any* check-in after the deadline is locked. These differ when today is past the deadline but the date is inside it (allowed by the 7-day window). The code follows §4.8: once ended, every date is rejected. Please state it.
- A challenge with no due day inside its window (for example a 1-day challenge on a weekday it is not scheduled for) has nothing to pass or fail. habits-service should reject it with `400`.

## 10. Undo has no time limit, so history can be rewritten
**Where:** §5.3 `DELETE /api/checkins/:id`
**Problem:** `POST` is limited to the last 7 days, but `DELETE` has no limit. A user can remove a check-in from a year ago and silently change the streak, longest streak, and challenge pass/fail of anything not yet ended.
**Fix:** apply the same 7-day window to `DELETE` (`400`). The code follows the contract as written (no limit) until you decide.

## 11. Gateway: logout and "account disabled" cannot work with local token checking
**Where:** §3.3, §5.1 `POST /api/auth/logout`, `PATCH /api/admin/users/:id/status`
**Problem:** the gateway verifies the JWT locally (signature, expiry, issuer, audience). A signed access token stays valid for its full hour after Cognito sign-out or after the user is disabled, and Cognito never returns your `403 ACCOUNT_DISABLED` for a valid token.
**Fix:** on each request the gateway also checks `gw_users.isActive` (a short cache of 30 to 60 s is fine) and keeps a revoked-token list or checks the `jti`/session on logout.
Also: §3.3 says the gateway removes `X-User-*` headers. It should also overwrite `X-Internal-Token` and `X-Request-Id`. And a single shared `X-Internal-Token` for every service means one leaked service can impersonate all; prefer one token per caller.

## 12. Timeout budget across a chain of calls
**Where:** §6 "Timeouts: 3 seconds"
**Problem:** time-service → streaks-service → habits-service. If each hop waits 3 s, time-service gives up at 3 s while streaks-service is still waiting, so users see 503 even when the work could finish.
**Fix:** inner calls get a shorter budget. streaks-service uses 2.5 s (`HABITS_TIMEOUT_MS`).

## 13. Smaller points
- **§3.6 vs §5.3:** `GET /api/streaks` and `/api/challenges` return `{ data }` without `page/limit/total`. Fine, but say lists that are not paged are exempt. `GET /internal/habits` says only "List of Habit": pick `{ data: [...] }`.
- **§5.3 `GET /api/checkins` and `/api/missed-notes`:** `from`/`to` behaviour when only one is sent is undefined. The code requires both or neither.
- **`/health`:** every route must carry `X-Internal-Token` (§3.3), but a load balancer cannot send it. Allow `/health` without the token.
- **§5.2 route order:** `GET /api/habits/due` and `/api/habits/tags` must be declared before `GET /api/habits/:id`, otherwise they hit "id is not a UUID" (`400`).
- **User story 13 vs §5.4 calendar:** the story promises "completed, **partial** and missed" days but the calendar `status` examples have only `done | missed | today | future`. Add `partial`.
- **§3.4 vs §3.6:** "unknown fields are rejected" is written for bodies. Say whether unknown query parameters are rejected too (the code ignores them but validates `sort`).

## Additive time-service calendar support (contract-compatible)

- `GET /internal/missed-notes?userId=&from=&to=` is implemented for time-service's calendar `hasMissedNote` flag. It requires `X-Internal-Token`, uses the same date and maximum-range validation as `/internal/checkins`, and returns `{ data: [MissedNote, ...] }` for only the requested user.
- `GET /internal/stats` now includes `activeUsers`, the number of distinct users with at least one check-in in the requested range; no user IDs are returned.
- habits-service is adding `startDate` and `pausedPeriods: [{ from, to }]` to its internal Habit representation; `to` is inclusive. streaks-service already consumes these optional fields.
