import test from 'node:test';
import assert from 'node:assert/strict';
import {BUILTIN_METRICS, isMetricDate, isMetricValue} from '../../functions/reporting/model.js';
import {measures, pilotReport} from './reporting.mjs';
import {sampleWeek} from './sample-week.mjs';

test('only six aggregate measures cross the boundary, each dated on the closing Saturday', () => {
  const input = sampleWeek();
  const {observations} = pilotReport(input);
  assert.equal(new Set(observations.map(row => row.metricId)).size, 6);
  for (const row of observations) {
    const measure = measures.find(m => m.id === row.metricId);
    assert.deepEqual(Object.keys(row).sort(), ['date', 'metricId', 'source', 'value']);
    assert.ok(!BUILTIN_METRICS.some(m => m.id === row.metricId));
    assert.equal(row.date, '2026-12-12');
    assert.ok(isMetricDate(measure, row.date) && isMetricValue(measure, row.value));
    assert.equal(row.source, 'Central Connect pilot · 20 min');
  }
  assert.ok(pilotReport({...input, enrollments: []}).observations.every(row => row.value === 0));
  assert.deepEqual(pilotReport(sampleWeek({gap: true})).observations, []);
});

test('stricter thresholds reduce or preserve counts and the three groups reconcile', () => {
  let last = Infinity;
  for (const minimumMinutes of [10, 20, 30, 45]) {
    const {week: {totals, days}} = pilotReport(sampleWeek({minimumMinutes}));
    assert.equal(totals.unique, totals.sundayOnly + totals.otherDaysOnly + totals.both);
    assert.equal(totals.personDays, days.reduce((n, d) => n + d.unique, 0));
    assert.ok(totals.unique <= last);
    last = totals.unique;
  }
});
