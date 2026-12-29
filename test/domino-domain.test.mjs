import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCalendar } from '../functions/domino/calendar.js';
import { createDemoEvents } from '../src/annual-planner/seed-data.js';
import { dateKey } from '../src/annual-planner/domain.js';
import { SEED } from '../functions/domino/seed.js';
import {
  annualCandidates,
  blank,
  changeEntry,
  copyCalendar,
  dominoes,
  focusFor,
  fromAnnual,
  keysForNewDomino,
  openingYear,
  rescheduleMoves,
} from '../src/domino/domain.js';

const find = (calendar, id) => calendar.entries.find((e) => e.id === id);

test('editors reopen saved drafts, including draft-only years, while direct year links win', () => {
  const years = {
    2027: { year: 2027, published: SEED, draft: blank(2027) },
    2028: { year: 2028, published: blank(2028) },
    2029: { year: 2029, draft: blank(2029) },
    2030: { year: 2030, draft: null, published: null },
  };
  const editor = { canEdit: true, lastDraft: 2029 };
  assert.equal(openingYear(years, 2027, editor), 2029);
  assert.equal(openingYear(years, 2027, { ...editor, requested: 2027 }), 2027);
  assert.equal(openingYear(years, 2027, { ...editor, requested: 2028 }), 2028);
  assert.equal(openingYear(years, 2027, { ...editor, requested: 2030 }), 2029);
  assert.equal(openingYear(years, 2027, { ...editor, lastDraft: 2030 }), 2027);
  assert.equal(openingYear(years, 2028, { canEdit: true }), 2029);
  assert.equal(openingYear(years, 2031, { canEdit: true }), 2029);
  assert.equal(openingYear(years, 2028, { lastDraft: 2027, requested: 2029 }), 2028);
  assert.equal(openingYear({ 2027: { year: 2027, published: SEED } }, 2028, editor), 2027);
});

test('promoting a key date is a move, preserving its identity, range, notes and schedule link', () => {
  const key = find(SEED, 'leader-training-cycle-1');
  const moved = { ...key, kind: 'domino', parentId: '', start: '2027-01-21', notes: 'Food at 6' };
  const calendar = changeEntry(SEED, moved);
  assert.equal(calendar.entries.length, SEED.entries.length);
  assert.deepEqual(dominoes(calendar)[0], moved);
  assert.equal(calendar.schedule.find((row) => row.entryId === moved.id).start, moved.start);
  assert.equal(key.start, '2027-01-27');
  assert.equal(focusFor(calendar, '2027-01-20').days, 1);
  assert.equal(find(calendar, 'find-leaders-cycle-1').parentId, moved.id);
  assert.deepEqual(changeEntry(calendar, key), SEED);
});

test('promoting Identify moves preceding Camps dates while leaving later dates there', () => {
  const original = structuredClone(SEED);
  const result = changeEntry(SEED, { ...find(SEED, 'identify'), kind: 'domino', parentId: '' });
  for (const id of ['starting-pointe-cycle-1', 'beth-moore-simulcast', 'owac-conference']) {
    assert.equal(find(result, id).parentId, 'identify', id);
  }
  for (const id of ['commissioning-sunday', 'summer-jam-summer-games']) {
    assert.equal(find(result, id).parentId, 'camps', id);
  }
  assert.deepEqual(SEED, original);
});

const entry = (id, kind, start, parentId = '') => ({
  id,
  kind,
  title: id,
  start,
  end: '',
  notes: '',
  parentId,
});

test('new key and admin dates choose the next Domino by start unless explicitly overridden', () => {
  const calendar = {
    year: 2027,
    schedule: [],
    entries: [entry('first', 'domino', '2027-03-01'), entry('last', 'domino', '2027-06-01')],
  };
  const original = structuredClone(calendar);
  const cases = [
    ['before', 'key', '2027-02-01', 'last', 'first'],
    ['same', 'admin', '2027-03-01', 'last', 'first'],
    ['between', 'key', '2027-04-01', 'first', 'last'],
    ['after', 'admin', '2027-07-01', 'first', 'last'],
  ];
  for (const [id, kind, start, supplied, expected] of cases) {
    const item = { ...entry(id, kind, start, supplied), end: kind === 'key' ? '2027-08-01' : '' };
    const added = changeEntry(calendar, item);
    assert.deepEqual(find(added, id), { ...item, parentId: expected });
  }
  const manual = entry('manual', 'key', '2027-04-01', 'last');
  assert.equal(find(changeEntry(calendar, manual, { parentOverride: 'first' }), manual.id).parentId, 'first');
  const admin = entry('manual-admin', 'admin', '2027-04-01', 'last');
  assert.equal(find(changeEntry(calendar, admin, { parentOverride: 'first' }), admin.id).parentId, 'first');
  const note = entry('note', 'note', '', 'first');
  assert.deepEqual(find(changeEntry(calendar, note), note.id), note);
  assert.deepEqual(calendar, original);
});

test('adding a dated entry without any Domino does not create an orphan', () => {
  const calendar = blank(2027);
  for (const kind of ['key', 'admin']) {
    assert.throws(() => changeEntry(calendar, entry(kind, kind, '2027-04-01', '')));
  }
  assert.deepEqual(calendar, blank(2027));
});

test('adding a Domino previews and moves only the keys between the two starts', () => {
  const item = entry('spring', 'domino', '2027-04-23');
  const expected = ['starting-pointe-cycle-1', 'beth-moore-simulcast', 'owac-conference'];
  assert.deepEqual(
    keysForNewDomino(SEED, item).map((e) => e.id),
    expected,
  );
  const result = changeEntry(SEED, item);
  assert.equal(result.entries.length, SEED.entries.length + 1);
  assert.deepEqual(result.schedule, SEED.schedule);
  for (const original of SEED.entries) {
    const parentId = expected.includes(original.id) ? item.id : original.parentId;
    assert.deepEqual(find(result, original.id), { ...original, parentId });
  }
  assert.deepEqual(keysForNewDomino(result, item), []);
});

test('new first and last Domino dates collect earlier keys, excluding boundaries and notes', () => {
  const calendar = {
    year: 2027,
    schedule: [],
    entries: [
      entry('middle', 'domino', '2027-04-01'),
      entry('early', 'admin', '2027-01-01', 'middle'),
      entry('lower', 'key', '2027-04-01', 'middle'),
      entry('later', 'key', '2027-05-01', 'middle'),
      entry('note', 'note', '', 'middle'),
    ],
  };
  const first = changeEntry(calendar, entry('first', 'domino', '2027-02-01'));
  const last = changeEntry(first, entry('last', 'domino', '2027-06-01'));
  assert.equal(find(last, 'early').parentId, 'first');
  assert.equal(find(last, 'later').parentId, 'last');
  assert.equal(find(last, 'lower').parentId, 'middle');
  assert.equal(find(last, 'note').parentId, 'middle');
});

test('promotion uses strict start-date boundaries across parents and ignores notes', () => {
  const calendar = {
    year: 2027,
    schedule: [],
    entries: [
      entry('previous', 'domino', '2027-03-01'),
      entry('next', 'domino', '2027-06-01'),
      entry('before', 'key', '2027-02-28', 'previous'),
      entry('lower', 'key', '2027-03-01', 'next'),
      entry('inside', 'key', '2027-03-02', 'previous'),
      entry('admin', 'admin', '2027-04-10', 'next'),
      entry('promote', 'admin', '2027-04-15', 'next'),
      entry('upper', 'key', '2027-04-20', 'next'),
      entry('after', 'key', '2027-04-21', 'next'),
      entry('note', 'note', '', 'next'),
    ],
  };
  const original = structuredClone(calendar);
  const promoted = changeEntry(calendar, {
    ...find(calendar, 'promote'),
    kind: 'domino',
    parentId: '',
    start: '2027-04-20',
  });
  for (const id of ['inside', 'admin']) assert.equal(find(promoted, id).parentId, 'promote', id);
  for (const id of ['before', 'lower', 'upper', 'after', 'note']) {
    assert.equal(find(promoted, id).parentId, find(calendar, id).parentId, id);
  }
  assert.deepEqual(calendar, original);
  const edited = changeEntry(calendar, { ...find(calendar, 'admin'), title: 'Edited' });
  for (const item of calendar.entries.filter((e) => e.id !== 'admin'))
    assert.deepEqual(find(edited, item.id), item);
});

test('first and consecutive promotions use the nearest previous Domino as their lower boundary', () => {
  const calendar = {
    year: 2027,
    schedule: [],
    entries: [
      entry('later', 'domino', '2027-06-01'),
      entry('early', 'key', '2027-01-01', 'later'),
      entry('first', 'key', '2027-02-01', 'later'),
      entry('middle', 'admin', '2027-03-01', 'later'),
      entry('second', 'key', '2027-04-01', 'later'),
    ],
  };
  const first = changeEntry(calendar, { ...find(calendar, 'first'), kind: 'domino', parentId: '' });
  assert.equal(find(first, 'early').parentId, 'first');
  const second = changeEntry(first, { ...find(first, 'second'), kind: 'domino', parentId: '' });
  assert.equal(find(second, 'middle').parentId, 'second');
  assert.equal(find(second, 'early').parentId, 'first');
});

test('moving a key date across Domino dates updates only its group and linked schedule row', () => {
  const promoted = changeEntry(SEED, { ...find(SEED, 'identify'), kind: 'domino', parentId: '' });
  const key = find(promoted, 'owac-conference');
  const later = { ...key, start: '2027-04-28', title: 'OWAC rescheduled' };
  assert.deepEqual(
    rescheduleMoves(promoted, later).map(({ from, to }) => [from.id, to.id]),
    [['identify', 'camps']],
  );
  const moved = changeEntry(promoted, later);
  assert.deepEqual(find(moved, key.id), { ...later, parentId: 'camps' });
  assert.deepEqual(
    moved.entries.filter((e) => e.id !== key.id),
    promoted.entries.filter((e) => e.id !== key.id),
  );
  assert.equal(moved.schedule.find((r) => r.entryId === key.id).start, later.start);
  assert.deepEqual(
    moved.schedule.filter((r) => r.entryId !== key.id),
    promoted.schedule.filter((r) => r.entryId !== key.id),
  );
  const earlier = changeEntry(moved, { ...find(moved, key.id), start: '2027-03-21' });
  assert.equal(find(earlier, key.id).parentId, 'easter');
  assert.equal(key.start, '2027-04-17');
});

test('key grouping uses the start day, includes same-day Domino dates and handles year boundaries', () => {
  const admin = find(SEED, 'find-leaders-cycle-2');
  for (const [start, parentId] of [
    ['2026-12-31', 'foundations-cycle-1'],
    ['2027-03-28', 'easter'],
    ['2027-03-29', 'camps'],
    ['2027-12-30', 'christmas'],
  ]) {
    const moved = changeEntry(SEED, { ...admin, start });
    assert.deepEqual(find(moved, admin.id), { ...admin, start, parentId });
  }
  const range = find(SEED, 'summer-jam-summer-games');
  const moved = changeEntry(SEED, { ...range, start: '2027-03-24' });
  assert.equal(find(moved, range.id).parentId, 'easter');
  assert.equal(find(moved, range.id).end, range.end);
});

test('editors can override the suggested group, and title or end-only edits retain that choice', () => {
  const key = { ...find(SEED, 'owac-conference'), start: '2027-03-24' };
  const manual = changeEntry(SEED, key, { parentOverride: 'camps' });
  assert.equal(find(manual, key.id).parentId, 'camps');
  assert.deepEqual(rescheduleMoves(SEED, key, 'camps'), []);
  const edited = changeEntry(manual, { ...find(manual, key.id), title: 'OWAC', end: '2027-03-27' });
  assert.equal(find(edited, key.id).parentId, 'camps');
  const moved = changeEntry(edited, { ...find(edited, key.id), start: '2027-03-20' });
  assert.equal(find(moved, key.id).parentId, 'easter');
});

test('moving Identify earlier and later adjusts its supporting dates and linked schedule', () => {
  const promoted = changeEntry(SEED, { ...find(SEED, 'identify'), kind: 'domino', parentId: '' });
  const original = structuredClone(promoted);
  const earlier = changeEntry(promoted, { ...find(promoted, 'identify'), start: '2027-04-12' });
  assert.equal(find(earlier, 'starting-pointe-cycle-1').parentId, 'identify');
  assert.equal(find(earlier, 'beth-moore-simulcast').parentId, 'identify');
  assert.equal(find(earlier, 'owac-conference').parentId, 'camps');
  const later = changeEntry(earlier, { ...find(earlier, 'identify'), start: '2027-05-18' });
  for (const id of ['owac-conference', 'commissioning-sunday'])
    assert.equal(find(later, id).parentId, 'identify');
  assert.equal(find(later, 'summer-jam-summer-games').parentId, 'camps');
  for (const item of promoted.entries.filter((e) => e.id !== 'identify')) {
    assert.deepEqual({ ...find(later, item.id), parentId: item.parentId }, item);
  }
  for (const row of promoted.schedule) {
    const updated = later.schedule.find((r) => r.id === row.id);
    assert.deepEqual(updated, row.entryId === 'identify' ? { ...row, start: '2027-05-18' } : row);
  }
  assert.deepEqual(promoted, original);
  const metadata = changeEntry(promoted, {
    ...find(promoted, 'identify'),
    title: 'New title',
    end: '2027-04-24',
  });
  for (const item of promoted.entries.filter((e) => e.id !== 'identify'))
    assert.deepEqual(find(metadata, item.id), item);
});

test('moving a Domino across another adjusts affected groups and preserves manual assignments and notes', () => {
  const calendar = {
    year: 2027,
    schedule: [],
    entries: [
      entry('previous', 'domino', '2027-03-01'),
      entry('moving', 'domino', '2027-04-20'),
      entry('middle', 'domino', '2027-05-10'),
      entry('next', 'domino', '2027-07-01'),
      entry('early', 'key', '2027-04-10', 'moving'),
      entry('manual', 'key', '2027-04-12', 'next'),
      entry('between', 'key', '2027-05-01', 'middle'),
      entry('admin', 'admin', '2027-05-20', 'next'),
      entry('note', 'note', '', 'moving'),
    ],
  };
  const moved = changeEntry(calendar, { ...find(calendar, 'moving'), start: '2027-06-01' });
  assert.equal(find(moved, 'early').parentId, 'middle');
  assert.equal(find(moved, 'between').parentId, 'middle');
  assert.equal(find(moved, 'admin').parentId, 'moving');
  assert.equal(find(moved, 'manual').parentId, 'next');
  assert.equal(find(moved, 'note').parentId, 'moving');
  const restored = changeEntry(moved, { ...find(moved, 'moving'), start: '2027-04-20' });
  for (const id of ['early', 'between', 'admin', 'manual', 'note']) {
    assert.equal(find(restored, id).parentId, find(calendar, id).parentId, id);
  }
});

test('same-day keys stay put until the Domino moves past them, and the final group stays intact', () => {
  const promoted = changeEntry(SEED, { ...find(SEED, 'identify'), kind: 'domino', parentId: '' });
  const sameDay = changeEntry(promoted, { ...find(promoted, 'identify'), start: '2027-05-16' });
  assert.equal(find(sameDay, 'commissioning-sunday').parentId, 'camps');
  const passed = changeEntry(sameDay, { ...find(sameDay, 'identify'), start: '2027-05-17' });
  assert.equal(find(passed, 'commissioning-sunday').parentId, 'identify');
  const last = changeEntry(SEED, { ...find(SEED, 'christmas'), start: '2027-11-06' });
  assert.equal(find(last, 'starting-pointe-cycle-2').parentId, 'christmas');
});

test('demoting Identify after reopening a draft restores the entire Camps group and its schedule', () => {
  const promoted = changeEntry(SEED, { ...find(SEED, 'identify'), kind: 'domino', parentId: '' });
  const reopened = JSON.parse(JSON.stringify(promoted));
  const demoted = changeEntry(reopened, { ...find(reopened, 'identify'), kind: 'key' });
  assert.deepEqual(demoted, SEED);
  assert.deepEqual(reopened, promoted);
});

test('demotion follows the next start date, keeps notes, and respects an explicit group', () => {
  const missions = find(SEED, 'missions-month');
  const moved = changeEntry(SEED, { ...missions, kind: 'admin' });
  assert.equal(find(moved, missions.id).parentId, 'christmas');
  assert.equal(find(moved, 'missions-fundraisers-note').parentId, 'christmas');
  const manual = changeEntry(SEED, { ...missions, kind: 'key', parentId: 'camps' });
  assert.equal(find(manual, missions.id).parentId, 'camps');
  assert.equal(find(manual, 'missions-fundraisers-note').parentId, 'camps');
  const christmas = { ...find(SEED, 'christmas'), kind: 'key' };
  assert.throws(() => changeEntry(SEED, christmas), /Choose a Domino/);
  const assigned = changeEntry(SEED, { ...christmas, parentId: 'missions-month' });
  assert.equal(find(assigned, 'starting-pointe-cycle-2').parentId, 'missions-month');
});

test('deleting Identify moves its whole group to Camps and keeps supporting schedule rows', () => {
  const promoted = changeEntry(SEED, { ...find(SEED, 'identify'), kind: 'domino', parentId: '' });
  const removed = changeEntry(promoted, find(promoted, 'identify'), { remove: true });
  assert.deepEqual(
    removed.entries,
    SEED.entries.filter((e) => e.id !== 'identify'),
  );
  assert.deepEqual(
    removed.schedule,
    SEED.schedule.filter((row) => row.entryId !== 'identify'),
  );
  assert.equal(find(promoted, 'owac-conference').parentId, 'identify');
});

test('deletion moves admin dates too, respects overrides and never silently drops the final group', () => {
  const first = find(SEED, 'foundations-cycle-1');
  const removed = changeEntry(SEED, first, { remove: true });
  assert.equal(find(removed, 'find-leaders-cycle-1').parentId, 'bids-for-kids');
  const alternate = changeEntry(SEED, first, { remove: true, moveTo: 'easter' });
  assert.equal(find(alternate, 'find-leaders-cycle-1').parentId, 'easter');
  const last = find(SEED, 'christmas');
  assert.throws(() => changeEntry(SEED, last, { remove: true }), /Assign every key/);
  const reassigned = changeEntry(SEED, last, { remove: true, moveTo: 'missions-month' });
  assert.equal(find(reassigned, 'starting-pointe-cycle-2').parentId, 'missions-month');
  const only = entry('only', 'domino', '2027-06-01');
  const calendar = changeEntry(blank(2027), only);
  assert.deepEqual(changeEntry(calendar, only, { remove: true }), blank(2027));
  const withChild = changeEntry(calendar, entry('key', 'key', '2027-04-01', 'only'));
  assert.throws(() => changeEntry(withChild, only, { remove: true }), /Assign every key/);
});

test('demotion or removal never orphans key dates or notes', () => {
  const item = find(SEED, 'missions-month');
  const removed = changeEntry(SEED, item, { remove: true });
  assert.equal(find(removed, 'missions-fundraisers-note').parentId, 'christmas');
  assert.ok(!removed.schedule.some((r) => r.entryId === item.id));
  const demoted = changeEntry(SEED, { ...item, kind: 'key', parentId: 'christmas' });
  assert.equal(find(demoted, 'missions-fundraisers-note').parentId, 'christmas');
  assert.equal(demoted.schedule.length, 100);
});

test('Central Time boundary, overlapping ranges, final date and empty year', () => {
  const today = (at) => focusFor(SEED, dateKey(new Date(at)));
  assert.equal(today('2027-03-28T04:59:59Z').days, 1);
  assert.equal(today('2027-03-28T05:00:00Z').days, 0);
  assert.equal(today('2027-11-29T12:00:00Z').ongoing.length, 2);
  assert.equal(today('2027-12-31T12:00:00Z').next, undefined);
  assert.equal(focusFor(blank(2028), '2028-03-01').days, null);
});

test('copy suggests matching weekdays and church holidays and leaves the original untouched', () => {
  const next = copyCalendar(SEED, 2028);
  validateCalendar(next, 2028, true);
  assert.equal(find(next, 'easter').start, '2028-04-16');
  assert.equal(find(next, 'christmas').start, '2028-12-03');
  assert.equal(find(next, 'christmas').end, '2028-12-25');
  assert.equal(find(next, 'missions-month').start, '2028-11-01');
  assert.equal(find(next, 'missions-month').end, '2028-11-30');
  assert.equal(find(next, 'foundations-cycle-1').start, '2028-02-09');
  assert.equal(find(next, 'foundations-cycle-1').end, '2028-03-21');
  assert.equal(next.schedule.length, 0);
  assert.equal(find(SEED, 'easter').start, '2027-03-28');
  assert.equal(find(copyCalendar(SEED, 2028, false), 'foundations-cycle-1').start, '2028-02-10');
  const leap = changeEntry(next, { ...find(next, 'd-now'), start: '2028-02-29' });
  assert.equal(find(copyCalendar(leap, 2029, false), 'd-now').start, '2029-02-28');
});

test('Annual Planner snapshot respects overrides, omits private notes, skipped events and other years', () => {
  const events = createDemoEvents(2028);
  events[0].overrides.event = { startDate: '2028-04-15', endDate: '2028-04-16' };
  const choices = annualCandidates([...events, ...createDemoEvents(2027)], 2028);
  assert.equal(choices.length, 8);
  choices.find((item) => item.id === 'sample-camp').kind = 'omit';
  const calendar = fromAnnual(2028, choices, true);
  validateCalendar(calendar, 2028, true);
  assert.equal(calendar.entries.length, 7);
  assert.equal(dominoes(calendar).length, 2);
  assert.ok(calendar.entries.every((e) => !e.notes));
  assert.ok(!calendar.schedule.some((row) => /camp/i.test(row.event)));
  const easter = calendar.entries.find((e) => e.title === 'Sample: Easter');
  assert.equal(easter.start, '2028-04-15');
  assert.equal(easter.end, '2028-04-16');
  assert.equal(
    calendar.entries.find((e) => e.title === 'Sample: Spring discipleship cycle').parentId,
    easter.id,
  );
  assert.ok(!JSON.stringify(calendar).includes('sample-easter'));
  assert.equal(fromAnnual(2028, choices, false).schedule.length, 0);
  assert.throws(() => fromAnnual(2028, [], false), /Choose/);
});

test('validation rejects malformed publications, private properties and inconsistent dates', () => {
  validateCalendar(SEED, 2027, true);
  validateCalendar(blank(2028), 2028);
  assert.throws(() => validateCalendar(blank(2028), 2028, true));
  assert.throws(() => validateCalendar(SEED, 2029, true));
  for (const alter of [
    (c) => c.entries.push(c.entries[0]),
    (c) => (c.entries[0].start = '2027-02-29'),
    (c) => (c.entries[0].end = '2027-01-01'),
    (c) => (c.entries[0].private = 'secret'),
    (c) => (c.entries[1].parentId = 'missing'),
    (c) => (c.schedule[0].entryId = 'easter'),
    (c) => (c.schedule[0].event = ''),
    (c) => (c.schedule[0].title = {}),
    (c) => (c.entries[0].notes = 'n'.repeat(1001)),
  ]) {
    const value = structuredClone(SEED);
    alter(value);
    assert.throws(() => validateCalendar(value, 2027, true));
  }
});
