import { studentDays } from '../../functions/reporting/model.js';

const DAY = 24 * 60 * 60 * 1000;
export const WEEK = 7 * DAY;
const snapshots = new Set(['offering-ytd', 'budget-ytd', 'baptisms']);
const rosterMetrics = new Set(['group-new-members', 'group-members', 'group-memberships', 'groups-active', 'groups-worship-ratio']);

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const currencyFormat = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
});

export function formatValue(value, unit) {
  if (unit === 'currency') return currencyFormat.format(value);
  if (unit === 'percent') return `${numberFormat.format(value)}%`;
  return numberFormat.format(value);
}

export function isSnapshotMetric(metric) {
  return snapshots.has(metric.id);
}

export function comparableRosterPoints(metric, points, reading) {
  if (!rosterMetrics.has(metric.id)) return points;
  return points.filter(({ scopeKey }) => (scopeKey || null) === (reading?.scopeKey || null));
}

export function timestamp(date) {
  return Date.parse(`${date}T00:00:00Z`);
}

function dateString(time) {
  return new Date(time).toISOString().slice(0, 10);
}

function shiftDays(date, days) {
  return dateString(timestamp(date) + days * DAY);
}

export function reportingSunday(date) {
  return shiftDays(date, -new Date(timestamp(date)).getUTCDay());
}

export function reportingPeriodKey(metric, date) {
  if (isSnapshotMetric(metric)) return date.slice(0, 4);
  if (metric.cadence === 'weekly') return reportingSunday(date);
  return date.slice(0, metric.cadence === 'monthly' ? 7 : 4);
}

function firstSunday(date) {
  const sunday = reportingSunday(date);
  return sunday === date ? date : shiftDays(sunday, 7);
}

function firstWeekday(date, weekday) {
  const day = new Date(timestamp(date)).getUTCDay();
  return shiftDays(date, (weekday - day + 7) % 7);
}

function yearStart(date) {
  return `${date.slice(0, 4)}-01-01`;
}

function lastOfMonth(date) {
  const end = new Date(timestamp(date));
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return dateString(end);
}

function lastOfYear(date) {
  return `${date.slice(0, 4)}-12-31`;
}

function sameDateLastYear(date) {
  const year = String(Number(date.slice(0, 4)) - 1).padStart(4, '0');
  const monthStart = year + date.slice(4, 7) + '-01';
  const target = year + date.slice(4);
  const monthEnd = lastOfMonth(monthStart);
  return target < monthEnd ? target : monthEnd;
}

export function periodEnd(date, period) {
  return period === 'year' ? lastOfYear(date) : lastOfMonth(date);
}

export function previousMonthEnd(date) {
  return shiftDays(`${date.slice(0, 7)}-01`, -1);
}

export function lastClosedMonthEnd(asOf, today) {
  // A historical month-end can include that whole day. Today's reporting day is still in progress.
  if (today && asOf >= today) return previousMonthEnd(today);
  return asOf === lastOfMonth(asOf) ? asOf : previousMonthEnd(asOf);
}

const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export function monthLabel(date) {
  return monthFormat.format(timestamp(date));
}

function rangeFor(date, period, full) {
  if (period === 'week') return { start: reportingSunday(date), end: date };
  const end = full ? periodEnd(date, period) : date;
  const start = period === 'year' ? yearStart(date) : `${date.slice(0, 7)}-01`;
  return { start, end };
}

function sundayCount({ start, end, noReportingWeeks }) {
  if (noReportingWeeks) return 0;
  const elapsed = timestamp(end) - timestamp(firstSunday(start));
  return Math.max(0, 1 + Math.floor(elapsed / WEEK));
}

function sundayLastYear(sunday) {
  const first = firstSunday(yearStart(sunday));
  const priorYearStart = sameDateLastYear(yearStart(sunday));
  const match = dateString(timestamp(firstSunday(priorYearStart)) + timestamp(sunday) - timestamp(first));
  return match <= lastOfYear(priorYearStart) ? match : null;
}

export function fourSundayComparison(points, cutoff) {
  const end = reportingSunday(cutoff);
  const dates = [3, 2, 1, 0].map((weeks) => shiftDays(end, -7 * weeks));
  const values = new Map(points.map(({ date, value }) => [date, value]));
  function average(dates) {
    const reported = dates.filter((date) => date && values.has(date));
    return { reported: reported.length, value: reported.length === 4
      ? reported.reduce((sum, date) => sum + values.get(date), 0) / 4 : null };
  }
  return { current: average(dates), prior: average(dates.map(sundayLastYear)) };
}

function lastYearRange(range, period, weekly, firstReportDate = firstSunday) {
  if (period === 'week') {
    const start = sundayLastYear(range.start);
    return start && { start, end: dateString(timestamp(start) + timestamp(range.end) - timestamp(range.start)) };
  }
  const start = sameDateLastYear(range.start);
  const priorEnd = periodEnd(start, period);
  if (range.end === periodEnd(range.start, period)) return { start, end: priorEnd };
  if (!weekly) return { start, end: sameDateLastYear(range.end) };

  // Align elapsed report weeks and the weekday of each cutoff.
  const elapsed = timestamp(range.end) - timestamp(firstReportDate(range.start));
  const match = dateString(timestamp(firstReportDate(start)) + elapsed);
  return { start, end: [start, match, priorEnd].sort()[1], noReportingWeeks: elapsed < 0 };
}

function monthIndex(date) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
}

function reportKey(cadence, date) {
  if (cadence === 'weekly') return reportingSunday(date);
  return date.slice(0, cadence === 'monthly' ? 7 : 4);
}

function reportedPeriods(points, cadence, range) {
  if (range.noReportingWeeks) return [];
  const latest = new Map();
  const first = reportKey(cadence, range.start);
  const last = reportKey(cadence, range.end);
  for (const point of points) {
    if (point.date > range.end) continue;
    // Weekly groups belong to the month or year containing their reporting Sunday.
    const key = reportKey(cadence, point.date);
    if (key < first || key > last || (cadence === 'weekly' && key < range.start)) continue;
    if (!latest.has(key) || latest.get(key).date < point.date) latest.set(key, point);
  }
  return [...latest.values()];
}

function periodReading(points, cadence, range) {
  if (!range) return null;
  const readings = reportedPeriods(points, cadence, range);
  const expected = cadence === 'weekly' ? sundayCount(range)
    : cadence === 'monthly' ? monthIndex(range.end) - monthIndex(range.start) + 1
      : 1;
  return {
    ...range,
    value: readings.length ? readings.reduce((sum, { value }) => sum + value, 0) / readings.length : null,
    reported: readings.length,
    expected,
    date: readings.length === 1 ? readings[0].date : null,
  };
}

function weekdayReading(points, range, weekday) {
  const first = firstWeekday(range.start, weekday);
  const expected = range.noReportingWeeks ? 0 : Math.max(0, 1 + Math.floor((timestamp(range.end) - timestamp(first)) / WEEK));
  const visits = expected ? points.filter(({ date }) => date >= first && date <= range.end
    && new Date(timestamp(date)).getUTCDay() === weekday) : [];
  return {
    ...range,
    value: visits.length ? visits.reduce((sum, { value }) => sum + value, 0) / visits.length : null,
    date: visits.length === 1 ? visits[0].date : null,
    expected,
    reported: visits.length,
    reportDates: visits.map(({ date }) => date),
  };
}

export function weekdayAverage(points, date, period, weekday) {
  return weekdayReading(points, rangeFor(date, period, false), weekday);
}

export function groupAttendanceCoverage(series, date) {
  const onDate = (id) => series.get(id)?.find((row) => row.date === date);
  const reported = onDate('groups-meetings-reported');
  const eligible = onDate('groups-meetings-eligible');
  return reported && eligible ? { reported: reported.value, eligible: eligible.value } : null;
}

export function hasCompleteGroupCoverage(series, dates) {
  return dates.length > 0 && dates.every((date) => {
    const coverage = date && groupAttendanceCoverage(series, date);
    return coverage && coverage.eligible > 0 && coverage.reported === coverage.eligible;
  });
}

export function weeklyAverage(points, cutoff, period, today = cutoff) {
  // A report dated just after a month or year ends may still belong to its final Sunday.
  const { start } = rangeFor(reportingSunday(cutoff), period, false);
  const end = cutoff < today ? cutoff : today;
  return periodReading(points, 'weekly', { start, end });
}

function latestSnapshot(points, range) {
  if (range.noReportingWeeks) return null;
  return points.reduce((latest, point) => point.date >= range.start && point.date <= range.end
    && (!latest || point.date > latest.date) ? point : latest, null);
}

function snapshotChange(points, range, includeYearEnd) {
  if (!range) return null;
  const weeks = sundayCount(range);
  const first = firstSunday(range.start);
  const openingDate = shiftDays(first, -7);
  const closesOn = weeks > 0 ? reportingSunday(range.end) : null;
  const yearEnd = includeYearEnd ? points.find(({ date }) => date === range.end) : null;
  const closing = yearEnd ?? points.find(({ date }) => date === closesOn);
  const startsYear = openingDate < yearStart(range.start);
  const opening = startsYear ? { date: null, value: 0 } : points.find(({ date }) => date === openingDate);
  return {
    ...range,
    value: opening && closing ? closing.value - opening.value : null,
    firstSnapshot: opening?.date,
    date: closing?.date,
    startsYear,
    expected: weeks === 0 ? 0 : startsYear ? 1 : 2,
    reported: weeks === 0 ? 0 : Number(!!closing) + Number(!startsYear && !!opening),
  };
}

function snapshotReading(range, snapshot) {
  if (!range) return null;
  return {
    ...range,
    value: snapshot?.value ?? null,
    date: snapshot?.date,
    expected: range.noReportingWeeks ? 0 : 1,
    reported: Number(!!snapshot),
  };
}

function yearSnapshots(metric, points, current, priorYear) {
  if (metric.cadence === 'weekly' && sundayCount(current) === 0) {
    current = { ...current, noReportingWeeks: true };
  }
  const selected = latestSnapshot(points, current);
  if (selected && current.end < lastOfYear(current.start)) {
    if (metric.cadence === 'weekly') {
      // Compare the same elapsed reporting Sunday when the latest report precedes the cutoff.
      const match = sundayLastYear(selected.date);
      const previous = points.find(({ date }) => date === match);
      return {
        current: snapshotReading(current, selected),
        priorYear: match ? snapshotReading({ ...priorYear, end: match }, previous) : null,
      };
    }
    priorYear = { ...priorYear, end: sameDateLastYear(selected.date) };
  }
  return {
    current: snapshotReading(current, selected),
    priorYear: snapshotReading(priorYear, latestSnapshot(points, priorYear)),
  };
}

export function supportsComparison(metric, period) {
  if (period === 'year') return ['weekly', 'monthly', 'annual'].includes(metric.cadence);
  if (period === 'month') return metric.cadence === 'weekly' || metric.cadence === 'monthly';
  return metric.cadence === 'weekly';
}

export function comparePeriods(metric, points, cutoff, period, full = false) {
  const current = rangeFor(cutoff, period, full);
  // Closed Group weeks belong to Saturday. Student sessions belong to
  // their actual calendar day, including Wednesdays before the first Sunday.
  const closingDay = metric.id === 'group-attendance' ? 6 : studentDays.get(metric.id);
  if (closingDay !== undefined && period !== 'week') {
    const priorYear = lastYearRange(current, period, true, (date) => firstWeekday(date, closingDay));
    return {
      kind: 'average',
      current: weekdayReading(points, current, closingDay),
      priorYear: weekdayReading(points, priorYear, closingDay),
      priorWeek: null,
    };
  }
  if (rosterMetrics.has(metric.id)) {
    points = comparableRosterPoints(metric, points, latestSnapshot(points, current));
  }
  const priorYear = lastYearRange(current, period, metric.cadence === 'weekly');
  const priorWeek = period === 'week' ? { start: shiftDays(current.start, -7), end: shiftDays(current.end, -7) } : null;

  if (isSnapshotMetric(metric)) {
    const includeYearEnd = period === 'month' && current.end === lastOfYear(current.start);
    return period === 'year'
      ? { kind: 'snapshot', ...yearSnapshots(metric, points, current, priorYear) }
      : {
        kind: 'snapshot-change',
        current: snapshotChange(points, current, includeYearEnd),
        priorYear: snapshotChange(points, priorYear, includeYearEnd),
        priorWeek: snapshotChange(points, priorWeek),
      };
  }

  const kind = metric.cadence === 'annual' || period === 'week'
    || (metric.cadence === 'monthly' && period === 'month') ? 'reading' : 'average';
  return {
    kind,
    current: periodReading(points, metric.cadence, current),
    priorYear: periodReading(points, metric.cadence, priorYear),
    priorWeek: periodReading(points, metric.cadence, priorWeek),
  };
}
