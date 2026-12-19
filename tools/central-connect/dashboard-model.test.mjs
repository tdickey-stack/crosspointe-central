import assert from 'node:assert/strict';
import test from 'node:test';
import {fictionalHistory} from './dashboard-history.mjs';
import {dashboardWeeks} from './dashboard-weeks.mjs';
import {csv, earliest, indexHistory, latest, length, minimums, previous, returnRates, returnsCSV,
  series, shift, summarize, trailing} from './dashboard-model.mjs';

const history = fictionalHistory();
const week = {start: '2026-03-08', end: '2026-03-14'};
const visit = (device, date, minutes, start = 630) => ({device, date, minutes, start});
const example = {
  people: [
    {id: 'a', name: 'Alpha', devices: ['phone', 'tablet']},
    {id: 'b', name: 'Bravo', devices: ['spare']},
    {id: 'c', name: 'Charlie', devices: ['other']},
  ],
  visits: [
    visit('tablet', '2026-03-14', 20), visit('spare', '2026-03-09', 20),
    visit('phone', '2026-03-08', 30), visit('tablet', '2026-03-08', 20),
    visit('other', '2026-03-10', 15), visit('other', '2026-03-10', 15, 700),
    visit('spare', '2026-03-07', 10), visit('phone', '2026-03-06', 25),
    visit('other', '2026-03-15', 45),
  ],
};

test('overlapping devices count once, separate short sessions never combine, and first seen uses the threshold', () => {
  const result = summarize(indexHistory(example, 20), week);
  assert.deepEqual(result.totals, {unique: 2, personDays: 3, multipleDays: 1, firstSeen: 1, returning: 1,
    sundayOnly: 0, both: 1, otherDaysOnly: 1});
  assert.deepEqual(result.distribution, [1, 1, 0, 0]);
  assert.deepEqual(result.weekdays, [1, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(result.rows.map(r => [r.person.first, r.last, r.count, r.firstSeen]), [
    ['2026-03-06', '2026-03-14', 2, false], ['2026-03-09', '2026-03-09', 1, true],
  ]);
  assert.equal(summarize(indexHistory(example, 10), week).totals.returning, 2);
  assert.equal(summarize(indexHistory(example, 30), week).totals.firstSeen, 1);
  assert.equal(summarize(indexHistory(example, 45), week).totals.unique, 0);
});

test('inclusive day, Sunday week and calendar month boundaries clip partial periods and cross years', () => {
  const index = indexHistory(example, 20);
  const range = {start: '2025-12-30', end: '2026-01-04'};
  const bounds = unit => series(index, range, unit).map(b => [b.start, b.end]);
  assert.deepEqual(bounds('month'), [['2025-12-30','2025-12-31'], ['2026-01-01','2026-01-04']]);
  assert.deepEqual(bounds('week'), [['2025-12-30','2026-01-03'], ['2026-01-04','2026-01-04']]);
  assert.equal(bounds('day').length, 6);
  assert.equal(series(index, {start: week.end, end: week.end}, 'month')[0].totals.unique, 1);
  assert.equal(length(trailing(52)), 364);
  assert.deepEqual(trailing(52), {start: earliest, end: latest});
});

test('comparisons use contiguous equal-length windows and withhold incomplete baselines', () => {
  const index = indexHistory(example, 20);
  assert.deepEqual(previous(week), {start: '2026-03-01', end: '2026-03-07'});
  assert.equal(previous(trailing(26)).start, earliest);
  assert.equal(previous(trailing(27)), null);
  assert.equal(series(index, trailing(52), 'month')[0].prior, null);
  assert.equal(series(index, week, 'week')[0].prior.unique, 1);
  const daily = series(index, week, 'day');
  assert.equal(daily[5].prior.unique, 1);
  assert.equal(daily[6].prior.unique, 0);
});

test('return windows require complete follow-up and a second distinct date inside the window', () => {
  const range = {start: '2026-10-01', end: '2026-11-30'};
  const at = (device, days) => visit(device, shift(range.start, days), 30);
  const index = indexHistory({people: example.people, visits: [
    at('phone', 0), at('tablet', 0), at('phone', 7), at('phone', 8),
    at('spare', 30), at('spare', 30), at('spare', 60),
    at('other', 59), at('other', 60),
  ]}, 20);
  const result = summarize(index, range);
  assert.deepEqual(returnRates(result), [
    {days: 7, eligible: 2, returned: 1, pending: 1, rate: '50.0%'},
    {days: 30, eligible: 2, returned: 2, pending: 1, rate: '100.0%'},
    {days: 60, eligible: 1, returned: 1, pending: 2, rate: '100.0%'},
    {days: 90, eligible: 0, returned: 0, pending: 3, rate: null},
  ]);
  const shifted = summarize(index, {...range, start: shift(range.start, 1)});
  assert.equal(returnRates(shifted)[0].returned, 0);
  const text = returnsCSV(result, 20);
  assert.match(text, /2026-10-01,2026-11-30,20,7,2,1,1,50.0%/);
  assert.match(text, /,90,0,0,3,\r\n$/);
  assert.doesNotMatch(text, /Alpha|Bravo|Charlie|phone|tablet|spare/);
});

test('all daily and weekly dashboard values reconcile to the snapshot pilot at every selectable threshold', () => {
  for (const minimum of minimums) {
    const index = indexHistory(history, minimum);
    for (const {week} of dashboardWeeks(history, minimum)) {
      const result = summarize(index, {start: week.sunday, end: shift(week.sunday, 6)});
      const {firstSeen, returning, ...shared} = result.totals;
      assert.deepEqual(shared, week.totals);
      assert.equal(firstSeen + returning, shared.unique);
      assert.equal(result.distribution.reduce((a, b) => a + b), shared.unique);
      assert.deepEqual(result.weekdays, week.days.map(day => day.unique));
    }
  }
});

test('CSV includes the distinct range separately from daily rows and excludes all personal fields', () => {
  const index = indexHistory(example, 20);
  const all = summarize(index, week);
  const data = csv(all, series(index, week, 'day'), 'day', 20);
  const lines = data.trim().split('\r\n');
  assert.equal(lines.length, 9);
  assert.equal(lines[1], 'Central Connect fictional,Full range,2026-03-08,2026-03-14,20,2,1,1,3,1,0,1,1');
  assert.equal(lines[2], 'Central Connect fictional,day,2026-03-08,2026-03-08,20,1,0,1,1,0,1,0,0');
  assert.ok(lines.every(line => line.split(',').length === 13));
  assert.doesNotMatch(data, /Alpha|Bravo|Charlie|phone|tablet|spare|device/);
});
