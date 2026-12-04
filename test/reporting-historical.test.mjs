import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_METRICS, deriveReportingObservations, isMetricDate } from '../functions/reporting/model.js';

const date = '2023-03-26';
const historical = (metricId, value) => ({ metricId, date, value, source: 'Historical attendance report' });

test('recorded single-service totals are eligible without inventing a first-service entry', () => {
  const rows = [historical('archived-worship', 200), historical('second-service', 200), historical('children', 20)];
  assert.deepEqual(deriveReportingObservations(rows).map(r => [r.metricId, r.value]), [
    ['combined-worship', 200], ['total-sunday', 220],
  ]);
  assert.equal(deriveReportingObservations([...rows, historical('archived-sunday', 225)]).find(r => r.metricId === 'total-sunday').value, 225);
  const published = deriveReportingObservations([historical('archived-sunday', 44)]);
  assert.deepEqual(published.map(r => [r.metricId, r.value]), [['total-sunday', 44]]);
});

test('complete components supersede the archive and off-cycle annual giving snapshots are eligible', () => {
  const rows = [historical('first-service', 100), historical('second-service', 90), historical('children', 0),
    historical('archived-worship', 180), historical('archived-sunday', 210)];
  assert.deepEqual(deriveReportingObservations(rows).map(r => r.value), [190,190]);
  for (const id of ['offering-ytd','budget-ytd','offering','archived-sunday']) {
    const metric = BUILTIN_METRICS.find(m => m.id === id);
    assert.equal(isMetricDate(metric, '2025-12-31'), id.endsWith('-ytd'));
    assert.equal(isMetricDate(metric, '2025-12-30'), false);
  }
});

test('the private review uses the supplied archive and keeps edits out of browser storage', async () => {
  const date = '2021-12-26';
  const data = {coverage:{2021:'One reported week.'},observations:[
    {metricId:'archived-worship',date,value:120,source:'Historical report',revision:1},
    {metricId:'children',date,value:12,source:'Historical report',revision:1},
  ]};
  globalThis.location = new URL('file:///private-review.html');
  globalThis.document = {getElementById: () => ({textContent: JSON.stringify(data)})};
  let storageCalls = 0;
  Object.defineProperty(globalThis, 'localStorage', {configurable:true,get() {storageCalls++;}});
  try {
    const {exampleClient} = await import('../src/reporting/client.mjs?historical-test');
    const client = exampleClient();
    const total = async () => (await client.load('2021')).observations.find(r => r.metricId === 'total-sunday').value;
    assert.equal(await total(), 132);
    assert.deepEqual((await client.load('2026')).observations, []);
    await client.write({action:'save',entries:[{metricId:'children',date,value:13,source:'manual',expectedRevision:1}]});
    assert.equal(await total(), 133);
    assert.equal(storageCalls, 0);
  } finally {
    delete globalThis.localStorage;
    delete globalThis.document;
    delete globalThis.location;
  }
});

test('roster comparison uses unique people and dated worship Sundays within the same year', () => {
  const row = (metricId, date, value) => ({metricId, date, value});
  const rows = [
    row('group-members', '2026-01-01', 30),
    row('group-members', '2026-01-11', 120), row('group-memberships', '2026-01-11', 180),
    row('archived-worship', '2025-12-28', 300), row('archived-worship', '2026-01-04', 100),
    row('first-service', '2026-01-11', 35), row('second-service', '2026-01-11', 65),
    row('children', '2026-01-11', 20), row('archived-worship', '2026-01-18', 400),
  ];
  const derived = deriveReportingObservations(rows).filter(r => r.metricId === 'groups-worship-ratio');
  assert.deepEqual(derived.map(r => [r.date, r.value]), [['2026-01-11',120]]);
  assert.match(derived[0].source, /2 Sundays/);
});
