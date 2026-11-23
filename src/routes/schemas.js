const { z } = require('zod');
const { isValidDateStr } = require('../domain/dates');
const { MISS_REASON_IDS, MAX_RANGE_DAYS } = require('../domain/constants');

const uuid = z.string().uuid('Must be a UUID.');
const dateStr = z.string().refine(isValidDateStr, 'Must be a date in YYYY-MM-DD format.');
const paging = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

// from/to must come together, be ordered, and be at most 366 days apart (contract 5.3).
const rangeRule = (q, ctx) => {
  if (!!q.from !== !!q.to) ctx.addIssue({ code: 'custom', path: [q.from ? 'to' : 'from'], message: 'Send both "from" and "to", or neither.' });
  else if (q.from && q.to < q.from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be on or after "from".' });
  else if (q.from && Date.parse(q.to) - Date.parse(q.from) > MAX_RANGE_DAYS * 86_400_000)
    ctx.addIssue({ code: 'custom', path: ['to'], message: `At most ${MAX_RANGE_DAYS} days after "from".` });
};

const note = z.string().trim().min(1, 'Must be 1 to 500 characters.').max(500, 'Must be 1 to 500 characters.');

module.exports = {
  habitIdParam: z.object({ habitId: uuid }),
  idParam: z.object({ id: uuid }),
  userIdQuery: z.object({ userId: uuid }),                         // internal routes only

  checklistQuery: z.object({ date: dateStr.optional() }),
  createCheckinBody: z.object({ habitId: uuid, date: dateStr.optional() }).strict(),
  checkinListQuery: z.object({ habitId: uuid.optional(), from: dateStr.optional(), to: dateStr.optional(), ...paging }).superRefine(rangeRule),

  streaksQuery: z.object({ sort: z.enum(['-currentStreak', '-longestStreak']).default('-currentStreak') }),
  challengesQuery: z.object({ state: z.enum(['upcoming', 'active', 'ended']).optional() }),

  // Missed note. reasonCode is the proposed dropdown field; "other" must come with text.
  createNoteBody: z.object({
    habitId: uuid, date: dateStr,
    reasonCode: z.enum(MISS_REASON_IDS, { errorMap: () => ({ message: `Must be one of: ${MISS_REASON_IDS.join(', ')}.` }) }),
    note: note.nullish(),
  }).strict().superRefine((b, ctx) => {
    if (b.reasonCode === 'other' && !b.note)
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Required when the reason is "other".' });
  }),
  updateNoteBody: z.object({
    reasonCode: z.enum(MISS_REASON_IDS).optional(), note: note.nullable().optional(),
  }).strict().refine((b) => b.reasonCode !== undefined || b.note !== undefined, { message: 'Send at least one field.' }),
  noteListQuery: z.object({ habitId: uuid.optional(), from: dateStr.optional(), to: dateStr.optional(), ...paging }).superRefine(rangeRule),

  // /internal
  internalCheckinsQuery: z.object({ userId: uuid, from: dateStr, to: dateStr, timezone: z.string().max(64).optional() }),
  internalUserQuery: z.object({ userId: uuid, timezone: z.string().max(64).optional() }),
  jobQuery: z.object({ after: uuid.optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }),
  internalStatsQuery: z.object({ range: z.enum(['30d', '90d']).default('30d') }),
};
