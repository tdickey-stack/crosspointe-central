import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BUILTIN_METRICS } from '../functions/reporting/model.js';
import { reportingHistoryWeeks } from '../src/reporting/history.mjs';

function saved(metricId, date, value, source = 'Planning Center Groups') {
  return { metricId, date, value, source, revision: 3 };
}

function loadComponent(name) {
  globalThis.location = new URL('file:///reporting-preview.html');
  const { outputFiles } = buildSync({
    entryPoints: [`src/reporting/${name}.jsx`],
    bundle: true, format: 'cjs', platform: 'node', external: ['react'], write: false,
  });
  const component = { exports: {} };
  new Function('require', 'module', 'exports', outputFiles[0].text)(
    createRequire(import.meta.url), component, component.exports,
  );
  return component.exports.default;
}

test('weekly history keeps separate report dates, real zero values and empty weeks across New Year', () => {
  const observations = [
    saved('group-attendance', '2025-12-20', 31),
    saved('group-attendance', '2025-12-30', 0),
    saved('group-attendance', '2026-01-02', 14),
    saved('group-attendance', '2026-01-03', 77),
    saved('children', '2025-12-28', 22),
  ];
  const weeks = reportingHistoryWeeks(BUILTIN_METRICS, observations, '2026-01-02', 'Groups');
  assert.deepEqual(weeks.map(({ start, cutoff }) => [start, cutoff]), [
    ['2025-12-28', '2026-01-02'],
    ['2025-12-21', '2025-12-27'],
    ['2025-12-14', '2025-12-20'],
    ['2025-12-07', '2025-12-13'],
  ]);
  assert.deepEqual(weeks[0].dates.map(({ date, rows }) => [date, rows[0].row.value]), [
    ['2026-01-02', 14], ['2025-12-30', 0],
  ]);
  assert.deepEqual(weeks[1].dates, []);
  assert.equal(weeks[2].dates[0].rows[0].row.value, 31);
});

test('history remains available at the earliest date and stops at the latest date', () => {
  const earliest = reportingHistoryWeeks(BUILTIN_METRICS,
    [saved('group-attendance', '1000-01-01', 7)], '1000-01-01', 'Groups');
  assert.equal(earliest.length, 1);
  assert.equal(earliest[0].cutoff, '1000-01-01');
  assert.equal(earliest[0].dates[0].rows[0].row.value, 7);

  const latest = reportingHistoryWeeks(BUILTIN_METRICS,
    [saved('group-attendance', '9999-12-31', 8)], '9999-12-31', 'Groups');
  assert.equal(latest[0].end, '9999-12-31');
  assert.equal(latest[0].cutoff, '9999-12-31');
  assert.equal(latest[0].dates[0].rows[0].row.value, 8);
});

test('weekly history displays exact dates, sources and permission-aware correction actions', () => {
  const History = loadComponent('WeeklyHistory');
  const props = {
    metrics: BUILTIN_METRICS,
    observations: [
      saved('first-service', '2026-11-22', 207, 'Excel archive'),
      saved('combined-worship', '2026-11-22', 424, 'Calculated'),
      saved('offering', '2026-11-22', 17400, 'Don’s report'),
    ],
    selectedDate: '2026-11-25', selectedGroup: 'Sunday attendance', ready: true,
    onCorrect() {}, onOpenScoreboard() {},
  };
  const render = (access, other = {}) => renderToStaticMarkup(React.createElement(History, { ...props, access, ...other }));
  const readOnly = render({ scoreboardView: true });
  assert.match(readOnly, /<time dateTime="2026-11-22">Nov 22, 2026<\/time>/i);
  assert.match(readOnly, /First Service Attendance<\/span><strong>207<\/strong><small>Excel archive/);
  assert.match(readOnly, /Combined Worship Attendance<\/span><strong>424<\/strong><small>Calculated/);
  assert.match(readOnly, /No figures saved for this week/);
  assert.match(readOnly, /View scoreboard/);
  assert.doesNotMatch(readOnly, /Correct |17,400/);

  const editor = render({ edit: true });
  assert.match(editor, /Correct First Service Attendance dated Nov 22, 2026/);
  assert.doesNotMatch(editor, /Correct Combined Worship Attendance|View scoreboard/);

  const stewardship = { selectedGroup: 'Stewardship' };
  const finance = render({ edit: true, finance: true }, stewardship);
  assert.match(finance, /\$17,400\.00<\/strong><small>Don’s report/);
  assert.doesNotMatch(finance, /Correct Weekly Giving/);
  assert.match(render({ edit: true, finance: true, financeEdit: true }, stewardship),
    /Correct Weekly Giving dated Nov 22, 2026/);
  assert.doesNotMatch(render({ edit: true, finance: false, financeEdit: true }, stewardship),
    /Weekly Giving|17,400|Don’s report/);
  assert.doesNotMatch(render({ edit: true, financeEdit: true }, stewardship), /Weekly Giving|17,400|Don’s report/);
  assert.doesNotMatch(render({ edit: true }, { ready: false }), /No figures saved|Excel archive/);
});

test('normal entry shows the prior-year Sunday value and links to its original date', () => {
  const Reporting = loadComponent('Reporting');
  const attendance = saved('first-service', '2025-12-28', 202, 'Excel archive');
  const markup = renderToStaticMarkup(React.createElement(Reporting, {
    metrics: BUILTIN_METRICS,
    selectedDate: '2026-01-02', loadedYear: '2026', ready: true,
    observations: [], historyObservations: [attendance], access: { edit: true, finance: false }, onDateChange() {},
  }));
  assert.match(markup, /2025-12-28 · Weekly/);
  assert.match(markup, /<strong>202<\/strong><small>Excel archive/);
  assert.match(markup, /Go to entry date for First Service Attendance, 2025-12-28/);
  assert.doesNotMatch(markup, /<input|<option>Stewardship/);
});
