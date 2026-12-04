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

function visibleText(markup) {
  return markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function articleWith(markup, heading) {
  const card = [...markup.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)]
    .map(([article]) => article).find(article => article.includes('>' + heading + '</h3>'));
  assert.ok(card, 'Expected a card for ' + heading);
  return card;
}

test('Player Mode puts signed weekly and prior-year changes with the attendance readings', () => {
  const markup = render([
    ...attendance,
    row('first-service', '2026-11-22', 220), row('second-service', '2026-11-22', 230), row('children', '2026-11-22', 70),
    row('first-service', '2025-11-30', 210), row('second-service', '2025-11-30', 255), row('children', '2025-11-30', 61),
  ]);
  assert.doesNotMatch(markup, />Compare periods</);
  const shown = visibleText(markup);
  assert.match(shown, /Total Sunday Attendance 509 −11 vs\.? prior Sunday −17 vs\.? same week last year/);
  assert.match(shown, /Combined Worship Attendance 431 −19 vs\.? prior Sunday/);
  assert.match(shown, /Children’s Ministry Attendance 78 \+8 vs\.? prior Sunday/);
  assert.match(shown, /First Service Attendance 200 −20 vs\.? prior Sunday/);
  assert.match(shown, /Second Service Attendance 231 \+1 vs\.? prior Sunday/);
  assert.match(markup, /<summary[^>]*>Monthly and yearly averages</i);
});

test('weekly comparison selector applies to featured weekly readings only', () => {
  const markup = render(attendance);
  assert.equal((markup.match(/Compare weekly values with/g) || []).length, 1);
  for (const label of ['Prior week', 'Monthly average', 'Yearly average']) {
    assert.ok(markup.includes('>' + label + '</option>'));
  }
  const annual = render([row('baptisms', friday, 53)], undefined, [findMetric('baptisms')]);
  assert.doesNotMatch(annual, /Compare weekly values with/);
  assert.match(annual, /Baptisms YTD/);
});

test('weekly giving has its own same-Sunday reading, currency changes and history on both default boards', () => {
  const observations = [
    row('offering', '2025-11-30', 200), row('offering', '2026-11-22', 100),
    row('offering', sunday, 150.25), row('offering-ytd', sunday, 8800), row('budget-ytd', sunday, 10000),
  ];
  const ministryMetrics = BUILTIN_METRICS.filter(m => m.boards.includes('Stewardship'))
    .map(m => ({...m, boards: ['Stewardship']}));
  for (const metrics of [BUILTIN_METRICS, ministryMetrics]) {
    const markup = render(observations, {finance: true}, metrics);
    const card = articleWith(markup, 'Weekly Giving');
    assert.match(visibleText(card), /Weekly Giving \$150\.25 \+\$50\.25 vs\.? prior Sunday −\$49\.75 vs\.? same week last year/);
    assert.match(card, /<svg[^>]*role="img"/);
    assert.match(visibleText(articleWith(markup, 'Giving vs. budget')), /\$8,800/);
    assert.doesNotMatch(markup, />Finance</);
  }
  const restricted = render(observations, {finance: false});
  assert.doesNotMatch(restricted, /Weekly Giving|Giving vs\. budget|Stewardship|\$150\.25|\$49\.75/);
});

test('weekly giving distinguishes a reported zero, a missing Sunday, and a missing comparison', () => {
  const snapshots = [
    row('offering-ytd', '2026-11-22', 950), row('offering-ytd', sunday, 1100), row('budget-ytd', sunday, 1200),
  ];
  const previous = row('offering', '2026-11-22', 170);
  const missing = articleWith(render([...snapshots, previous]), 'Weekly Giving');
  assert.match(missing, /aria-label="Not reported"/);
  assert.doesNotMatch(visibleText(missing), /\$150\b|vs\.? prior Sunday/);
  const zero = visibleText(articleWith(render([...snapshots, previous, row('offering', sunday, 0)]), 'Weekly Giving'));
  assert.match(zero, /Weekly Giving \$0 −\$170 vs\.? prior Sunday/);
  const only = visibleText(articleWith(render([...snapshots, row('offering', sunday, 35)]), 'Weekly Giving'));
  assert.doesNotMatch(only, /vs\.? prior Sunday|vs\.? same week last year/);
});
