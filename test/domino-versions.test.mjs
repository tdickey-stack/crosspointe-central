import test from 'node:test';
import assert from 'node:assert/strict';
import { draftActivity, undoPoints } from '../functions/domino/activity.js';
import { SEED } from '../functions/domino/seed.js';
import { saveDraft, readVersion } from '../functions/domino/versions.js';
import { editSnapshot, applyEdit, travelHistory } from '../src/domino/history.js';
import { changeEntry } from '../src/domino/domain.js';

const identify = SEED.entries.find((e) => e.id === 'identify');
const promoted = changeEntry(SEED, { ...identify, kind: 'domino', parentId: '' });
const later = changeEntry(promoted, {
  ...promoted.entries.find((e) => e.id === identify.id),
  start: '2027-05-02',
  end: '',
});
const saved = (prior, edit) =>
  saveDraft(prior.record, prior.archive, { year: 2027, action: 'save', ...edit }, 'Editor');
const start = { record: { year: 2027, revision: 0 }, archive: [] };

test('a single save can contain several edits and is independent of the current Undo branch', () => {
  const first = saved(start, editSnapshot(SEED));
  const second = saved(first, applyEdit(applyEdit(editSnapshot(SEED), promoted), later));
  assert.deepEqual(readVersion(second.record, second.archive, { targetRevision: 1 }), SEED);
  assert.deepEqual(readVersion(second.record, second.archive, { undoSteps: 1 }), promoted);
  const third = saveDraft(
    second.record,
    second.archive,
    { action: 'restore', year: 2027, targetRevision: 1 },
    'Reviewer',
  );
  assert.deepEqual(third.record.draft, SEED);
  assert.deepEqual(travelHistory(editSnapshot(SEED, third.record.history), false).calendar, later);
  assert.deepEqual(readVersion(third.record, third.archive, { targetRevision: 2 }), later);
  assert.equal(third.record.activity[0].actor, 'Reviewer');
  assert.equal(third.record.revision, 3);
});

test('pre-archive drafts restore exact Undo points without mistaking summaries for snapshots', () => {
  const state = applyEdit(applyEdit(editSnapshot(SEED), promoted), later);
  const legacy = { year: 2027, revision: 14, draft: later, history: state.history };
  for (const pick of [
    { targetRevision: 13 },
    { undoSteps: 0 },
    { undoSteps: 3 },
    { undoSteps: 1, targetRevision: 13 },
  ]) {
    assert.throws(() => readVersion(legacy, [], pick));
  }
  const result = saveDraft(legacy, [], { action: 'restore', year: 2027, undoSteps: 2 }, 'Editor');
  assert.deepEqual(result.record.draft, SEED);
  assert.deepEqual(readVersion(result.record, result.archive, { targetRevision: 14 }), later);
});

test('archives keep a contiguous window across unchanged saves and drop expired versions', () => {
  let state = start;
  for (let i = 1; i <= 55; i++) {
    const draft = changeEntry(SEED, { ...identify, title: 'Version ' + Math.ceil(i / 2) });
    state = saved(state, editSnapshot(draft));
  }
  const { record, archive } = state;
  assert.equal(record.versions.length, 49);
  for (const rev of [6, 7, 19, 54]) {
    const version = readVersion(record, archive, { targetRevision: rev });
    assert.equal(version.entries.find((e) => e.id === identify.id).title, 'Version ' + Math.ceil(rev / 2));
  }
  assert.throws(() => readVersion(record, archive, { targetRevision: 5 }));
  assert.throws(() => readVersion(record, archive.slice(1), { targetRevision: 7 }));
});

test('all undo points remain available even when their descriptions exceed the activity limit', () => {
  const defs = ['first', 'second'].map((id) => ({
    ...identify,
    id,
    kind: 'domino',
    parentId: '',
    title: id.repeat(30),
  }));
  let state = editSnapshot({ year: 2027, entries: defs, schedule: [] });
  for (let i = 0; i < 15; i++) {
    const keys = Array.from({ length: 35 }, (_, n) => ({
      ...identify,
      id: 'key' + n,
      parentId: defs[i % 2].id,
    }));
    state = applyEdit(state, { year: 2027, entries: [...defs, ...keys], schedule: [] });
  }
  const record = { draft: state.calendar, history: state.history };
  assert.ok(draftActivity(record).length < 15);
  assert.equal(undoPoints(record).length, 15);
  assert.deepEqual(readVersion(record, [], { undoSteps: 15 }).entries, defs);
});
