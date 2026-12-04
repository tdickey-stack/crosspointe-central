import test from 'node:test';
import assert from 'node:assert/strict';

test('the standalone workspace shares manual corrections, derived totals and new measures without shared services', async () => {
  // Exercise the standalone practice path with unavailable browser storage.
  globalThis.location = new URL('file:///reporting-preview.html');
  const {exampleClient, precedingSunday} = await import('../src/reporting/client.mjs');
  const reporting = exampleClient();
  const scoreboard = exampleClient();
  const date = precedingSunday('2026-12-04');
  const current = await scoreboard.load('2026');
  const find = (snapshot, id, when = date) =>
    snapshot.observations.find(row => row.metricId === id && row.date === when);
  assert.equal(find(current, 'total-sunday').value, 511);
  assert.equal(find(current, 'baptisms', '2026-12-04').value, 40);
  const correction = {metricId:'children', date, value:79, source:'manual', expectedRevision:1};
  assert.deepEqual(await reporting.write({action:'save', entries:[correction]}), {added:0, changed:1, skipped:0});
  assert.equal(find(await scoreboard.load('2026'), 'total-sunday').value, 515);
  const duplicate = await reporting.write({action:'save',entries:[{...correction,source:'excel'}]});
  assert.equal(duplicate.skipped, 1);
  await assert.rejects(reporting.write({action:'save', entries:[{...correction, value:80}]}), error => error.status === 409);
  const {metric} = await reporting.write({action:'metric',metric:{
    name:'Group follow-ups', ministry:'Pointe Groups', unit:'count', cadence:'weekly', boards:['Pointe Groups'], featured:true,
  }});
  await reporting.write({action:'save',entries:[{metricId:metric.id, date, value:0, source:'manual', expectedRevision:0}]});
  const after = await scoreboard.load('2026');
  assert.equal(find(after, metric.id).value, 0);
  assert.deepEqual(after.metrics.find(item => item.id === metric.id).boards, ['Pointe Groups']);
  assert.deepEqual((await scoreboard.load('2025')).observations, []);
});
