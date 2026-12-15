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

test('attendance history shows a missing counterpart and compares exact Sundays including a prior-year zero', () => {
  const History = loadComponent('WeeklyHistory');
  const observations = [
    saved('children', '2025-12-28', 24, 'Reported attendance'),
    saved('children-check-ins', '2025-12-28', 0, 'Planning Center Check-Ins'),
    saved('children-check-ins', '2025-12-21', 15, 'Planning Center Check-Ins'),
    saved('children', '2025-12-14', 17, 'Reported attendance'),
    saved('children-check-ins', '2026-01-04', 57, 'Planning Center Check-Ins'),
  ];
  const render = (access) => renderToStaticMarkup(React.createElement(History, {
    metrics: BUILTIN_METRICS, observations, selectedDate: '2026-01-02',
    selectedGroup: 'Sunday attendance', ready: true, access, onCorrect() {},
  }));
  const markup = render({ edit: true });
  assert.match(markup, /Dec 28, 2025<\/time><span>Children’s attendance · 24 fewer check-ins/);
  assert.match(markup, /<strong>0<\/strong><small>Planning Center Check-Ins/);
  assert.match(markup, /Children’s Ministry Attendance<small>Includes adults serving<\/small><\/span><small>Not reported/);
  assert.match(markup, /Children’s Ministry Check-Ins<small>Children only<\/small><\/span><small>Not reported/);
  assert.match(markup, /Correct Children’s Ministry Check-Ins dated Dec 28, 2025/);
  assert.doesNotMatch(markup, /Correct Children’s Ministry Attendance dated Dec 21|Jan 4, 2026/);
  assert.doesNotMatch(render({}), /Correct Children/);
});

test('automatic measures use the latest in-period reading and offer a correction only for a saved value', () => {
  const Reporting = loadComponent('Reporting');
  const metrics = BUILTIN_METRICS.filter(({ id }) => ['group-members', 'group-attendance', 'groups-active', 'groups-active-adults-90d'].includes(id));
  const observations = [
    saved('group-members', '2026-11-30', 209),
    saved('group-members', '2026-12-07', 0),
    saved('group-members', '2026-12-14', 251),
    saved('group-attendance', '2026-12-05', 111),
  ];
  const markup = renderToStaticMarkup(React.createElement(Reporting, {
    metrics, observations, selectedDate: '2026-12-11', loadedYear: '2026', ready: true,
    access: { edit: true }, onDateChange() {},
  }));
  assert.match(markup, /2026-12-07 · Weekly snapshot<\/small><small>Automatic · Planning Center Groups/);
  assert.match(markup, /<strong>0<\/strong>/);
  assert.match(markup, /Correct Unique Group Members, 2026-12-07/);
  assert.match(markup, /Awaiting collection/);
  assert.match(markup, /<input[^>]*aria-label="Active Adults in Pointe Groups"/);
  assert.doesNotMatch(markup, /<input[^>]*aria-label="(Unique Group Members|Group Meeting Attendance|Active Groups)"|\b209\b|\b251\b|\b111\b/);
});

test('pausing a Planning Center workflow makes its figures available for normal entry', () => {
  const Reporting = loadComponent('Reporting');
  const workflow = { id: 'custom-workflow', name: 'First Visit Follow-Up', ministry: 'Connections',
    cadence: 'weekly', unit: 'count', boards: [], featured: false };
  const render = (enabled) => renderToStaticMarkup(React.createElement(Reporting, {
    metrics: [{ ...workflow, workflowTracking: { enabled } }], observations: [], selectedDate: '2026-12-11',
    loadedYear: '2026', ready: true, access: { edit: true }, onDateChange() {},
  }));
  assert.match(render(true), /Automatic · Planning Center People/);
  assert.doesNotMatch(render(true), /<input|Save entries/);
  assert.match(render(false), /<input[^>]*aria-label="First Visit Follow-Up"/);
});

test('Students uses separate service dates across New Year and hides later readings', () => {
  const Reporting = loadComponent('Reporting');
  const metrics = BUILTIN_METRICS.filter(({ ministry }) => ministry === 'Students');
  const observations = [saved('students-sunday', '2024-12-29', 8, 'Planning Center Check-Ins'),
    saved('students-wednesday', '2025-01-01', 21, 'Planning Center Check-Ins')];
  const render = (selectedDate) => renderToStaticMarkup(React.createElement(Reporting, {
    metrics, observations, selectedDate, loadedYear: selectedDate.slice(0, 4), ready: true,
    access: { edit: true }, onDateChange() {},
  }));
  const before = render('2024-12-31');
  assert.match(before, /2025-01-01 · Weekly/);
  assert.match(before, /Awaiting collection/);
  assert.doesNotMatch(before, /Correct Wednesday|>21</);
  const after = render('2025-01-02');
  assert.match(after, /Correct Sunday Student Check-Ins, 2024-12-29/);
  assert.match(after, /Correct Wednesday Student Check-Ins, 2025-01-01/);
  assert.doesNotMatch(after, /<input|Save entries/);
});

test('history includes notes, flags and extra services once through the exact cutoff', () => {
  const History = loadComponent('WeeklyHistory');
  const service = { id: 'eve', date: '2026-12-24', name: 'Christmas Eve', time: '18:30', attendance: 0, note: 'Storm' };
  const render = (selectedGroup) => renderToStaticMarkup(React.createElement(History, {
    metrics: BUILTIN_METRICS, selectedDate: '2026-12-24', selectedGroup, ready: true, access: {},
    observations: [{ ...saved('first-service', '2026-12-20', 50), note: 'Christmas program', special: true }],
    services: [service, { ...service, id: 'next', date: '2026-12-25', name: 'Tomorrow' }],
  }));
  const history = render('Sunday attendance');
  assert.equal(history.match(/Christmas Eve/g).length, 1);
  assert.match(history, /Special service<\/span><span>Christmas program/);
  assert.match(history, /Storm/);
  assert.doesNotMatch(history, /Tomorrow/);
  assert.doesNotMatch(render('Students'), /Storm|Christmas/);
});

test('volunteer readings follow the ministry, weekday and cutoff of the corresponding session', () => {
  const History = loadComponent('WeeklyHistory');
  const observations = [
    saved('children-volunteers', '2026-11-29', 14, 'Planning Center Check-Ins'),
    saved('students-sunday-volunteers', '2026-11-29', 3, 'Planning Center Check-Ins'),
    saved('students-wednesday-volunteers', '2026-12-02', 0, 'Planning Center Check-Ins'),
  ];
  const render = (selectedGroup, selectedDate = '2026-12-03') => renderToStaticMarkup(React.createElement(History, {
    metrics: BUILTIN_METRICS, observations, selectedDate, selectedGroup, ready: true, access: {edit: true}, onCorrect() {},
  }));
  assert.match(render('Sunday attendance'), /Correct Children’s Volunteer Check-Ins dated Nov 29, 2026/);
  assert.doesNotMatch(render('Sunday attendance'), /Sunday Volunteer Check-Ins|Wednesday Volunteer Check-Ins/);
  assert.match(render('Students'), /Correct Sunday Volunteer Check-Ins dated Nov 29, 2026/);
  assert.match(render('Students'), /Wednesday Volunteer Check-Ins<\/span><strong>0<\/strong>/);
  assert.doesNotMatch(render('Students', '2026-12-01'), /Wednesday Volunteer Check-Ins|Children’s Volunteer Check-Ins/);
});
