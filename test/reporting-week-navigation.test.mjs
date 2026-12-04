import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FIRST_REPORTING_DATE,
  LAST_REPORTING_DATE,
  reportingWeekEnd,
  reportingWeekNavigation,
  shiftReportingDays,
} from '../src/reporting/weeks.mjs';

test('week navigation crosses January and opens completed weeks on Saturday', () => {
  const today = '2026-01-07';
  assert.deepEqual(reportingWeekNavigation('2025-12-31', today), {
    start: '2025-12-28', end: '2026-01-03', previous: '2025-12-27', next: today,
  });
  assert.deepEqual(reportingWeekNavigation(today, today), {
    start: '2026-01-04', end: '2026-01-10', previous: '2026-01-03', next: null,
  });
  assert.equal(reportingWeekEnd('2025-12-28', today), '2026-01-03');
  assert.equal(reportingWeekEnd('2026-01-04', today), today);
});

test('a precise day earlier in the current week has the same available weeks as today', () => {
  const today = '2026-07-03';
  assert.deepEqual(reportingWeekNavigation('2026-06-29', today), {
    start: '2026-06-28', end: '2026-07-04', previous: '2026-06-27', next: null,
  });
  assert.equal(reportingWeekNavigation('2026-06-27', today).next, today);
});

test('a future exact date can move back one week at a time before reaching today', () => {
  const today = '2026-07-03';
  assert.deepEqual(reportingWeekNavigation('2026-07-14', today), {
    start: '2026-07-12', end: '2026-07-18', previous: '2026-07-11', next: null,
  });
  assert.deepEqual(reportingWeekNavigation('2026-07-11', today), {
    start: '2026-07-05', end: '2026-07-11', previous: today, next: null,
  });
});

test('date arithmetic preserves weekdays across daylight saving changes and leap day', () => {
  assert.equal(shiftReportingDays('2026-03-07', 2), '2026-03-09');
  assert.equal(shiftReportingDays('2026-11-02', -2), '2026-10-31');
  assert.equal(shiftReportingDays('2024-03-01', -1), '2024-02-29');
  assert.equal(reportingWeekEnd('2024-02-29', '2024-03-06'), '2024-03-02');
  assert.equal(reportingWeekNavigation('2024-03-02', '2024-03-13').next, '2024-03-09');
  assert.equal(reportingWeekNavigation('2026-11-01', '2026-11-13').previous, '2026-10-31');
});

test('week navigation stops at the supported date limits', () => {
  assert.equal(reportingWeekNavigation(FIRST_REPORTING_DATE, '2026-12-04').previous, null);
  assert.equal(reportingWeekNavigation(LAST_REPORTING_DATE, LAST_REPORTING_DATE).next, null);
  assert.equal(reportingWeekEnd(LAST_REPORTING_DATE, LAST_REPORTING_DATE), LAST_REPORTING_DATE);
});

test('the week controls expose the date range and exact-date input on the current week', () => {
  const { outputFiles } = buildSync({
    entryPoints: ['src/reporting/WeekNavigator.jsx'],
    bundle: true, format: 'cjs', platform: 'node', external: ['react'],
    loader: { '.css': 'empty' }, write: false,
  });
  const component = { exports: {} };
  new Function('require', 'module', 'exports', outputFiles[0].text)(
    createRequire(import.meta.url), component, component.exports,
  );
  const render = (date) => renderToStaticMarkup(React.createElement(component.exports.default, {
    selectedDate: date, today: '2026-01-02', onDateChange() {},
  }));
  const earlier = render('2025-12-31');
  assert.match(earlier, /<time dateTime="2025-12-28">Sun, Dec 28, 2025<\/time> – <time dateTime="2026-01-03">Sat, Jan 3, 2026<\/time>/);
  assert.match(earlier, /<button type="button">Previous week<\/button>/);
  assert.match(earlier, /<button type="button" disabled="">Next week<\/button>/);
  assert.match(earlier, /<button type="button" class="rp-week-current">This week<\/button>/);
  assert.match(earlier, /<label[^>]*><span[^>]*>As of date<\/span><input type="date"[^>]*value="2025-12-31"\//);
  assert.match(render('2026-01-02'), /<button type="button" class="rp-week-current" disabled="">This week<\/button>/);
});
