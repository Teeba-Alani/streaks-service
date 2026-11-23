/**
 * Calendar-day helpers.
 *
 * A "day" is a plain 'YYYY-MM-DD' string in the USER's time zone (contract 3.5). All maths is done on
 * UTC-midnight dates, which are always exactly 24h apart, so daylight-saving can never shift a day.
 * ISO date strings also compare correctly with < and >, which the engines rely on.
 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toUtc = (s) => new Date(`${s}T00:00:00Z`);

function isValidDateStr(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = toUtc(s);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; // rejects 2026-02-31
}

function addDays(s, n) {
  const d = toUtc(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday */
const weekday = (s) => toUtc(s).getUTCDay();

const diffDays = (from, to) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);

/** First day of the week containing `date`. weekStartsOn: 'sunday' | 'monday' (contract 4.1 settings). */
function weekStart(date, weekStartsOn = 'sunday') {
  const startDow = weekStartsOn === 'monday' ? 1 : 0;
  return addDays(date, -((weekday(date) - startDow + 7) % 7));
}

function isValidTimezone(tz) {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch { return false; }
}

/** The calendar date, in the given IANA time zone, of an instant (Date or ISO string). */
function dateInTimezone(instant, timeZone = 'UTC') {
  const tz = isValidTimezone(timeZone) ? timeZone : 'UTC';
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(instant)); // en-CA prints YYYY-MM-DD
}

const todayInTimezone = (tz) => dateInTimezone(new Date(), tz);

/** Contract 3.5: timestamps look like 2026-11-21T18:30:00Z (no milliseconds). */
const isoSeconds = (d) => (d ? new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z') : null);

module.exports = {
  isValidDateStr, addDays, weekday, diffDays, weekStart,
  isValidTimezone, dateInTimezone, todayInTimezone, isoSeconds,
};
