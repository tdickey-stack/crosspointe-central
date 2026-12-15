import test from 'node:test';
import assert from 'node:assert/strict';
import {campusWeek, interval, weekDays} from './presence.mjs';

const sunday = '2026-03-08';
const days = weekDays(sunday);
const start = days[0].start;
const enrollment = (device, participant, overrides = {}) => ({device, participant, from: start - interval, until: days[6].end, verifiedAdult: true, optedIn: true, ...overrides});
const completeWeek = (dates = days) => dates.flatMap(({start, end}) => Array.from({length: (end - start) / interval}, (_, i) => ({at: start + i * interval, network: 'guest', complete: true, devices: []})));
const run = (snapshots, enrollments = [], extra = {}) => campusWeek({sunday, guestNetwork: 'guest', snapshots, enrollments, ...extra});
const mark = (snapshots, day, offset, device, slots = 5) => {
  for (let i = 0; i < slots; i++) snapshots.find(s => s.at === days[day].start + (offset + i) * interval).devices.push(device);
};

test('Chicago local weeks respect both daylight saving transitions', () => {
  assert.deepEqual(weekDays('2026-03-08').map(d => (d.end - d.start) / 3600000), [23, 24, 24, 24, 24, 24, 24]);
  assert.deepEqual(weekDays('2026-11-01').map(d => (d.end - d.start) / 3600000), [25, 24, 24, 24, 24, 24, 24]);
  assert.throws(() => weekDays('2026-03-09'));
});

test('only verified adults with consent and active enrollment on the guest network qualify', () => {
  const snapshots = completeWeek();
  for (const device of ['valid', 'minor', 'no-consent', 'expired', 'future', 'unknown']) mark(snapshots, 0, 0, device);
  snapshots.push(...Array.from({length: 5}, (_, i) => ({at: start + i * interval, network: 'staff', complete: true, devices: ['staff']})));
  const entries = [enrollment('valid', 'p1'), enrollment('minor', 'p2', {verifiedAdult: false}), enrollment('no-consent', 'p3', {optedIn: false}), enrollment('expired', 'p4', {from: start - 10 * interval, until: start}), enrollment('future', 'p5', {from: start + 10 * interval}), enrollment('staff', 'p6')];
  assert.equal(run(snapshots, entries).days[0].unique, 1);
});

test('requires a continuous threshold; gaps and enrollment expiry break a streak', () => {
  const snapshots = completeWeek();
  mark(snapshots, 0, 0, 'short', 4);
  mark(snapshots, 0, 5, 'short', 4);
  mark(snapshots, 0, 0, 'expires', 5);
  mark(snapshots, 0, 0, 'enough', 5);
  const result = run(snapshots, [enrollment('short', 'p1'), enrollment('expires', 'p2', {until: start + 4 * interval}), enrollment('enough', 'p3')]);
  assert.equal(result.days[0].unique, 1);
});

test('deduplicates devices and summarizes recurrence across the week without exposing identifiers', () => {
  const snapshots = completeWeek();
  mark(snapshots, 0, 0, 'device-a');
  mark(snapshots, 0, 0, 'device-b');
  mark(snapshots, 1, 0, 'device-b');
  mark(snapshots, 0, 0, 'sunday-device');
  mark(snapshots, 2, 0, 'weekday-device');
  const result = run(snapshots, [enrollment('device-a', 'person-a'), enrollment('device-b', 'person-a'), enrollment('sunday-device', 'person-b'), enrollment('weekday-device', 'person-c')]);
  assert.deepEqual(result.totals, {unique: 3, personDays: 4, multipleDays: 1, sundayOnly: 1, otherDaysOnly: 1, both: 1});
  assert.equal(result.days[0].unique, 2);
  assert.doesNotMatch(JSON.stringify(result), /device-|person-/);
});

test('replays are idempotent, conflicting replays make the slot incomplete', () => {
  const snapshots = completeWeek();
  mark(snapshots, 0, 0, 'd');
  const entries = [enrollment('d', 'p')];
  assert.deepEqual(run([...snapshots, {...snapshots[0], devices: ['d']}], entries), run(snapshots, entries));
  const result = run([...snapshots, {...snapshots[0], devices: []}], entries);
  assert.equal(result.days[0].missingSlots, 1);
  assert.equal(result.days[0].unique, null);
  assert.equal(result.totals, null);
});

test('complete zero differs from missing snapshots and invalid inputs fail closed', () => {
  const snapshots = completeWeek();
  const zero = run(snapshots);
  assert.equal(zero.days[0].unique, 0);
  assert.equal(zero.totals.unique, 0);
  const missing = run(snapshots.slice(1));
  assert.equal(missing.days[0].missingSlots, 1);
  assert.equal(missing.days[0].unique, null);
  assert.equal(missing.totals, null);
  assert.throws(() => run(snapshots, [enrollment('d', 'p'), enrollment('d', 'q')]));
  assert.throws(() => run(snapshots, [], {minimumMinutes: 7}));
});
