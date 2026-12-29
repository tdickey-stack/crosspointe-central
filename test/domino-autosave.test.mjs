import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createDraftSaver } from '../src/domino/autosave.js';

const original = Object.freeze({ year: 2027, title: 'Original' });
const first = Object.freeze({ ...original, title: 'First edit' });
const latest = Object.freeze({ ...original, title: 'Latest edit' });

function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const writes = [];
  const saved = [];
  const errors = [];
  const onSaving = t.mock.fn();
  const saver = createDraftSaver({
    saved: original,
    revision: 4,
    ...options,
    write(snapshot, revision) {
      const { promise, resolve, reject } = Promise.withResolvers();
      // The server returns a fresh object, even when it accepts the edit unchanged.
      const record = { year: snapshot.year, revision: revision + 1, draft: { ...snapshot } };
      writes.push({ snapshot, revision, record, succeed: () => resolve(record), reject });
      return promise;
    },
    onSaving,
    onSaved: (record, snapshot) => saved.push({ record, snapshot }),
    onError: (error) => errors.push(error),
  });
  async function advance(ms) {
    t.mock.timers.tick(ms);
    await settle();
  }
  return { saver, writes, saved, errors, onSaving, advance };
}

test('autosave waits 700 ms after the last edit and remembers the saved snapshot', async (t) => {
  const { saver, writes, saved, onSaving, advance } = setup(t);
  saver.schedule(first);
  await advance(500);
  saver.schedule(latest);
  await advance(699);
  assert.equal(writes.length, 0);
  await advance(1);
  assert.equal(writes.length, 1);
  assert.equal(onSaving.mock.callCount(), 1);
  assert.equal(writes[0].snapshot, latest);
  assert.equal(writes[0].revision, 4);
  writes[0].succeed();
  await settle();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].record, writes[0].record);
  assert.equal(saved[0].snapshot, latest);
  saver.schedule(latest);
  await advance(700);
  assert.equal(await saver.flush(), true);
  assert.equal(writes.length, 1);
});

test('undo before the timer expires clears the pending edit', async (t) => {
  const { saver, writes, advance } = setup(t);
  saver.schedule(first);
  saver.schedule(original);
  await advance(700);
  assert.equal(await saver.flush(), true);
  assert.equal(writes.length, 0);
});

test('autosave serializes slow writes and coalesces edits using the returned revision', async (t) => {
  const { saver, writes, saved, advance } = setup(t, { delay: 50 });
  saver.schedule(first);
  await advance(50);
  assert.equal(writes.length, 1);
  saver.schedule({ ...first, title: 'Intermediate' });
  saver.schedule(latest);
  await advance(100);
  assert.equal(writes.length, 1);
  // The response is authoritative even if the revision skips a number.
  writes[0].record.revision = 7;
  writes[0].succeed();
  await settle();
  await advance(50);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].snapshot, latest);
  assert.equal(writes[1].revision, writes[0].record.revision);
  writes[1].succeed();
  await settle();
  assert.deepEqual(
    saved.map(({ snapshot }) => snapshot),
    [first, latest],
  );
});

test('flush saves immediately and waits for undo during the first write to reach the server', async (t) => {
  const { saver, writes, advance } = setup(t);
  saver.schedule(first);
  let finished = false;
  const flushing = saver.flush().finally(() => {
    finished = true;
  });
  await settle();
  assert.equal(writes.length, 1);
  saver.schedule(original);
  writes[0].succeed();
  await settle();
  assert.equal(finished, false);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].snapshot, original);
  assert.equal(writes[1].revision, 5);
  writes[1].succeed();
  assert.equal(await flushing, true);
  await advance(700);
  assert.equal(writes.length, 2);
});

test('a failed save pauses autosave until an explicit retry of the latest draft', async (t) => {
  const { saver, writes, saved, errors, advance } = setup(t, { saved: undefined, revision: 0 });
  saver.schedule(first);
  const flushing = saver.flush();
  await settle();
  const error = new Error('Could not connect');
  writes[0].reject(error);
  assert.equal(await flushing, false);
  assert.deepEqual(errors, [error]);
  assert.equal(saved.length, 0);
  saver.schedule(latest);
  await advance(5000);
  assert.equal(writes.length, 1);
  const retry = saver.flush();
  await settle();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].snapshot, latest);
  assert.equal(writes[1].revision, 0);
  writes[1].succeed();
  assert.equal(await retry, true);
  assert.equal(saved[0].snapshot, latest);
});

test('an automatic save failure retains edits queued during the request for retry', async (t) => {
  const { saver, writes, errors, advance } = setup(t);
  saver.schedule(first);
  await advance(700);
  saver.schedule(latest);
  writes[0].reject(new Error('Offline'));
  await settle();
  await advance(1400);
  assert.equal(errors.length, 1);
  assert.equal(writes.length, 1);
  const retry = saver.flush();
  await settle();
  assert.equal(writes[1].snapshot, latest);
  assert.equal(writes[1].revision, 4);
  writes[1].succeed();
  assert.equal(await retry, true);
});

test('retry works without another edit and resumes automatic saves', async (t) => {
  const { saver, writes, advance } = setup(t);
  saver.schedule(first);
  await advance(700);
  writes[0].reject(new Error('Offline'));
  await settle();
  await advance(1400);
  assert.equal(writes.length, 1);
  const retry = saver.flush();
  await settle();
  assert.equal(writes[1].snapshot, first);
  writes[1].succeed();
  assert.equal(await retry, true);
  saver.schedule(latest);
  await advance(700);
  assert.equal(writes[2].snapshot, latest);
  assert.equal(writes[2].revision, 5);
  writes[2].succeed();
  await settle();
});

test('pause stops the timer while preserving the draft for an explicit flush', async (t) => {
  const { saver, writes, advance } = setup(t);
  saver.schedule(first);
  saver.pause();
  saver.flushIfScheduled();
  await advance(700);
  assert.equal(writes.length, 0);
  const flushing = saver.flush();
  await settle();
  assert.equal(writes[0].snapshot, first);
  writes[0].succeed();
  assert.equal(await flushing, true);
});

test('cancel clears a pending timer', async (t) => {
  const { saver, writes, advance } = setup(t);
  saver.schedule(first);
  saver.cancel();
  await advance(700);
  assert.equal(writes.length, 0);
});

test('cancel during a write prevents the queued edit from being sent after teardown', async (t) => {
  const { saver, writes, advance } = setup(t);
  saver.schedule(first);
  await advance(700);
  saver.schedule(latest);
  saver.cancel();
  writes[0].succeed();
  await settle();
  await advance(700);
  assert.equal(writes.length, 1);
});

test('a failed discard keeps edits available for an explicit save only', async (t) => {
  const { saver, writes, advance } = setup(t);
  saver.schedule(first);
  saver.pause();
  saver.schedule(latest, { automatic: false });
  saver.flushIfScheduled();
  await advance(1400);
  assert.equal(writes.length, 0);
  const flushing = saver.flush();
  assert.equal(writes[0].snapshot, latest);
  writes[0].succeed();
  assert.equal(await flushing, true);
});
