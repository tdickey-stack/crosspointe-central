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
function render(observations, access = {finance: true}, metrics = BUILTIN_METRICS, baseline, view, board) {
  // Initialize alternate view and comparison selections for static rendering.
  const Display = baseline || view || board ? loadScoreboard({
    ...React,
    useState(initial) {
      return React.useState((initial === 'player' && view) || (initial === 'four-week' && baseline) ||
        (initial === '' && board) || initial);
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

test('the Children’s board compares check-ins to the exact Sunday without adding them to attendance totals', () => {
  const board = "children's ministry";
  const otherDates = [row('children-check-ins', '2026-11-22', 91), row('children-check-ins', '2026-12-06', 90)];
  const missing = render([...attendance, ...otherDates], {}, BUILTIN_METRICS, undefined, 'player', board);
  const checkIns = (markup) => articleWith(markup, 'Children’s Ministry Check-Ins');
  assert.match(visibleText(checkIns(missing)), /Not reported .*Reported attendance .*78 .*Difference unavailable/);

  const rows = [...attendance, ...otherDates, row('children-check-ins', sunday, 0)];
  const childBoard = render(rows, {}, BUILTIN_METRICS, undefined, 'player', board);
  assert.equal(visibleText(headlineValue(childBoard, 'Children’s Ministry Check-Ins')), '0');
  assert.match(visibleText(checkIns(childBoard)), /78 fewer check-ins/);
  assert.match(visibleText(checkIns(render([...rows, row('children-check-ins', sunday, 78, 2)], {},
    BUILTIN_METRICS, undefined, 'player', board))), /Counts match/);
  assert.match(visibleText(checkIns(render([...rows, row('children-check-ins', sunday, 80, 2)], {},
    BUILTIN_METRICS, undefined, 'player', board))), /2 more check-ins/);
  const wholeChurch = render(rows);
  assert.equal(visibleText(headlineValue(wholeChurch, 'Total Sunday Attendance')), '509');
  assert.doesNotMatch(wholeChurch, /Children’s Ministry Check-Ins/);

  const metrics = BUILTIN_METRICS.map((metric) => metric.id === 'children'
    ? { ...metric, boards: ['Whole Church'] } : metric);
  assert.doesNotMatch(checkIns(render(rows, {}, metrics, undefined, 'player', board)), /Reported attendance|fewer check-ins/);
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

test('Whole Church attendance and giving use just the placed components while ministry cards stay independent', () => {
  const overrides = {
    'first-service': {church: false, ministry: true},
    'total-sunday': {church: true, ministry: false},
    'offering-ytd': {church: true, ministry: false},
    'budget-ytd': {church: false, ministry: true},
  };
  const metrics = BUILTIN_METRICS.map(metric => overrides[metric.id] ?
    {...metric, scoreboardFeatures: overrides[metric.id]} : metric);
  const rows = [...attendance, row('offering-ytd', sunday, 900), row('budget-ytd', sunday, 1000)];
  const player = board => render(rows, {finance: true}, metrics, undefined, 'player', board);
  const church = player('whole church');
  assert.equal(headlineValue(church, 'Total Sunday Attendance'), '509');
  assert.doesNotMatch(church, /First Service Attendance|Budget YTD|Giving vs\. budget/);
  assert.equal(headlineValue(church, 'Offering YTD'), '$900');
  const worship = player('worship');
  assert.doesNotMatch(worship, /Total Sunday Attendance/);
  assert.equal(headlineValue(worship, 'First Service Attendance'), '200');
  const stewardship = player('stewardship');
  assert.doesNotMatch(stewardship, /Offering YTD|Giving vs\. budget/);
  assert.equal(headlineValue(stewardship, 'Budget YTD'), '$1,000');
});

test('an unfeatured measure can move independently onto either Player board without disturbing an additional tab', () => {
  const definition = {...findMetric('group-memberships'), featured: true, boards: ['Staff']};
  for (const ministry of [false, true]) {
    for (const church of [false, true]) {
      const metrics = [...BUILTIN_METRICS.filter(metric => metric.id !== definition.id),
        {...definition, scoreboardFeatures: {ministry, church}}];
      for (const [board, shown] of [['whole church', church], ['groups', ministry], ['staff', true]]) {
        const markup = render([], {}, metrics, undefined, 'player', board);
        assert.equal(markup.includes('<h3>Group Memberships</h3>'), shown, board);
      }
      assert.match(render([], {}, metrics, undefined, 'coach', 'groups'), /Group Memberships/);
    }
  }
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

test('the first ministry tabs keep Groups between Worship and Children’s Ministry', () => {
  const metric = {unit: 'count', cadence: 'weekly', featured: true};
  const names = ['Children’s Ministry', 'Custom', 'Groups', 'Worship', 'Whole Church'];
  const metrics = names.map((name, index) => ({...metric, id: 'test-' + index, name, ministry: name, boards: [name]}));
  const markup = render([], undefined, metrics);
  const ministry = markup.match(/aria-label="Ministry">(.*?)<\/div>/)?.[1];
  assert.ok(ministry);
  assert.deepEqual([...ministry.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, label]) => label), [
    'Whole Church', 'Worship', 'Groups', 'Children’s Ministry', 'Custom',
  ]);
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
    const dollars = (value) => value.toLocaleString('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 0});
    const giving = articleWith(markup, 'Giving vs. budget');
    assert.equal(headlineValue(giving, 'Giving vs. budget'), dollars(actual));
    if (actual !== budget) {
      assertNumberStatus(giving, (actual < budget ? '−' : '+') + dollars(Math.abs(actual - budget)), numberStatus);
    } else {
      assert.match(visibleText(giving), /On budget/);
      assert.doesNotMatch(giving, /data-score-status/);
    }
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
  assert.match(markup, /<option value="four-week" selected="">4-week average vs. last year<\/option>/);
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

test('attendance readings stay neutral while each signed change uses its own comparison', () => {
  const markup = render([
    ...attendance,
    row('first-service', '2026-11-22', 300),
    row('second-service', '2026-11-22', 231),
    row('children', '2026-11-22', 60),
    row('first-service', '2025-11-30', 100),
    row('second-service', '2025-11-30', 430),
    row('children', '2025-11-30', 109),
  ], undefined, undefined, 'week');
  for (const [name, value] of [
    ['Total Sunday Attendance', '509'],
    ['Combined Worship Attendance', '431'],
    ['Children’s Ministry Attendance', '78'],
    ['First Service Attendance', '200'],
    ['Second Service Attendance', '231'],
  ]) {
    assert.equal(headlineValue(markup, name), value);
  }
  assertNumberStatus(markup, '−100', 'bad');
  assertNumberStatus(markup, '+100', 'good');
  assertNumberStatus(markup, '+18', 'good');
  assert.match(visibleText(markup), /Flat vs\. prior Sunday/);
  assert.doesNotMatch(markup, /scoreboard-status-label|\bBad\b|<span[^>]*data-score-status[^>]*>Flat/);
});

test('weekly giving can beat the previous Sunday while trending below its selected average', () => {
  const observations = [
    row('offering', '2025-11-30', 20500), row('offering', '2026-11-08', 32000),
    row('offering', '2026-11-22', 16000), row('offering', sunday, 19000),
    ...['01-04', '01-11', '01-18', '01-25', '02-01', '02-08'].map((date) => row('offering', '2026-' + date, 0)),
  ];
  const yearly = articleWith(render(observations, undefined, undefined, 'year'), 'Weekly Giving');
  assert.equal(headlineValue(yearly, 'Weekly Giving'), '$19,000');
  assert.match(visibleText(yearly), /\+\$11,555\.56 vs\. 2026 avg\. \(\$7,444\.44\)/);
  assertNumberStatus(yearly, '−$1,500', 'bad');
  assert.match(visibleText(yearly), /−\$1,500 vs\. same week last year/);

  const monthly = articleWith(render(observations, undefined, undefined, 'month'), 'Weekly Giving');
  assert.equal(headlineValue(monthly, 'Weekly Giving'), '$19,000');
  assertNumberStatus(monthly, '−$3,333.33', 'bad');
  assertNumberStatus(monthly, '+$3,000', 'good');
  assert.match(visibleText(monthly), /−\$3,333\.33 vs\. Nov avg\. \(\$22,333\.33\).*\+\$3,000 vs\. prior Sunday.*−\$1,500 vs\. same week last year/);
  assert.match(monthly, /scoreboard-sr-only">, Above comparison range/);

  const weekly = articleWith(render(observations, undefined, undefined, 'week'), 'Weekly Giving');
  assert.equal(headlineValue(weekly, 'Weekly Giving'), '$19,000');
  assertNumberStatus(weekly, '+$3,000', 'good');
  assert.doesNotMatch(visibleText(weekly), /avg\./);
});

test('an unavailable selected benchmark leaves the headline neutral without borrowing a year-over-year status', () => {
  const observations = [row('offering', '2025-11-30', 250), row('offering', sunday, 150)];
  for (const baseline of [undefined, 'month', 'week']) {
    const card = articleWith(render(observations, undefined, undefined, baseline), 'Weekly Giving');
    assert.doesNotMatch(headlineValue(card, 'Weekly Giving'), /data-score-status/);
    assert.doesNotMatch(card, /scoreboard-status-label/);
    if (baseline) assertNumberStatus(card, '−$100', 'bad');
    else assert.doesNotMatch(card, /data-score-status/);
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

test('baptisms and YTD giving label the comparison for their signed deltas', () => {
  const markup = render([
    row('baptisms', '2025-11-27', 40), row('baptisms', friday, 53),
    row('offering-ytd', '2025-11-30', 700), row('offering-ytd', sunday, 900), row('budget-ytd', sunday, 1_000),
  ]);
  const baptisms = articleWith(markup, 'Baptisms YTD');
  assert.equal(headlineValue(baptisms, 'Baptisms YTD'), '53');
  assertNumberStatus(baptisms, '+13', 'good');
  const giving = articleWith(markup, 'Giving vs. budget');
  assert.equal(headlineValue(giving, 'Giving vs. budget'), '$900');
  assertNumberStatus(giving, '−$100', 'bad');
  assert.match(visibleText(giving), /−\$100 vs\. budget/);
  assert.match(visibleText(giving), /\+\$200 vs\. same time last year/);
});

test('weekly changes include both five-percent endpoints in the comparison band', () => {
  for (const [value, text, status] of [
    [94.99, '−$5.01', 'bad'], [95, '−$5', 'monitor'],
    [105, '+$5', 'monitor'], [105.01, '+$5.01', 'good'],
  ]) {
    const markup = render([row('offering', '2026-11-22', 100), row('offering', sunday, value)], undefined, undefined, 'week');
    assertNumberStatus(articleWith(markup, 'Weekly Giving'), text, status);
  }
});

test('Groups shows roster scope and only joins coverage dated with the displayed visits', () => {
  const metrics = BUILTIN_METRICS.filter(({boards}) => boards.includes('Groups')).map((metric) => ({
    ...metric, boards: ['Groups'],
  }));
  const observations = [
    row('group-members', '2026-11-01', 300), row('group-members', '2026-12-01', 397),
    row('groups-active', '2026-11-01', 16), row('groups-active', '2026-12-01', 27),
    row('group-attendance', '2026-11-28', 95), row('group-attendance', friday, 129),
    row('groups-meetings-reported', '2026-11-28', 8), row('groups-meetings-eligible', '2026-11-28', 13),
    row('groups-meetings-eligible', '2026-12-03', 13), row('groups-meetings-reported', friday, 10),
  ];
  const incomplete = articleWith(render(observations, undefined, metrics), 'Group Meeting Attendance');
  assert.doesNotMatch(visibleText(incomplete), /eligible meetings/i);
  const withCoverage = [...observations, row('groups-meetings-eligible', friday, 14)];
  const markup = render(withCoverage, undefined, metrics);
  const visits = articleWith(markup, 'Group Meeting Attendance');
  assert.equal(headlineValue(visits, 'Group Meeting Attendance'), '129');
  assert.match(visibleText(visits), /Week to date through Dec 4, 2026/);
  assert.match(visibleText(visits), /Records for 10 of 14 eligible meetings/);
  assert.match(visibleText(visits), /Recorded visits/);
  assert.match(visits, /<svg[^>]*role="img"/);
  assert.doesNotMatch(visits, /scoreboard-delta/);

  const withComparable = [...withCoverage, row('group-attendance', '2026-11-27', 90)];
  const comparable = articleWith(render(withComparable, undefined, metrics), 'Group Meeting Attendance');
  assert.doesNotMatch(comparable, /data-score-status/);
  assert.match(visibleText(comparable), /\+39 vs\. prior week/);
  assert.doesNotMatch(visibleText(comparable), /\+34 vs\. prior week/);
  const completeCoverage = [...withComparable,
    row('groups-meetings-reported', '2026-11-27', 8), row('groups-meetings-eligible', '2026-11-27', 8),
    row('groups-meetings-reported', friday, 14, 2),
  ];
  const complete = articleWith(render(completeCoverage, undefined, metrics), 'Group Meeting Attendance');
  assertNumberStatus(complete, '+39', 'good');
  assertNumberStatus(complete, '+19.5', 'good');

  const historical = renderToStaticMarkup(React.createElement(Scoreboard, {
    metrics, observations: withCoverage, selectedDate: '2026-11-28', access: {finance: true},
  }));
  const closedWeek = articleWith(historical, 'Group Meeting Attendance');
  assert.match(visibleText(closedWeek), /Week ended Nov 28, 2026/);
  assert.match(visibleText(closedWeek), /Records for 8 of 13 eligible meetings/);

  const roster = articleWith(markup, 'Unique Group Members');
  assert.equal(headlineValue(roster, 'Unique Group Members'), '397');
  assert.match(visibleText(roster), /Weekly snapshot/);
  assert.ok(visibleText(roster).includes(findMetric('group-members').description));
  assertNumberStatus(roster, '+97', 'good');
  const activeGroups = articleWith(markup, 'Active Groups');
  assert.match(visibleText(activeGroups), /\+11 vs\. prior month/);
  assert.doesNotMatch(activeGroups, /data-score-status/);
});

test('the open Groups week shows a dated prior Saturday and its coverage only while the current reading is missing', () => {
  const visits = 'Group Meeting Attendance';
  const metrics = BUILTIN_METRICS.filter(({ id }) =>
    ['group-attendance', 'groups-meetings-reported', 'groups-meetings-eligible'].includes(id));
  const earlier = [row('group-attendance', '2026-11-21', 88), row('group-attendance', '2026-11-27', 91)];
  const previous = [row('group-attendance', '2026-11-28', 0), row('groups-meetings-reported', '2026-11-28', 9),
    row('groups-meetings-eligible', '2026-11-28', 12)];
  const renderVisits = (observations, selectedDate = friday) => articleWith(renderToStaticMarkup(React.createElement(Scoreboard, {
    metrics, observations, selectedDate, today: friday, access: {},
  })), visits);

  const fallback = renderVisits([...earlier, ...previous]);
  assert.equal(headlineValue(fallback, visits), '0');
  assert.match(visibleText(fallback), /Latest completed week.*Week ended Nov 28, 2026.*Records for 9 of 12 eligible meetings/);

  const current = renderVisits([...earlier, ...previous, row('group-attendance', friday, 0)]);
  assert.equal(headlineValue(current, visits), '0');
  assert.match(visibleText(current), /Week to date through Dec 4, 2026/);
  assert.doesNotMatch(visibleText(current), /Latest completed week|Records for 9 of 12 eligible meetings/);

  const earlierRowsOnly = renderVisits(earlier);
  const historical = renderVisits(earlier, '2026-11-25');
  const future = renderVisits([...earlier, ...previous], '2026-12-05');
  for (const card of [earlierRowsOnly, historical, future]) {
    assert.match(headlineValue(card, visits), /aria-label="Not reported"/);
    assert.doesNotMatch(visibleText(card), /Latest completed week/);
  }
});

test('Groups roster headline does not compare population scopes that differ', () => {
  const member = findMetric('group-members');
  const markup = render([
    {...row('group-members', '2026-11-01', 900), scopeKey: 'another'},
    {...row('group-members', '2026-12-01', 397), scopeKey: 'selected'},
    {...row('group-members', '2025-12-01', 350), scopeKey: 'selected'},
  ], undefined, [member]);
  const roster = articleWith(markup, 'Unique Group Members');
  assert.match(visibleText(roster), /\+47 vs\. same month last year/);
  assert.doesNotMatch(visibleText(roster), /vs\. prior month/);
});

test('Coach shows raw reported values and the scope of the selected metric', () => {
  const groupMembers = {...findMetric('group-members'), boards: ['Groups']};
  const markup = render([
    row('group-members', '2026-11-01', 300), row('group-members', '2026-12-01', 397),
  ], undefined, [groupMembers], undefined, 'coach');
  assert.match(markup, /aria-pressed="true">Coach Mode<\/button>/);
  assert.match(markup, /<td>397<\/td>/);
  assert.match(markup, /<td>300<\/td>/);
  assert.match(markup, /<h2>Unique Group Members<\/h2><span>Weekly snapshot<\/span>/);
  assert.ok(visibleText(markup).includes(groupMembers.description));
  assert.doesNotMatch(markup, /data-score-status|scoreboard-delta|Compare weekly values with/);
});

test('the default colors a complete four-week trend and gives neutral context for a single Sunday', () => {
  const obs = ['2026-11-08','2026-11-15','2026-11-22','2026-11-29',
    '2025-11-09','2025-11-16','2025-11-23','2025-11-30'].map((date, i) =>
    row('offering', date, [120, 120, 120, 80, 100, 100, 100, 100][i]));
  const card = articleWith(render(obs), 'Weekly Giving');
  assertNumberStatus(card, '+$10', 'good');
  assert.match(card, /4-week average<\/span><b>\$110/);
  assert.match(visibleText(card), /−\$40 vs\. prior Sunday/);
  assert.doesNotMatch(card, /data-score-status="bad"/);
  const partial = articleWith(render(obs.slice(0, 7)), 'Weekly Giving');
  assert.match(visibleText(partial), /4\/4 recent Sundays reported · 3\/4 last year/);
  assert.doesNotMatch(partial, /data-score-status/);
});

test('Whole Church Coach Mode includes unfeatured measures and honors Stewardship access', () => {
  const metric = {id: 'unfeatured', name: 'New group hosts', ministry: 'Groups', boards: [], featured: false,
    cadence: 'weekly', unit: 'count'};
  const metrics = [...BUILTIN_METRICS, metric];
  assert.doesNotMatch(render([], {finance: false}, metrics), /New group hosts/);
  const coach = render([], {finance: false}, metrics, undefined, 'coach');
  assert.match(coach, /New group hosts/);
  assert.doesNotMatch(coach, /Weekly Giving/);
  const featured = {...metric, scoreboardFeatures: {ministry: false, church: true}};
  assert.match(render([], {finance: false}, [...BUILTIN_METRICS, featured]), /New group hosts/);
});

test('attendance trend uses recent reporting Sundays and connects only recorded values', () => {
  const rows = [
    ['2025-11-30', 400], ['2026-09-06', 415], ['2026-09-13', 420],
    ['2026-11-08', 450], ['2026-11-29', 467], ['2026-12-06', 475], ['2027-01-03', 480],
  ].map(([date, value]) => row('archived-sunday', date, value));
  function chart(date) {
    const markup = renderToStaticMarkup(React.createElement(Scoreboard, {
      metrics: BUILTIN_METRICS, observations: rows, selectedDate: date, access: {finance: true},
    }));
    return markup.match(/<h3>Attendance trend<\/h3>([\s\S]*?)<\/figure>/)?.[1];
  }
  const plotted = chart(friday);
  assert.ok(plotted);
  const path = plotted.match(/<path d="([^"]+)" class="scoreboard-trend-line"/)[1];
  assert.deepEqual(path.match(/[ML]/g), ['M', 'L', 'L']);
  assert.match(plotted, /Sep 13, 2026/);
  assert.match(plotted, /Nov 29, 2026/);
  assert.doesNotMatch(plotted, /2025|Sep 6, 2026|Dec 6, 2026/);
  assert.equal((plotted.match(/class="scoreboard-trend-point"/g) || []).length, 3);
  const newYear = chart('2027-01-04');
  assert.match(newYear, /Dec 6, 2026/);
  assert.match(newYear, /Jan 3, 2027/);
  assert.doesNotMatch(newYear, /Sep 13, 2026/);
});

test('Students keeps Sunday and Wednesday readings distinct and respects the selected cutoff', () => {
  const rows = [...attendance, row('students-sunday', sunday, 8), row('students-wednesday', '2026-12-02', 19),
    row('students-wednesday', sunday, 999), row('students-sunday', '2026-12-02', 123)];
  const series = buildReportingSeries(BUILTIN_METRICS, rows);
  assert.equal(currentReading(findMetric('students-wednesday'), series, '2026-12-01'), undefined);
  assert.equal(currentReading(findMetric('students-wednesday'), series, friday).date, '2026-12-02');
  assert.equal(currentReading(findMetric('students-sunday'), series, friday).value, 8);
  const students = render(rows, {}, BUILTIN_METRICS, 'month', 'player', 'students');
  assert.match(students, /Planning Center Check-Ins/);
  assert.match(students, /vs. Dec avg./);
  assert.equal(visibleText(headlineValue(students, 'Sunday Student Check-Ins')), '8');
  assert.equal(visibleText(headlineValue(students, 'Wednesday Student Check-Ins')), '19');
  assert.doesNotMatch(students, /999|>123</);
  const whole = render(rows);
  assert.equal(visibleText(headlineValue(whole, 'Total Sunday Attendance')), '509');
  assert.doesNotMatch(whole, /Wednesday Student Check-Ins/);
});

test('notes and special services respect the reporting cutoff and Stewardship access', () => {
  const observations = [
    {...row('first-service', sunday, 0), note: 'Closed <early>', special: true},
    ...attendance.slice(1),
    {...row('offering', sunday, 0), note: 'Private offering context'},
  ];
  const service = {id: 'a', date: '2026-12-02', name: 'CSM Worship Night', time: '18:30', attendance: 92, note: 'Joint service'};
  const services = [service, {...service, id: 'b', date: '2026-12-05', name: 'After cutoff'},
    {...service, id: 'c', date: '2026-11-28', name: 'Last week'}];
  const board = (finance) => renderToStaticMarkup(React.createElement(Scoreboard, {
    metrics: BUILTIN_METRICS, observations, services, selectedDate: friday, access: {finance},
  }));
  const basic = board(false);
  assert.match(basic, /Special service</);
  assert.match(basic, /Closed &lt;early&gt;/);
  assert.match(basic, /CSM Worship Night/);
  assert.doesNotMatch(basic, /After cutoff|Last week|Private offering context/);
  assert.match(board(true), /Private offering context/);
  assert.equal(visibleText(headlineValue(basic, 'Total Sunday Attendance')), '309');
});

test('volunteer cards pair only matching child or student check-ins and stay out of Sunday totals', () => {
  const rows = [...attendance, row('children-check-ins', sunday, 64), row('children-volunteers', sunday, 16),
    row('students-sunday', sunday, 21), row('students-sunday-volunteers', sunday, 3),
    row('students-wednesday', '2026-12-02', 30), row('students-wednesday-volunteers', '2026-12-02', 5),
    row('students-wednesday-volunteers', sunday, 500), row('children-volunteers', '2026-12-02', 999)];
  const ministry = (id) => render(rows, {}, BUILTIN_METRICS, 'week', 'player', id);
  const kids = ministry("children's ministry");
  const students = ministry('students');
  const childrenCard = articleWith(kids, 'Children’s Volunteer Check-Ins');
  assert.equal(visibleText(headlineValue(kids, 'Children’s Volunteer Check-Ins')), '16');
  assert.match(visibleText(childrenCard), /4 child check-ins per volunteer check-in/);
  assert.match(visibleText(childrenCard), /Volunteer check-in trend/);
  assert.match(visibleText(articleWith(kids, 'Children’s Ministry Check-Ins')), /14 fewer check-ins/);
  assert.doesNotMatch(kids, /Wednesday Volunteer Check-Ins/);
  assert.equal(visibleText(headlineValue(students, 'Sunday Volunteer Check-Ins')), '3');
  assert.equal(visibleText(headlineValue(students, 'Wednesday Volunteer Check-Ins')), '5');
  assert.match(visibleText(articleWith(students, 'Sunday Volunteer Check-Ins')), /7 student check-ins per volunteer check-in/);
  assert.match(visibleText(articleWith(students, 'Wednesday Volunteer Check-Ins')), /6 student check-ins per volunteer check-in/);
  assert.doesNotMatch(students, /Children’s Volunteer Check-Ins/);
  assert.equal(visibleText(headlineValue(render(rows), 'Total Sunday Attendance')), '509');
  assert.doesNotMatch(render(rows), /Volunteer Check-Ins/);
});

test('volunteer ratios stay blank across dates, absent or hidden measures, and zero volunteers', () => {
  const volunteers = row('students-wednesday-volunteers', '2026-12-02', 2);
  const attendees = row('students-wednesday', '2026-12-02', 30);
  function card(rows, metrics = BUILTIN_METRICS) {
    return articleWith(render(rows, {}, metrics, 'week', 'player', 'students'), 'Wednesday Volunteer Check-Ins');
  }
  assert.doesNotMatch(card([volunteers, {...attendees, date: '2026-11-25'}]), /per volunteer check-in/);
  const scoped = {...volunteers, attendanceScopeKey: 'event-A'};
  assert.doesNotMatch(card([scoped, {...attendees, scopeKey: 'event-B'}]), /per volunteer check-in/);
  assert.match(visibleText(card([scoped, {...attendees, scopeKey: 'event-A'}])), /15 student check-ins per volunteer check-in/);
  assert.doesNotMatch(card([attendees, {...volunteers, value: 0}]), /per volunteer check-in|Infinity/);
  assert.doesNotMatch(card([volunteers, attendees], BUILTIN_METRICS.map((metric) =>
    metric.id === attendees.metricId ? {...metric, featured: false} : metric)), /per volunteer check-in/);
  assert.match(visibleText(card([attendees])), /Not reported/);
  assert.match(visibleText(card([volunteers, {...attendees, value: 0}])), /0 student check-ins per volunteer check-in/);
});
