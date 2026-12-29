import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED } from '../functions/domino/seed.js';
import { blank, changeEntry } from '../src/domino/domain.js';
import { applyEdit, editSnapshot, travelHistory } from '../src/domino/history.js';
import { historyBytes, MAX_BYTES, validateHistory } from '../functions/domino/history.js';

function reopen(snapshot) {
  const { calendar, history } = JSON.parse(JSON.stringify(snapshot));
  validateHistory(calendar, history);
  return editSnapshot(calendar, history);
}
const undo = (snapshot) => travelHistory(reopen(snapshot), false);
const redo = (snapshot) => travelHistory(reopen(snapshot), true);
const identify = SEED.entries.find((e) => e.id === 'identify');

test('a reopened history restores grouping, schedule changes and deletions as individual edits', () => {
  const start = editSnapshot(SEED);
  const promoted = { ...identify, kind: 'domino', parentId: '' };
  const first = applyEdit(start, changeEntry(SEED, promoted));
  const rescheduled = { ...promoted, start: '2027-04-12', end: '' };
  const second = applyEdit(first, changeEntry(first.calendar, rescheduled));
  const third = applyEdit(second, changeEntry(second.calendar, rescheduled, { remove: true }));
  let state = third;
  for (const expected of [second, first, start]) {
    state = undo(state);
    assert.deepEqual(state.calendar, expected.calendar);
  }
  for (const expected of [first, second, third]) {
    state = redo(state);
    assert.deepEqual(state.calendar, expected.calendar);
  }
  assert.deepEqual(state.history, third.history);
});

test('new edits clear redo and no-op edits preserve it even after reloading', () => {
  const original = editSnapshot(SEED);
  const changed = applyEdit(original, changeEntry(SEED, { ...identify, title: 'Change one' }));
  const back = undo(changed);
  assert.equal(applyEdit(back, structuredClone(back.calendar)), back);
  assert.equal(back.history.redo.length, 1);
  const branched = reopen(applyEdit(back, changeEntry(back.calendar, { ...identify, title: 'Change two' })));
  assert.equal(branched.history.redo.length, 0);
  assert.deepEqual(undo(branched).calendar, SEED);
  assert.deepEqual(original.history, { undo: [], redo: [] });
});

test('the most recent 50 steps survive repeated saves and legacy drafts start empty', () => {
  let state = editSnapshot(SEED);
  assert.equal(travelHistory(state, false), state);
  for (let i = 1; i <= 53; i++) {
    state = applyEdit(state, changeEntry(state.calendar, { ...identify, title: 'Edit ' + i }));
  }
  assert.equal(state.history.undo.length, 50);
  assert.ok(historyBytes(state.history) < 20000);
  state = reopen(state);
  for (let i = 0; i < 50; i++) state = travelHistory(state, false);
  assert.equal(state.calendar.entries.find((e) => e.id === 'identify').title, 'Edit 3');
  assert.equal(reopen(state).history.redo.length, 50);
});

test('large edits trim distant steps while preserving a valid path to recent dates', () => {
  let state = applyEdit(null, blank(2027));
  for (let i = 1; i <= 6; i++) {
    const entries = Array.from({ length: 30 }, (_, n) => ({
      ...identify,
      id: 'd' + n,
      kind: 'domino',
      parentId: '',
      notes: '界'.repeat(800) + i,
    }));
    state = applyEdit(state, { ...state.calendar, entries });
  }
  assert.ok(historyBytes(state.history) <= MAX_BYTES);
  assert.ok(state.history.undo.length > 0 && state.history.undo.length < 6);
  assert.ok(undo(state).calendar.entries[0].notes.endsWith('5'));
  assert.deepEqual(redo(undo(state)).calendar, state.calendar);
});

test('regrouping many long notes fits without copying the note text', () => {
  const domino = { ...identify, kind: 'domino', parentId: '' };
  const later = { ...domino, id: 'next', start: '2027-06-02', end: '' };
  const children = Array.from({ length: 240 }, (_, i) => ({
    ...identify,
    id: 'item' + i,
    parentId: domino.id,
    notes: 'n'.repeat(990),
  }));
  const calendar = { ...blank(2027), entries: [domino, ...children, later] };
  const edited = applyEdit(editSnapshot(calendar), changeEntry(calendar, domino, { remove: true }));
  assert.ok(historyBytes(edited.history) < 10000);
  assert.deepEqual(undo(edited).calendar, calendar);
  assert.deepEqual(redo(undo(edited)).calendar, edited.calendar);
});
