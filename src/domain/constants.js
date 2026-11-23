// Business constants in ONE place (contract 4.8 asks for a named constant for the pass mark).
const CHALLENGE_PASS_RATE = 0.8;      // contract 4.8: passed if completedDays / dueDaysTotal >= 0.8
const MAX_PAST_DAYS = 7;              // contract 5.3: check-ins / checklist: at most 7 days in the past
const MAX_RANGE_DAYS = 366;           // contract 5.3: GET /api/checkins from..to
const MISS_LOOKBACK_DAYS = 7;         // how far back "pending" misses are still offered

// The 5 predetermined reasons for the missed-day dropdown. Same {id, label} shape as GET /api/categories.
const MISS_REASONS = [
  { id: 'forgot', label: 'I forgot' },
  { id: 'too_busy', label: 'I was too busy' },
  { id: 'unwell', label: "I wasn't feeling well" },
  { id: 'low_motivation', label: "I wasn't motivated" },
  { id: 'other', label: 'Other' },       // last one: the user must type their own reason
];
const MISS_REASON_IDS = MISS_REASONS.map((r) => r.id);

module.exports = { CHALLENGE_PASS_RATE, MAX_PAST_DAYS, MAX_RANGE_DAYS, MISS_LOOKBACK_DAYS, MISS_REASONS, MISS_REASON_IDS };
