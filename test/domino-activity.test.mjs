import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED } from '../functions/domino/seed.js';
import { draftActivity, recordSave } from '../functions/domino/activity.js';
import { changeEntry } from '../src/domino/domain.js';
import { editSnapshot, applyEdit, travelHistory } from '../src/domino/history.js';

const identify = SEED.entries.find((e) => e.id === 'identify');
const promoted = { ...identify, kind: 'domino', parentId: '' };
const edited = applyEdit(editSnapshot(SEED), changeEntry(SEED, promoted));

test('the first promotion includes its group changes against the published 2027 plan', () => {
  const [entry] = recordSave({}, edited.calendar, 'First editor', 1);
  assert.match(entry.changes[0], /Promoted.*Identify/);
  for (const title of ['Starting Pointe', 'Beth Moore Simulcast', 'OWAC Conference']) {
    assert.ok(entry.changes.includes('Moved “' + title + '” from Camps to Identify'));
  }
  assert.equal(entry.changes.length, 4);
});

test('earlier changes have no invented attribution and remain visible across undo and a new edit', () => {
  const before = { draft: edited.calendar, history: edited.history };
  const earlier = draftActivity(before);
  assert.equal(earlier.length, 1);
  assert.equal(earlier[0].actor, undefined);
  assert.equal(earlier[0].at, undefined);
  const back = travelHistory(edited, false);
  const activity = recordSave(before, back.calendar, 'Second editor', 2);
  assert.match(activity[0].changes[0], /Reverted/);
  assert.deepEqual(activity[1], earlier[0]);
  const previous = { draft: back.calendar, history: back.history, activity };
  assert.match(recordSave(previous, edited.calendar, 'Third editor', 3)[0].changes[0], /Restored/);
  const moved = changeEntry(back.calendar, {
    ...identify,
    start: '2027-04-12',
    end: '',
    notes: 'Staff reminder',
  });
  const updated = recordSave(previous, moved, 'Third editor', 3);
  assert.deepEqual(updated.slice(1), activity);
  assert.match(updated[0].changes.join(' '), /Identify.*Apr 23, 2027.*Apr 12, 2027/);
  assert.match(updated[0].changes.join(' '), /notes for “Identify”/);
  assert.match(updated[0].changes.join(' '), /planning item/);
});

test('activity is newest first and stays inside the year document budget', () => {
  let record = {};
  for (let i = 1; i <= 55; i++) {
    const draft = changeEntry(SEED, { ...identify, title: String(i) });
    const activity = recordSave(record, draft, 'Editor', i);
    record = { activity, draft };
  }
  assert.equal(record.activity.length, 50);
  assert.equal(record.activity[0].revision, 55);
  const large = { ...SEED, entries: SEED.entries.map((e) => ({ ...e, title: '界'.repeat(200) })) };
  for (let i = 56; i <= 80; i++) {
    const draft = i % 2 ? large : SEED;
    record = { activity: recordSave(record, draft, 'Editor', i), draft };
  }
  assert.equal(record.activity[0].revision, 80);
  assert.ok(Buffer.byteLength(JSON.stringify(record.activity)) <= 48000);
});

test('a repeated edit does not incorrectly identify a redo as undo', () => {
  const previous = {
    draft: edited.calendar,
    history: { undo: edited.history.undo, redo: edited.history.undo },
  };
  const [entry] = recordSave(previous, SEED, 'Editor', 3);
  assert.match(entry.changes[0], /Demoted.*Identify/);
});
