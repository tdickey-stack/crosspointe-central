import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {BUILTIN_METRICS} from '../functions/reporting/model.js';

const bundle = buildSync({
  entryPoints: ['src/reporting/Scoreboard.jsx'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  external: ['react'],
  loader: {'.css': 'empty'},
  write: false,
});
const scoreboard = {exports: {}};
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
  createRequire(import.meta.url), scoreboard, scoreboard.exports,
);
const {default: Scoreboard, buildReportingSeries, currentReading, givingComparison} = scoreboard.exports;

const sunday = '2026-11-29';
const friday = '2026-12-04';
const row = (metricId, date, value, revision = 1) => ({metricId, date, value, revision});
const attendance = [
  row('first-service', sunday, 200),
  row('second-service', sunday, 231),
  row('children', sunday, 78),
];
const findMetric = (id) => BUILTIN_METRICS.find((metric) => metric.id === id);
const render = (observations, access = {finance: true}, metrics = BUILTIN_METRICS) => renderToStaticMarkup(
  React.createElement(Scoreboard, {metrics, observations, selectedDate: friday, access}),
);

test('Player Mode renders all five same-Sunday counts and the latest in-year baptism report', () => {
  const markup = render([
    ...attendance,
    row('baptisms', '2025-12-31', 99),
    row('baptisms', '2026-11-28', 50),
    row('baptisms', friday, 53),
    row('baptisms', '2026-12-05', 55),
  ]);
  for (const [name, value] of [
    ['Total Sunday Attendance', 509], ['Combined Worship Attendance', 431],
    ['Children’s Ministry Attendance', 78], ['First Service Attendance', 200],
    ['Second Service Attendance', 231], ['Baptisms YTD', 53],
  ]) {
    assert.match(markup, new RegExp(`${name}</(?:h3|dt)><(?:dd|strong)>${value}<`));
  }
  assert.match(markup, /datetime="2026-11-29">Nov 29, 2026/i);
  assert.match(markup, /As of Dec 4, 2026/);
  assert.match(markup, /Player Mode/);
  assert.match(markup, /Coach Mode/);
});

test('Sunday calculations exclude entries from other dates and preserve recorded zero', () => {
  const rows = [
    row('first-service', sunday, 200),
    row('first-service', sunday, 0, 2),
    row('second-service', '2026-11-22', 231),
    row('children', sunday, 78),
    row('total-sunday', sunday, 509),
  ];
  const series = buildReportingSeries(BUILTIN_METRICS, rows);
  assert.equal(currentReading(findMetric('first-service'), series, friday).value, 0);
  for (const id of ['second-service', 'combined-worship', 'total-sunday']) {
    assert.equal(currentReading(findMetric(id), series, friday), undefined);
  }
  const markup = render(rows);
  assert.match(markup, /First Service Attendance<\/dt><dd>0<\/dd>/);
  assert.match(markup, /Second Service Attendance<\/dt><dd><span[^>]+aria-label="Not reported">—/);
});

test('giving uses snapshot values from the same report date and honors finance access', () => {
  const rows = [
    row('offering-ytd', '2026-11-22', 900),
    row('budget-ytd', '2026-11-22', 1_000),
    row('offering-ytd', sunday, 950),
  ];
  const series = buildReportingSeries(BUILTIN_METRICS, rows);
  assert.equal(givingComparison(series, friday), null);
  assert.doesNotMatch(render(rows), /Giving vs\. budget/);
  assert.match(render(rows), /<strong>\$950<\/strong>/);

  const paired = [...rows, row('budget-ytd', sunday, 1_000)];
  assert.match(render(paired), /95% of budget/);
  assert.doesNotMatch(render(paired, {finance: false}), /\$950|95% of budget|Offering YTD|Budget YTD|>Finance</);
});

test('custom weekly and monthly metrics use the current period and reject later reports', () => {
  const definitions = [
    {id: 'weekly', name: 'Weekly participation', cadence: 'weekly', unit: 'count'},
    {id: 'monthly', name: 'Monthly participation', cadence: 'monthly', unit: 'count'},
  ];
  const series = buildReportingSeries(definitions, [
    row('weekly', '2026-11-25', 60),
    row('weekly', '2026-12-01', 24),
    row('weekly', '2026-12-05', 100),
    row('monthly', '2026-11-01', 11),
    row('monthly', '2026-12-01', 48),
    row('monthly', '2026-12-31', 100),
  ]);
  assert.equal(currentReading(definitions[0], series, friday).value, 24);
  assert.equal(currentReading(definitions[1], series, friday).value, 48);
});

test('Player Mode respects metric placement and features', () => {
  const custom = {id: 'custom', name: 'Custom measure', ministry: 'Whole Church', boards: ['Whole Church'], cadence: 'weekly', unit: 'count', featured: false};
  assert.doesNotMatch(render([row('custom', sunday, 1)], undefined, [...BUILTIN_METRICS, custom]), /Custom measure/);
  assert.match(render([row('custom', sunday, 1)], undefined, [...BUILTIN_METRICS, {...custom, featured: true}]), /Custom measure/);
  assert.doesNotMatch(render([row('custom', sunday, 1)], undefined, [...BUILTIN_METRICS, {...custom, featured: true, boards: ['Worship']}]), /Custom measure/);
});

test('boards with case variants share one tab and include every matching metric', () => {
  const defaults = {ministry: 'Students', cadence: 'weekly', unit: 'count', featured: true};
  const metrics = [
    {...defaults, id: 'student-groups', name: 'Group attendance', boards: ['Students', 'STUDENTS']},
    {...defaults, id: 'student-serve', name: 'Students serving', boards: ['students']},
  ];
  const markup = render([row('student-groups', sunday, 23), row('student-serve', sunday, 8)], undefined, metrics);
  assert.equal([...markup.matchAll(/>students<\/button>/gi)].length, 1);
  assert.match(markup, /aria-pressed="true">Students<\/button>/);
  assert.equal([...markup.matchAll(/Group attendance<\/h3><strong>23</g)].length, 1);
  assert.match(markup, /Students serving<\/h3><strong>8</);
});

test('giving labels budget status at the exact comparison thresholds', () => {
  for (const [actual, budget, status, label, percent, guide] of [
    [1_001, 1_000, 'met', 'Budget met', '100.1%', '100% or more'],
    [1_000, 1_000, 'met', 'Budget met', '100%', '100% or more'],
    [999.99, 1_000, 'near', 'Near target', 'Less than 100%', '95% to under 100%'],
    [2.09, 2.20, 'near', 'Near target', '95%', '95% to under 100%'],
    [949.99, 1_000, 'below', 'Below target', 'Less than 95%', 'Under 95%'],
    [0, 1_000, 'below', 'Below target', '0%', 'Under 95%'],
  ]) {
    const markup = render([
      row('offering-ytd', sunday, actual),
      row('budget-ytd', sunday, budget),
    ]);
    assert.ok(markup.includes(`data-budget-status="${status}"`));
    assert.ok(markup.includes(`<b>${percent} of budget</b>`));
    assert.ok(markup.includes(`<strong>${label}</strong><span>${guide}</span>`));
  }
});

test('nonpositive budgets and attendance use neutral indicators', () => {
  for (const budget of [0, -1]) {
    const markup = render([
      row('offering-ytd', sunday, 10),
      row('budget-ytd', sunday, budget),
    ]);
    assert.match(markup, /data-budget-status="no-target"/);
    assert.match(markup, /<strong>No budget target<\/strong>/);
    assert.doesNotMatch(markup, /scoreboard-giving-track|% of budget|ahead of budget|below budget/);
  }
  assert.doesNotMatch(render(attendance), /data-budget-status|scoreboard-giving-status/);
});
