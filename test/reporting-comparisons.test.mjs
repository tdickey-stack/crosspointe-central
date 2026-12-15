import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILTIN_METRICS } from '../functions/reporting/model.js';
import { comparePeriods, weekdayAverage, periodEnd, previousMonthEnd, supportsComparison, weeklyAverage } from '../src/reporting/comparisons.mjs';

const metric = (id) => BUILTIN_METRICS.find((item) => item.id === id);
const points = (...pairs) => pairs.map(([date, value]) => ({ date, value }));

test('weekly comparison includes the preceding Sunday and the same numbered Sunday last year', () => {
  const comparison = comparePeriods(metric('total-sunday'), points(
    ['2026-11-29', 504], ['2026-11-22', 501], ['2025-11-23', 400], ['2025-11-30', 450],
  ), '2026-12-04', 'week');

  assert.equal(comparison.current.value, 504);
  assert.equal(comparison.priorWeek.value, 501);
  assert.equal(comparison.priorYear.value, 450);
  assert.equal(comparison.current.start, '2026-11-29');
  assert.equal(comparison.priorYear.start, '2025-11-30');
  assert.equal(comparison.priorYear.end, '2025-12-05');
});

test('weekly comparison treats the week straddling January as a December reporting week', () => {
  const comparison = comparePeriods(metric('total-sunday'), points(
    ['2020-12-27', 350], ['2020-12-20', 347], ['2019-12-29', 500],
  ), '2021-01-02', 'week');

  assert.equal(comparison.current.date, '2020-12-27');
  assert.equal(comparison.priorYear.date, '2019-12-29');
  assert.equal(comparison.priorYear.value, 500);
});

test('a 53rd Sunday has no prior-year match if last year had 52 Sundays', () => {
  const comparison = comparePeriods(metric('total-sunday'), points(
    ['2023-12-31', 350], ['2022-12-25', 500],
  ), '2023-12-31', 'week');
  assert.equal(comparison.current.value, 350);
  assert.equal(comparison.priorYear, null);
});

test('partial month averages use elapsed Sundays and retain recorded zeros without filling gaps', () => {
  const comparison = comparePeriods(metric('first-service'), points(
    ['2026-11-01', 0], ['2026-11-15', 202], ['2026-11-22', 800],
    ['2025-11-02', 195], ['2025-11-09', 200], ['2025-11-16', 190], ['2025-11-23', 900],
  ), '2026-11-19', 'month');

  assert.equal(comparison.kind, 'average');
  assert.equal(comparison.current.value, 101);
  assert.equal(comparison.current.reported, 2);
  assert.equal(comparison.current.expected, 3);
  assert.equal(comparison.priorYear.value, 195);
  assert.equal(comparison.priorYear.reported, 3);
  assert.equal(comparison.priorYear.expected, 3);
  assert.equal(comparison.priorYear.end, '2025-11-20');
});

test('the monthly weekly baseline uses the selected Sunday’s month and includes a recorded zero', () => {
  const data = points(
    ['2026-10-25', 900], ['2026-11-01', 0], ['2026-11-22', 18], ['2026-11-29', 20],
    ['2026-12-03', 24], ['2026-12-05', 400], ['2026-12-06', 800],
  );
  const average = weeklyAverage(data, '2026-12-04', 'month');
  assert.equal(average.start, '2026-11-01');
  assert.equal(average.reported, 3);
  assert.equal(average.expected, 5);
  assert.equal(average.value, 14);
});

test('the yearly weekly baseline uses the Sunday’s year and excludes reports after today', () => {
  const data = points(
    ['2025-12-28', 900], ['2026-01-04', 100], ['2026-12-27', 200],
    ['2027-01-02', 500], ['2027-01-03', 800],
  );
  const average = weeklyAverage(data, '2027-01-02', 'year', '2027-01-01');
  assert.equal(average.start, '2026-01-01');
  assert.equal(average.reported, 2);
  assert.equal(average.value, 150);
  assert.equal(weeklyAverage([], '2027-01-02', 'year').value, null);
});

test('a month before its first Sunday compares no weekly readings on either side', () => {
  const comparison = comparePeriods(metric('first-service'), points(
    ['2025-12-07', 200], ['2024-12-01', 195],
  ), '2025-12-01', 'month');

  assert.equal(comparison.current.expected, 0);
  assert.equal(comparison.priorYear.expected, 0);
  assert.equal(comparison.priorYear.value, null);
});

test('weekly YTD snapshots align before the first Sunday when last year began on a Sunday', () => {
  const comparison = comparePeriods(metric('offering-ytd'), points(
    ['2023-01-01', 100],
  ), '2024-01-01', 'year');

  assert.equal(comparison.current.expected, 0);
  assert.equal(comparison.priorYear.expected, 0);
  assert.equal(comparison.priorYear.value, null);
});

test('completed month comparisons cover every Sunday in each year', () => {
  const comparison = comparePeriods(metric('first-service'), points(
    ['2026-05-03', 200], ['2026-05-31', 300], ['2025-05-04', 240], ['2025-05-25', 180],
  ), '2026-05-04', 'month', true);

  assert.equal(comparison.current.value, 250);
  assert.equal(comparison.current.expected, 5);
  assert.equal(comparison.current.end, '2026-05-31');
  assert.equal(comparison.priorYear.value, 210);
  assert.equal(comparison.priorYear.expected, 4);
});

test('completed visit reports belong to their Saturday month even when the week started in the previous month', () => {
  const data = points(
    ['2026-06-27', 95], ['2026-07-03', 97], ['2026-07-04', 120], ['2026-07-11', 140],
    ['2025-07-05', 100], ['2025-07-12', 110],
  );
  const june = comparePeriods(metric('group-attendance'), data, '2026-06-30', 'month');
  assert.equal(june.current.value, 95);
  assert.equal(june.current.expected, 4);
  const july = comparePeriods(metric('group-attendance'), data, '2026-07-04', 'month');
  assert.equal(july.current.value, 120);
  assert.equal(july.current.expected, 1);
  assert.deepEqual(july.current.reportDates, ['2026-07-04']);
  assert.equal(july.priorYear.end, '2025-07-05');
  assert.equal(july.priorYear.expected, 1);
  assert.equal(july.priorYear.value, 100);
  const fullJuly = comparePeriods(metric('group-attendance'), data, '2026-07-04', 'month', true);
  assert.equal(fullJuly.current.expected, 4);
  assert.equal(fullJuly.priorYear.expected, 4);
  assert.equal(fullJuly.current.value, 130);
});

test('completed visit reports belong to their Saturday year across New Year’s Day', () => {
  const data = points(
    ['2026-01-03', 80], ['2026-12-26', 90], ['2027-01-01', 70], ['2027-01-02', 120],
    ['2027-01-09', 130],
  );
  const previous = comparePeriods(metric('group-attendance'), data, '2026-12-31', 'year');
  assert.deepEqual(previous.current.reportDates, ['2026-01-03', '2026-12-26']);
  const through = comparePeriods(metric('group-attendance'), data, '2027-01-02', 'year');
  assert.equal(through.current.value, 120);
  assert.equal(through.current.expected, 1);
  assert.equal(through.priorYear.end, '2026-01-03');
  assert.equal(through.priorYear.value, 80);
  const average = weekdayAverage(data, '2027-01-02', 'year', 6);
  assert.deepEqual(average.reportDates, ['2027-01-02']);
});

test('roster comparisons and yearly averages use the selected population scope', () => {
  const reports = [
    {date: '2026-01-01', value: 300, scopeKey: 'known'},
    {date: '2026-08-01', value: 800, scopeKey: 'different'},
    {date: '2026-11-01', value: 375},
    {date: '2026-12-01', value: 400, scopeKey: 'known'},
    {date: '2025-11-01', value: 250, scopeKey: 'known'},
    {date: '2025-12-01', value: 900, scopeKey: 'different'},
  ];
  const year = comparePeriods(metric('group-members'), reports, '2026-12-04', 'year');
  assert.equal(year.current.value, 350);
  assert.equal(year.current.reported, 2);
  assert.equal(year.priorYear.value, 250);
  const month = comparePeriods(metric('group-members'), reports, '2026-12-04', 'month');
  assert.equal(month.current.value, 400);
  assert.equal(month.priorYear.value, null);
});

test('previous month from a date before the first Sunday opens the last complete calendar month', () => {
  const date = '2026-12-04';
  const data = points(['2026-11-29', 504], ['2025-11-30', 450]);
  const empty = comparePeriods(metric('total-sunday'), data, date, 'month');
  const november = comparePeriods(metric('total-sunday'), data, previousMonthEnd(date), 'month');
  assert.equal(empty.current.expected, 0);
  assert.equal(november.current.start, '2026-11-01');
  assert.equal(november.current.end, '2026-11-30');
  assert.equal(november.current.value, 504);
  assert.equal(november.priorYear.value, 450);
  assert.equal(previousMonthEnd('2027-01-01'), '2026-12-31');
});

test('partial year averages use the same ordinal Sunday and full years use December 31', () => {
  const data = points(
    ['2026-01-04', 100], ['2026-01-11', 200], ['2026-01-18', 420],
    ['2025-01-05', 110], ['2025-01-12', 180], ['2025-01-19', 430],
  );
  const through = comparePeriods(metric('children'), data, '2026-01-16', 'year');
  const full = comparePeriods(metric('children'), data, '2026-01-16', 'year', true);
  assert.equal(through.current.value, 150);
  assert.equal(through.priorYear.value, 145);
  assert.equal(through.priorYear.end, '2025-01-17');
  assert.equal(full.current.value, 240);
  assert.equal(full.priorYear.value, 240);
  assert.equal(full.current.end, '2026-12-31');
  assert.equal(full.current.expected, 52);
  assert.equal(full.priorYear.expected, 52);
});

test('custom weekly reports use the latest entry in a Sunday-based week through the selected weekday', () => {
  const weekly = { id: 'custom-volunteers', cadence: 'weekly' };
  const comparison = comparePeriods(weekly, points(
    ['2026-01-02', 50], ['2026-01-05', 60], ['2026-01-06', 70], ['2026-01-08', 90],
    ['2025-01-06', 55], ['2025-01-08', 95],
  ), '2026-01-06', 'month');

  assert.equal(comparison.current.value, 70);
  assert.equal(comparison.priorYear.value, 55);
  assert.equal(comparison.current.reported, 1);
});

test('custom monthly and annual values use the latest reading in the matching calendar period', () => {
  const monthly = { id: 'custom-volunteers', cadence: 'monthly' };
  const annual = { id: 'custom-volunteers', cadence: 'annual' };
  const data = points(
    ['2024-01-04', 50], ['2024-02-28', 60], ['2024-02-29', 70],
    ['2023-01-05', 55], ['2023-02-28', 65], ['2023-03-01', 95],
  );

  assert.equal(periodEnd('2024-02-28', 'month'), '2024-02-29');
  const month = comparePeriods(monthly, data, '2024-02-29', 'month');
  assert.equal(month.current.value, 70);
  assert.equal(month.priorYear.value, 65);
  const year = comparePeriods(monthly, data, '2024-02-29', 'year');
  assert.equal(year.kind, 'average');
  assert.equal(year.current.value, 60);
  assert.equal(year.priorYear.value, 60);
  assert.equal(year.current.reported, 2);
  assert.equal(year.current.expected, 2);
  const annualYear = comparePeriods(annual, data, '2024-02-29', 'year');
  assert.equal(annualYear.current.value, 70);
  assert.equal(annualYear.priorYear.value, 65);
  assert.equal(supportsComparison(annual, 'month'), false);
});

test('YTD offering and budget compare differences for shorter periods and snapshots for the year', () => {
  const data = points(
    ['2026-10-25', 8_000], ['2026-11-01', 8_200], ['2026-11-08', 8_500], ['2026-11-29', 9_500],
    ['2025-10-26', 7_000], ['2025-11-02', 7_150], ['2025-11-09', 7_330], ['2025-11-29', 7_990],
  );
  for (const id of ['offering-ytd', 'budget-ytd']) {
    const month = comparePeriods(metric(id), data, '2026-11-12', 'month');
    assert.equal(month.kind, 'snapshot-change');
    assert.equal(month.current.value, 500);
    assert.equal(month.current.firstSnapshot, '2026-10-25');
    assert.equal(month.priorYear.value, 330);
    const week = comparePeriods(metric(id), data, '2026-11-12', 'week');
    assert.equal(week.current.value, 300);
    assert.equal(week.priorWeek.value, 200);
    assert.equal(week.priorYear.value, 180);
    const year = comparePeriods(metric(id), data, '2026-11-25', 'year');
    assert.equal(year.kind, 'snapshot');
    assert.equal(year.current.value, 8_500);
    assert.equal(year.priorYear.value, 7_330);
    assert.equal(year.priorYear.end, '2025-11-09');
  }
});

test('YTD offering change requires both relevant snapshots except at the calendar reset', () => {
  const data = points(['2025-12-28', 8_000], ['2026-01-04', 100], ['2026-01-18', 500]);
  const firstWeek = comparePeriods(metric('offering-ytd'), data, '2026-01-09', 'week');
  assert.equal(firstWeek.current.value, 100);
  assert.equal(firstWeek.current.expected, 1);
  const missingWeek = comparePeriods(metric('offering-ytd'), data, '2026-01-18', 'week');
  assert.equal(missingWeek.current.value, null);
  assert.equal(missingWeek.current.reported, 1);
  assert.equal(missingWeek.current.expected, 2);
});

test('full-year YTD totals use the final calendar-date adjustment when it follows the last Sunday', () => {
  const data = points(['2025-12-28', 8_000], ['2025-12-31', 8_160], ['2024-12-29', 7_000]);
  const full = comparePeriods(metric('offering-ytd'), data, '2025-12-31', 'year');
  assert.equal(full.current.date, '2025-12-31');
  assert.equal(full.current.value, 8_160);
  assert.equal(full.priorYear.value, 7_000);
});

test('a completed December uses year-end adjustments for the monthly giving change', () => {
  const data = points(
    ['2025-11-30', 7_500], ['2025-12-28', 8_000], ['2025-12-31', 8_160],
    ['2024-11-24', 6_600], ['2024-12-29', 7_000], ['2024-12-31', 7_030],
  );
  const month = comparePeriods(metric('offering-ytd'), data, '2025-12-28', 'month', true);
  assert.equal(month.current.date, '2025-12-31');
  assert.equal(month.current.value, 660);
  assert.equal(month.priorYear.date, '2024-12-31');
  assert.equal(month.priorYear.value, 430);
  const week = comparePeriods(metric('offering-ytd'), data, '2025-12-31', 'week');
  assert.equal(week.current.date, '2025-12-28');
});

test('baptisms uses in-year snapshot dates and leaves year-end-only prior data outside a partial comparison', () => {
  const data = points(['2026-12-04', 53], ['2025-12-31', 60]);
  const through = comparePeriods(metric('baptisms'), data, '2026-12-05', 'year');
  assert.equal(through.current.value, 53);
  assert.equal(through.priorYear.value, null);
  assert.equal(through.priorYear.end, '2025-12-04');
  const full = comparePeriods(metric('baptisms'), data, '2026-12-05', 'year', true);
  assert.equal(full.priorYear.value, 60);
});

test('four-Sunday windows require four exact matches in each year, including zero, across January', async () => {
  const {fourSundayComparison} = await import('../src/reporting/comparisons.mjs');
  const rows = ['2025-12-21', '2025-12-28', '2026-01-04', '2026-01-11',
    '2024-12-22', '2024-12-29', '2025-01-05', '2025-01-12']
    .map((date, i) => ({date, value: i * 2}));
  const future = {date: '2026-01-18', value: 999};
  assert.deepEqual(fourSundayComparison([...rows, future], '2026-01-14'), {
    current: {reported: 4, value: 3}, prior: {reported: 4, value: 11},
  });
  assert.deepEqual(fourSundayComparison(rows.slice(0, 7), '2026-01-14').prior, {reported: 3, value: null});
});

test('Wednesday check-ins use actual session dates across month and year boundaries', () => {
  const wednesday = metric('students-wednesday');
  const data = points(['2025-12-03', 18], ['2025-12-10', 22], ['2026-11-25', 8],
    ['2026-12-02', 30], ['2026-12-09', 40], ['2026-12-16', 0]);
  const first = comparePeriods(wednesday, data, '2026-12-04', 'month');
  assert.equal(first.current.value, 30);
  assert.equal(first.current.expected, 1);
  assert.equal(first.priorYear.value, 18);
  const second = comparePeriods(wednesday, data, '2026-12-09', 'month');
  assert.equal(second.current.value, 35);
  assert.equal(second.priorYear.value, 20);
  assert.equal(weekdayAverage(data, '2026-12-09', 'month', 3).value, 35);
  assert.equal(comparePeriods(wednesday, data, '2026-12-16', 'month').current.reported, 3);
  const newYear = comparePeriods(wednesday, points(['2025-01-01', 27]), '2025-01-02', 'year');
  assert.equal(newYear.current.value, 27);
  assert.equal(newYear.current.expected, 1);
  assert.equal(comparePeriods(wednesday, data, '2026-12-04', 'week').priorWeek.value, 8);
});
