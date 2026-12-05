import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {BUILTIN_METRICS} from '../functions/reporting/model.js';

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
  await assert.rejects(reporting.write({action:'save', entries:[{...correction, value:80}]}), error =>
    error.status === 409 && error.details?.metricId === 'children' && error.details.date === date);
  const offering = find(current, 'offering');
  const weeklyGiving = current.metrics.find(m => m.id === 'offering');
  assert.equal(weeklyGiving.name, 'Weekly Giving');
  assert.ok(weeklyGiving.featured);
  assert.deepEqual(new Set(weeklyGiving.boards), new Set(['Whole Church', 'Stewardship']));
  const weeklyUpdate = {metricId: 'offering', date, value: 12345.67, source: 'manual', expectedRevision: offering.revision};
  await reporting.write({action: 'save', entries: [weeklyUpdate]});
  const updated = await scoreboard.load('2026');
  assert.equal(find(updated, 'offering').value, weeklyUpdate.value);
  assert.equal(find(updated, 'offering-ytd').value, find(current, 'offering-ytd').value);
  const {metric} = await reporting.write({action:'metric',metric:{
    name:'Group follow-ups', ministry:'Pointe Groups', unit:'count', cadence:'weekly', boards:['Pointe Groups'], featured:true,
  }});
  await reporting.write({action:'save',entries:[{metricId:metric.id, date, value:0, source:'manual', expectedRevision:0}]});
  const after = await scoreboard.load('2026');
  assert.equal(find(after, metric.id).value, 0);
  assert.deepEqual(after.metrics.find(item => item.id === metric.id).boards, ['Pointe Groups']);
  const previousYear = await scoreboard.load('2025');
  assert.ok(find(previousYear, 'offering', '2025-11-30'));
  assert.deepEqual((await scoreboard.load('2024')).observations, []);
});

test('Reporting exposes the December 31 corrections and keeps weekly giving on Sunday', () => {
  globalThis.location = new URL('file:///reporting-preview.html');
  const {outputFiles} = buildSync({
    entryPoints: ['src/reporting/Reporting.jsx'],
    bundle: true, format: 'cjs', platform: 'node', external: ['react'], write: false,
  });
  const reporting = {exports: {}};
  new Function('require', 'module', 'exports', outputFiles[0].text)(
    createRequire(import.meta.url), reporting, reporting.exports,
  );
  const selectedDate = '2025-12-31';
  const sunday = '2025-12-28';
  const metrics = BUILTIN_METRICS.filter(({ministry}) => ministry === 'Stewardship');
  const observations = [
    {metricId: 'offering', date: sunday, value: 100, revision: 1},
    {metricId: 'offering-ytd', date: sunday, value: 1000, revision: 1},
    {metricId: 'offering-ytd', date: selectedDate, value: 1030, revision: 3},
    {metricId: 'budget-ytd', date: selectedDate, value: 1025, revision: 2},
  ];
  const markup = renderToStaticMarkup(React.createElement(reporting.exports.default, {
    metrics, observations, selectedDate, loadedYear: '2025', ready: true,
    access: {edit: true, financeEdit: true},
  }));
  assert.match(markup, /Weekly Giving<\/label><small>2025-12-28 · Weekly<\/small><\/div><div[^>]*><strong>\$100\.00/);
  assert.match(markup, /Offering YTD<\/label><small>2025-12-31 · Year-end snapshot<\/small><\/div><div[^>]*><strong>\$1,030\.00/);
  assert.match(markup, /Budget YTD<\/label><small>2025-12-31 · Year-end snapshot<\/small><\/div><div[^>]*><strong>\$1,025\.00/);
  assert.equal((markup.match(/placeholder="Correction"/g) || []).length, 3);
  assert.doesNotMatch(markup, /\$1,000\.00/);
});

test('a saved preview gains Groups defaults and retains its existing custom metrics and observations', async () => {
  globalThis.location = new URL('file:///legacy-preview.html');
  const {BUILTIN_METRICS} = await import('../functions/reporting/model.js');
  const custom = {id: 'custom-group-followups', name: 'Follow-ups', unit: 'count', cadence: 'weekly',
    ministry: 'Groups', boards: ['Groups'], featured: true, revision: 1};
  const metrics = [...BUILTIN_METRICS.filter(m => m.ministry !== 'Groups'), custom];
  const observations = [{metricId: custom.id, date: '2026-12-01', value: 2, source: 'manual', revision: 1}];
  globalThis.localStorage = {getItem: () => JSON.stringify({metrics, observations})};
  try {
    const {exampleClient} = await import('../src/reporting/client.mjs?legacy-groups');
    const catalog = await exampleClient().load('2026');
    assert.deepEqual(catalog.metrics.find(m => m.id === custom.id), custom);
    assert.ok(catalog.metrics.some(m => m.id === 'group-members' && m.boards.includes('Groups')));
    assert.deepEqual(catalog.observations, observations);
  } finally {
    delete globalThis.localStorage;
  }
});
