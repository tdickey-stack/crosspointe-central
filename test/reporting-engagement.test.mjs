import assert from 'node:assert/strict';
import test from 'node:test';
import { ministryReadings, planReport, retention, sum } from '../src/reporting/engagement.mjs';

const reports = [
  { through: '2026-05-01', cohorts: [{ scope: 'children', date: '2025-12-31', first: 4, d30: 2, d60: 3, d90: 3 }], crossover: [] },
  { through: '2026-05-01', cohorts: [{ scope: 'children', date: '2026-01-10', first: 10, d30: 5, d60: 7, d90: 8 }], crossover: [],
    attendance: [{ scope: 'children', date: '2026-02-08' }] },
];

test('January return rates include December, suppress open windows and honor the selected cutoff', () => {
  const jan = ministryReadings(reports, '2026-01-30', 'children');
  assert.equal(sum(jan.ytd, 'first'), 10);
  assert.equal(retention(jan.recent, jan.through, 30).total, 4);
  assert.equal(retention(jan.recent, jan.through, 60).total, 0);
  assert.equal(jan.weekReported, false);
  const feb = ministryReadings(reports, '2026-02-09', 'children');
  assert.equal(feb.weekReported, true);
  assert.equal(sum(feb.first, 'first'), 0);
  assert.equal(retention(feb.recent, feb.through, 30).total, 14);
  assert.equal(retention(feb.recent, feb.through, 30).returned, 7);
  assert.equal(retention(feb.recent, feb.through, 90).total, 0);
  assert.equal(retention(feb.months.get('2025-12'), feb.through, 30).total, 4);
});

test('selects only the latest available Plan A Visit snapshot by the cutoff', () => {
  const plans = ['2026-02-01','2026-02-05','2026-02-08'].map((date) => ({ date, plans: [] }));
  assert.equal(planReport(plans, '2026-02-06').date, '2026-02-05');
  assert.equal(planReport(plans, '2025-12-31'), undefined);
});
