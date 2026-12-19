import assert from 'node:assert/strict';
import test from 'node:test';
import {dashboardWeeks} from './dashboard-weeks.mjs';
import {measures} from './reporting.mjs';

const people = [
  {id: 'adult-a', name: 'Fictional Jo', devices: ['mock-a1', 'mock-a2']},
  {id: 'adult-b', name: 'Fictional Sam', devices: ['mock-b']},
  {id: 'adult-c', name: 'Fictional Alex', devices: ['mock-c']},
  {id: 'adult-d', name: 'Fictional Robin', devices: ['mock-d']},
];

test('52 complete Chicago weeks include daily zeros and exactly one observation per measure', () => {
  const reports = dashboardWeeks({people: [], visits: []});
  assert.equal(reports.length, 52);
  assert.equal(reports[0].week.sunday, '2025-12-14');
  assert.equal(reports.at(-1).week.sunday, '2026-12-06');
  assert.equal(reports.at(-1).week.days[6].date, '2026-12-12');
  const startDate = Date.parse('2025-12-14');
  for (const [index, {week, observations}] of reports.entries()) {
    assert.equal(Date.parse(week.sunday), startDate + index * 7 * 86_400_000);
    assert.deepEqual(week.days.map(day => [day.unique, day.missingSlots]), Array(7).fill([0, 0]));
    assert.deepEqual(observations, measures.map(({id}) => ({
      metricId: id, date: week.days[6].date, value: 0, source: 'Central Connect fictional pilot · 20 min',
    })));
  }
});

test('threshold uses continuous per-device minutes, then deduplicates adults by day and week', () => {
  const visit = (device, date, minutes, start = 540) => ({device, date, start, minutes});
  const sunday = '2025-12-14';
  const monday = '2025-12-15';
  const saturday = '2025-12-20';
  const repeated = visit('mock-a1', sunday, 25);
  const visits = [
    visit('mock-b', saturday, 20), repeated, visit('mock-c', sunday, 15),
    visit('mock-a2', sunday, 20), repeated, visit('mock-a1', monday, 20),
    visit('mock-c', sunday, 15, 600), visit('mock-d', sunday, 30),
  ];
  const [report] = dashboardWeeks({people, visits});
  assert.deepEqual(report.week.days.map(day => day.unique), [2, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(report.week.totals, {
    unique: 3, personDays: 4, multipleDays: 1, sundayOnly: 1, otherDaysOnly: 1, both: 1,
  });
  assert.deepEqual(report.observations.map(({value}) => value), [3, 1, 4, 1, 1, 1]);
  assert.doesNotMatch(JSON.stringify(report), /Fictional (Jo|Sam|Alex|Robin)|adult-[a-d]|mock-[a-d]/);

  const [at25] = dashboardWeeks({people, visits}, 25);
  assert.equal(at25.week.minimumMinutes, 25);
  assert.deepEqual(at25.week.days.map(day => day.unique), [2, 0, 0, 0, 0, 0, 0]);
  assert.equal(at25.observations[0].source, 'Central Connect fictional pilot · 25 min');
});

test('visits late on both Chicago DST Sundays stay in their local day', () => {
  const transitionSundays = ['2026-03-08', '2026-11-01'];
  const visits = transitionSundays.map(date => ({device: 'mock-a1', date, start: 23 * 60 + 30, minutes: 25}));
  const reports = dashboardWeeks({people, visits}, 25);
  for (const sunday of transitionSundays) {
    const {week} = reports.find(report => report.week.sunday === sunday);
    assert.deepEqual(week.days.map(day => day.unique), [1, 0, 0, 0, 0, 0, 0]);
    assert.ok(week.days.every(day => day.missingSlots === 0));
    assert.equal(week.totals.sundayOnly, 1);
  }
});
