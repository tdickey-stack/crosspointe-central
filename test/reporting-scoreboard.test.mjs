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
const requireModule = createRequire(import.meta.url);
function loadScoreboard(react = React) {
  const scoreboard = {exports: {}};
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (name) => name === 'react' ? react : requireModule(name), scoreboard, scoreboard.exports,
  );
  return scoreboard.exports;
}
const {default: Scoreboard, buildReportingSeries, currentReading, givingComparison} = loadScoreboard();

const sunday = '2026-11-29';
const friday = '2026-12-04';
const row = (metricId, date, value, revision = 1) => ({metricId, date, value, revision});
const attendance = [
  row('first-service', sunday, 200),
  row('second-service', sunday, 231),
  row('children', sunday, 78),
];
const findMetric = (id) => BUILTIN_METRICS.find((metric) => metric.id === id);
function render(observations, access = {finance: true}, metrics = BUILTIN_METRICS, baseline) {
  // SSR cannot change the select, so initialize its weekly comparison state for alternate selections.
  const Display = baseline ? loadScoreboard({
    ...React,
    useState(initial) {
      return React.useState(initial === 'year' || initial === 'week' ? baseline : initial);
    },
  }).default : Scoreboard;
  return renderToStaticMarkup(React.createElement(Display, {metrics, observations, selectedDate: friday, access}));
}

function escapePattern(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function headlineValue(markup, name) {
  const match = markup.match(new RegExp(`>${escapePattern(name)}</(?:h3|dt)>\\s*<(strong|dd)\\b[^>]*>(.*?)</\\1>`));
  assert.ok(match, 'Expected a headline value for ' + name);
  return match[2];
}

function assertNumberStatus(markup, text, status) {
  const span = new RegExp(`<span\\b(?=[^>]*\\bdata-score-status="${status}")[^>]*>${escapePattern(text)}</span>`);
  assert.match(markup, span);
}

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
    assert.equal(visibleText(headlineValue(markup, name)), String(value));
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
  assert.equal(visibleText(headlineValue(markup, 'First Service Attendance')), '0');
  assert.match(headlineValue(markup, 'Second Service Attendance'), /<span[^>]+aria-label="Not reported">—/);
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
  const unpairedActual = headlineValue(render(rows), 'Offering YTD');
  assert.equal(visibleText(unpairedActual), '$950');
  assert.doesNotMatch(unpairedActual, /data-score-status/);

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
  assert.equal([...markup.matchAll(/>Group attendance<\/h3>/g)].length, 1);
  assert.equal(visibleText(headlineValue(markup, 'Group attendance')), '23');
  assert.equal(visibleText(headlineValue(markup, 'Students serving')), '8');
});

test('giving labels budget status at the exact comparison thresholds', () => {
  for (const [actual, budget, status, numberStatus, label, percent, guide] of [
    [1_001, 1_000, 'met', 'good', 'Budget met', '100.1%', '100% or more'],
    [1_000, 1_000, 'met', 'good', 'Budget met', '100%', '100% or more'],
    [999.99, 1_000, 'near', 'monitor', 'Near target', 'Less than 100%', '95% to under 100%'],
    [2.09, 2.20, 'near', 'monitor', 'Near target', '95%', '95% to under 100%'],
    [949.99, 1_000, 'below', 'bad', 'Below target', 'Less than 95%', 'Under 95%'],
    [0, 1_000, 'below', 'bad', 'Below target', '0%', 'Under 95%'],
  ]) {
    const markup = render([
      row('offering-ytd', sunday, actual),
      row('budget-ytd', sunday, budget),
    ]);
    assert.ok(markup.includes(`data-budget-status="${status}"`));
    assert.ok(visibleText(markup).includes(`${percent} of budget`));
    assert.ok(markup.includes(`<strong>${label}</strong><span>${guide}</span>`));
    const amount = actual.toLocaleString('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 0});
    assertNumberStatus(headlineValue(markup, 'Giving vs. budget'), amount, numberStatus);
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
    assert.doesNotMatch(markup, /data-score-status|scoreboard-giving-track|% of budget|ahead of budget|below budget/);
  }
  const withoutBenchmarks = render([...attendance, row('baptisms', friday, 53)]);
  assert.doesNotMatch(withoutBenchmarks, /data-score-status|data-budget-status|scoreboard-giving-status/);
});

function visibleText(markup) {
  return markup.replace(/<span class="scoreboard-sr-only">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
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
  ], undefined, undefined, 'week');
  assert.doesNotMatch(markup, />Compare periods</);
  const shown = visibleText(markup);
  assert.match(shown, /Total Sunday Attendance 509 .*?−11 vs\.? prior Sunday −17 vs\.? same week last year/);
  assert.match(shown, /Combined Worship Attendance 431 .*?−19 vs\.? prior Sunday/);
  assert.match(shown, /Children’s Ministry Attendance 78 .*?\+8 vs\.? prior Sunday/);
  assert.match(shown, /First Service Attendance 200 .*?−20 vs\.? prior Sunday/);
  assert.match(shown, /Second Service Attendance 231 .*?\+1 vs\.? prior Sunday/);
  assert.match(markup, /<summary[^>]*>Monthly and yearly averages</i);
});

test('weekly comparison selector applies to featured weekly readings only', () => {
  const markup = render(attendance);
  assert.equal((markup.match(/Compare weekly values with/g) || []).length, 1);
  for (const label of ['Prior week', 'Monthly average', 'Yearly average']) {
    assert.ok(markup.includes('>' + label + '</option>'));
  }
  assert.match(markup, /<option value="year" selected="">Yearly average<\/option>/);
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
    const markup = render(observations, {finance: true}, metrics, 'week');
    const card = articleWith(markup, 'Weekly Giving');
    assert.match(visibleText(card), /Weekly Giving \$150\.25 .*?\+\$50\.25 vs\.? prior Sunday −\$49\.75 vs\.? same week last year/);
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
  const zero = visibleText(articleWith(render([...snapshots, previous, row('offering', sunday, 0)], undefined, undefined, 'week'), 'Weekly Giving'));
  assert.match(zero, /Weekly Giving \$0 .*?−\$170 vs\.? prior Sunday/);
  const only = visibleText(articleWith(render([...snapshots, row('offering', sunday, 35)]), 'Weekly Giving'));
  assert.doesNotMatch(only, /vs\.? prior Sunday|vs\.? same week last year/);
});

test('attendance statuses use the selected week and evaluate each displayed change independently', () => {
  const markup = render([
    ...attendance,
    row('first-service', '2026-11-22', 300),
    row('second-service', '2026-11-22', 231),
    row('children', '2026-11-22', 60),
    row('first-service', '2025-11-30', 100),
    row('second-service', '2025-11-30', 430),
    row('children', '2025-11-30', 109),
  ], undefined, undefined, 'week');
  for (const [name, value, status] of [
    ['Total Sunday Attendance', '509', 'bad'],
    ['Combined Worship Attendance', '431', 'bad'],
    ['Children’s Ministry Attendance', '78', 'good'],
    ['First Service Attendance', '200', 'bad'],
    ['Second Service Attendance', '231', 'monitor'],
  ]) {
    assertNumberStatus(headlineValue(markup, name), value, status);
  }
  assertNumberStatus(markup, '−100', 'bad');
  assertNumberStatus(markup, '+100', 'good');
  assertNumberStatus(markup, '+18', 'good');
  assertNumberStatus(markup, 'Flat', 'monitor');
});

test('the selected average controls the headline while weekly and year-over-year changes retain their own status', () => {
  const observations = [
    row('offering', '2025-11-30', 300), row('offering', '2026-11-08', 650),
    row('offering', '2026-11-22', 100), row('offering', sunday, 150),
    ...['01-04', '01-11', '01-18', '01-25', '02-01', '02-08'].map((date) => row('offering', '2026-' + date, 0)),
  ];
  const yearly = articleWith(render(observations), 'Weekly Giving');
  assertNumberStatus(headlineValue(yearly, 'Weekly Giving'), '$150', 'good');
  assert.match(yearly, /<small\b[^>]*class="scoreboard-status-label"[^>]*data-score-status="good"[^>]*>Good<\/small>/);
  assert.match(visibleText(yearly), /\+\$50 vs\. 2026 avg\. \(\$100\)/);
  assertNumberStatus(yearly, '−$150', 'bad');
  assert.match(visibleText(yearly), /−\$150 vs\. same week last year/);

  const monthly = articleWith(render(observations, undefined, undefined, 'month'), 'Weekly Giving');
  assertNumberStatus(headlineValue(monthly, 'Weekly Giving'), '$150', 'bad');
  assertNumberStatus(monthly, '−$150', 'bad');
  assertNumberStatus(monthly, '+$50', 'good');
  assert.match(visibleText(monthly), /−\$150 vs\. Nov avg\. \(\$300\).*\+\$50 vs\. prior Sunday.*−\$150 vs\. same week last year/);

  const weekly = articleWith(render(observations, undefined, undefined, 'week'), 'Weekly Giving');
  assertNumberStatus(headlineValue(weekly, 'Weekly Giving'), '$150', 'good');
  assert.doesNotMatch(visibleText(weekly), /avg\./);
});

test('an unavailable selected benchmark leaves the headline neutral without borrowing a year-over-year status', () => {
  const observations = [row('offering', '2025-11-30', 250), row('offering', sunday, 150)];
  for (const baseline of [undefined, 'month', 'week']) {
    const card = articleWith(render(observations, undefined, undefined, baseline), 'Weekly Giving');
    assert.doesNotMatch(headlineValue(card, 'Weekly Giving'), /data-score-status/);
    assert.doesNotMatch(card, /scoreboard-status-label/);
    assertNumberStatus(card, '−$100', 'bad');
  }
  for (const baseline of [0, -20]) {
    const card = articleWith(render([
      row('offering', '2026-11-22', baseline), row('offering', sunday, 150),
    ], undefined, undefined, 'week'), 'Weekly Giving');
    assert.doesNotMatch(card, /data-score-status/);
    assert.match(visibleText(card), /\+\$(150|170) vs\. prior Sunday/);
  }
  const restricted = render(observations, {finance: false});
  assert.doesNotMatch(restricted, /data-score-status|Weekly Giving|Stewardship|\$150|\$250/);
});

test('baptisms use a comparable YTD snapshot and YTD giving uses the paired budget for its headline', () => {
  const markup = render([
    row('baptisms', '2025-11-27', 40), row('baptisms', friday, 53),
    row('offering-ytd', '2025-11-30', 700), row('offering-ytd', sunday, 900), row('budget-ytd', sunday, 1_000),
  ]);
  const baptisms = articleWith(markup, 'Baptisms YTD');
  assertNumberStatus(headlineValue(baptisms, 'Baptisms YTD'), '53', 'good');
  assertNumberStatus(baptisms, '+13', 'good');
  const giving = articleWith(markup, 'Giving vs. budget');
  assertNumberStatus(headlineValue(giving, 'Giving vs. budget'), '$900', 'bad');
  assert.match(visibleText(giving), /\+\$200 vs\. same time last year/);
});

test('weekly status includes both five-percent endpoints in Monitor and compares before rounding', () => {
  for (const [value, text, status] of [
    [94.99, '$94.99', 'bad'], [95, '$95', 'monitor'], [100, '$100', 'monitor'],
    [105, '$105', 'monitor'], [105.01, '$105.01', 'good'],
  ]) {
    const markup = render([row('offering', '2026-11-22', 100), row('offering', sunday, value)], undefined, undefined, 'week');
    assertNumberStatus(headlineValue(markup, 'Weekly Giving'), text, status);
  }
});
