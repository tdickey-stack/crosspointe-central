import test from 'node:test';
import assert from 'node:assert/strict';
import { readWorkspaceRoute, workspaceUrl, yearsToLoad } from '../src/reporting/workspace-route.mjs';

const today = '2026-12-04';

test('dated routes survive a reload and identify both workspaces independently', () => {
  for (const [standalone, address] of [
    [false, 'https://central.example/scoreboard?preview=1'],
    [true, 'file:///preview.html?preview=1'],
  ]) {
    const initial = new URL(address);
    const previous = { page: 'reporting', date: '2026-11-28' };
    const current = { page: 'scoreboard', date: today };
    const report = workspaceUrl(initial, previous, standalone);
    const board = workspaceUrl(report, current, standalone);
    assert.deepEqual(readWorkspaceRoute(initial, standalone, today), current);
    assert.deepEqual(readWorkspaceRoute(board, standalone, today), current);
    assert.deepEqual(readWorkspaceRoute(report, standalone, today), previous);
    assert.equal(report.searchParams.get('preview'), '1');
    if (standalone) {
      assert.equal(report.pathname, '/preview.html');
      assert.equal(report.hash, '#reporting?date=2026-11-28');
    } else {
      assert.equal(report.pathname, '/reporting');
      assert.equal(report.searchParams.get('date'), '2026-11-28');
    }
  }
});

test('existing links, exact dates and invalid dates have predictable cutoffs', () => {
  const route = (url, standalone) => readWorkspaceRoute(new URL(url), standalone, today);
  assert.deepEqual(route('file:///score.html#reporting', true), { page: 'reporting', date: today });
  assert.equal(route('file:///score.html?date=2024-02-29#reporting', true).date, '2024-02-29');
  assert.equal(route('file:///score.html?date=2024-02-29#reporting?date=2023-02-29', true).date, today);
  assert.deepEqual(route('https://central.example/reporting/?date=2027-01-01', false),
    { page: 'reporting', date: '2027-01-01' });
  assert.deepEqual(route('https://central.example/reporting/history?date=2026-11-21', false),
    { page: 'reporting', date: '2026-11-21' });
  assert.equal(route('https://central.example/scoreboard?date=oops', false).date, today);
});

test('Reporting loads the years needed for four weeks and Scoreboard also gets comparison history', () => {
  assert.deepEqual(yearsToLoad('reporting', '2026-01-01'), ['2026', '2025']);
  assert.deepEqual(yearsToLoad('reporting', '2026-01-24'), ['2026', '2025']);
  assert.deepEqual(yearsToLoad('reporting', '2026-01-25'), ['2026', '2025']);
  assert.deepEqual(yearsToLoad('reporting', '2024-02-29'), ['2024', '2023']);
  assert.deepEqual(yearsToLoad('scoreboard', '2026-01-01'), ['2026', '2025', '2024']);
  assert.deepEqual(yearsToLoad('scoreboard', '2026-12-04'), ['2026', '2025']);
  assert.deepEqual(yearsToLoad('scoreboard', '1000-01-01'), ['1000']);
  assert.deepEqual(yearsToLoad('reporting', '1000-01-01'), ['1000']);
  assert.deepEqual(yearsToLoad('reporting', '2030-03-02', '2026-01-12'), ['2030', '2029', '2025']);
  assert.deepEqual(yearsToLoad('scoreboard', '2030-03-02', '2026-12-04'), ['2030', '2029', '2026', '2025']);
});
