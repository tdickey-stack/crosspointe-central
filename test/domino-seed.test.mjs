import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED } from '../functions/domino/seed.js';

test('seed preserves the annual calendar and its structured ranges', () => {
  assert.equal(SEED.year, 2027);
  assert.equal(SEED.entries.length, 28);
  assert.equal(SEED.entries.filter((entry) => entry.kind === 'domino').length, 9);
  assert.equal(SEED.entries.filter((entry) => entry.kind === 'key').length, 16);
  assert.equal(SEED.entries.filter((entry) => entry.kind === 'admin').length, 2);
  assert.equal(SEED.entries.filter((entry) => entry.kind === 'note').length, 1);
  assert.equal(SEED.schedule.length, 100);
  const entries = new Map(SEED.entries.map((entry) => [entry.id, entry]));
  assert.equal(entries.size, SEED.entries.length);
  assert.equal(new Set(SEED.schedule.map((row) => row.id)).size, SEED.schedule.length);
  const date = /^(?:\d{4}-\d{2}-\d{2})?$/;
  for (const entry of SEED.entries) {
    for (const field of ['id', 'kind', 'title', 'start', 'end', 'notes', 'parentId'])
      assert.equal(typeof entry[field], 'string');
    assert.match(entry.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.match(entry.start, date);
    assert.match(entry.end, date);
    if (entry.kind === 'domino') assert.equal(entry.parentId, '');
    else assert.equal(entries.get(entry.parentId)?.kind, 'domino');
    if (entry.end) assert.ok(entry.end >= entry.start);
  }
  for (const row of SEED.schedule) {
    for (const field of ['id', 'event', 'title', 'start', 'end', 'entryId'])
      assert.equal(typeof row[field], 'string');
    assert.match(row.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.match(row.start, date);
    assert.match(row.end, date);
    if (row.end) assert.ok(row.end >= row.start);
    if (row.entryId) {
      const entry = entries.get(row.entryId);
      assert.ok(entry, row.id);
      assert.equal(row.start, entry.start, row.id);
      assert.equal(row.end, entry.end, row.id);
      assert.doesNotMatch(row.title, /planning|preparation|recovery|mobilization|coordination/i);
    }
  }
  assert.equal(SEED.schedule.filter((row) => row.entryId).length, 25);
  assert.deepEqual(
    [
      entries.get('foundations-cycle-1').end,
      entries.get('camps').end,
      entries.get('missions-month').end,
      entries.get('christmas').end,
    ],
    ['2027-03-23', '2027-06-08', '2027-11-30', '2027-12-25'],
  );
  assert.equal(entries.get('missions-fundraisers-note').start, '');
  assert.equal(SEED.schedule.find((row) => row.title === 'Easter Weekend').entryId, 'easter');
  assert.equal(
    SEED.schedule.find((row) => row.event === 'Easter' && row.title === 'Planning meeting 1').entryId,
    '',
  );
  assert.equal(SEED.schedule[0].start, '2026-11-17');
  assert.equal(SEED.schedule.at(-1).end, '2028-01-01');
});
