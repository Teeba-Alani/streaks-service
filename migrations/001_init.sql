-- streaks-service owns ONLY these tables (contract section 2). Prefix: streaks_
-- habit_id / user_id are UUIDs that belong to OTHER services, so there are deliberately NO foreign keys:
-- "No service reads another service's tables". Cleanup on habit delete happens via
-- DELETE /internal/habits/:habitId (called by habits-service), not via ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS streaks_checkins (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  habit_id      UUID NOT NULL,
  user_id       UUID NOT NULL,
  checkin_date  DATE NOT NULL,                     -- the user's calendar day (their time zone)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT one_checkin_per_habit_day UNIQUE (habit_id, checkin_date)  -- => 409 ALREADY_CHECKED_IN
);
CREATE INDEX IF NOT EXISTS idx_checkins_user_date ON streaks_checkins (user_id, checkin_date);
CREATE INDEX IF NOT EXISTS idx_checkins_date ON streaks_checkins (checkin_date);   -- admin stats

CREATE TABLE IF NOT EXISTS streaks_missed_notes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  habit_id     UUID NOT NULL,
  user_id      UUID NOT NULL,
  missed_date  DATE NOT NULL,
  reason_code  TEXT NOT NULL,                      -- dropdown value, validated in app (src/domain/constants.js)
  note         TEXT,                               -- required when reason_code = 'other'
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT one_note_per_missed_day UNIQUE (habit_id, missed_date),  -- => 409 NOTE_EXISTS
  CONSTRAINT other_needs_note CHECK (reason_code <> 'other' OR length(btrim(coalesce(note, ''))) > 0)
);
CREATE INDEX IF NOT EXISTS idx_notes_user_date ON streaks_missed_notes (user_id, missed_date);

-- "result is set once" (contract 4.8) needs somewhere to live, and admin stats need passed/failed counts
-- across all users without asking habits-service for every user. NOT in the contract's table list yet
-- (see contract-issues.md #8).
CREATE TABLE IF NOT EXISTS streaks_challenge_results (
  habit_id         UUID PRIMARY KEY,
  user_id          UUID NOT NULL,
  result           TEXT NOT NULL CHECK (result IN ('passed', 'failed')),
  due_days_total   INTEGER NOT NULL,
  completed_days   INTEGER NOT NULL,
  deadline         DATE NOT NULL,
  finalized_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_results_deadline ON streaks_challenge_results (deadline);
