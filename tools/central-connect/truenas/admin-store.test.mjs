import assert from 'node:assert/strict';
import {chmodSync, linkSync, lstatSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {pilotReport} from '../reporting.mjs';
import {sampleWeek} from '../sample-week.mjs';
import {openAdminStore} from './admin-store.mjs';

function privateDirectory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'connect-admin-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

function withStore(t) {
  const dir = privateDirectory(t);
  const store = openAdminStore(dir);
  t.after(() => store.close());
  return {dir, store};
}

test('seeds the fictional roster and sessions, and preserves settings across opens', t => {
  const {dir, store} = withStore(t);
  const initial = store.snapshot();
  assert.equal(initial.schema, 2);
  assert.equal(initial.minimumMinutes, 20);
  assert.equal(initial.devices.length, 64);
  assert.deepEqual(initial.devices[0], {device: 'phone-0', participant: 'adult-0', paused: false});
  assert.ok(initial.devices.some(row => row.device === 'tablet-0' && row.participant === 'adult-0'));
  assert.deepEqual(initial.audit, []);
  assert.deepEqual(JSON.parse(JSON.stringify(initial)), initial);
  assert.equal(lstatSync(join(dir, 'admin.sqlite')).mode & 0o777, 0o600);

  const sample = sampleWeek();
  const minutes = 60_000;
  assert.deepEqual(initial.visits.find(row => row.device === 'phone-0'), {
    device: 'phone-0', participant: 'adult-0',
    start: sample.snapshots[0].at + 9 * 60 * minutes,
    end: sample.snapshots[0].at + (9 * 60 + 15) * minutes,
  });

  store.setMinimum(30);
  store.setMinimum(30);
  store.setPaused('phone-55', true);
  store.setPaused('phone-55', true);
  const updated = store.snapshot();
  assert.equal(updated.minimumMinutes, 30);
  assert.ok(updated.devices.find(row => row.device === 'phone-55').paused);
  assert.deepEqual(updated.visits, initial.visits);
  assert.deepEqual(updated.audit.map(({at, ...event}) => event), [
    {action: 'pause', target: 'phone-55'}, {action: 'minimum', target: '30'},
  ]);
  assert.ok(updated.audit.every(row => Number.isSafeInteger(row.at)));
  store.close();
  assert.throws(() => store.check(), /closed/);

  const reopened = openAdminStore(dir);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.snapshot(), updated);
  reopened.setPaused('phone-55', false);
  assert.equal(reopened.snapshot().audit[0].action, 'resume');
  assert.ok(!reopened.snapshot().devices.find(row => row.device === 'phone-55').paused);
  reopened.check();
});

test('reports match the fictional calculator for every threshold and gap', t => {
  const {store} = withStore(t);
  for (const minimumMinutes of [10, 20, 30, 45]) {
    for (const gap of [false, true]) {
      assert.deepEqual(store.report(minimumMinutes, gap), pilotReport(sampleWeek({minimumMinutes, gap})));
    }
  }
});

test('pausing and resuming exclude and restore a device while retaining its fictional sessions', t => {
  const {dir, store} = withStore(t);
  const otherStore = openAdminStore(dir);
  t.after(() => otherStore.close());
  const original = store.report(20, false);
  const visits = store.snapshot().visits;
  store.setPaused('phone-55', true);
  const paused = otherStore.report(20, false);
  assert.equal(paused.week.totals.unique, original.week.totals.unique - 1);
  assert.equal(paused.week.totals.otherDaysOnly, original.week.totals.otherDaysOnly - 1);
  assert.deepEqual(otherStore.snapshot().visits, visits);
  assert.deepEqual(otherStore.report(20, true).observations, []);
  otherStore.setPaused('phone-55', false);
  assert.deepEqual(store.report(20, false), original);
});

test('invalid settings and fictional device mutations leave the store unchanged', t => {
  const {store} = withStore(t);
  const previous = store.snapshot();
  for (const invalid of ['20', null, false, 25, 30.5, NaN, Infinity, {}]) {
    assert.throws(() => store.setMinimum(invalid), /Invalid minimum/);
    assert.throws(() => store.report(invalid, false), /Invalid minimum/);
  }
  assert.throws(() => store.report(20, 0), /Invalid gap/);
  assert.throws(() => store.setPaused('phone-0', 'true'), /Invalid device or pause state/);
  assert.throws(() => store.setPaused(0, true), /Invalid device or pause state/);
  assert.throws(() => store.setPaused('phone-56', true), /Unknown sample device/);
  assert.deepEqual(store.snapshot(), previous);
});

test('a failed audit write rolls back the associated settings and pause change', t => {
  const {dir, store} = withStore(t);
  const before = store.snapshot();
  const fixture = new DatabaseSync(join(dir, 'admin.sqlite'));
  fixture.exec(`
    CREATE TRIGGER reject_audit BEFORE INSERT ON audit BEGIN
      SELECT RAISE (ABORT, 'simulated failure');
    END;
  `);
  fixture.close();
  assert.throws(() => store.setMinimum(30), /simulated failure/);
  assert.throws(() => store.setPaused('phone-0', true), /simulated failure/);
  assert.deepEqual(store.snapshot(), before);
});

test('rejects unsafe state paths, files and sidecars', t => {
  const dir = privateDirectory(t);
  const path = join(dir, 'admin.sqlite');
  const otherPath = join(dir, 'other.sqlite');
  assert.throws(() => openAdminStore('relative'), /absolute/);
  assert.throws(() => openAdminStore('/'), /dedicated/);
  chmodSync(dir, 0o755);
  assert.throws(() => openAdminStore(dir), /private/);
  chmodSync(dir, 0o700);
  symlinkSync(dir, join(dir, 'linked-dir'));
  assert.throws(() => openAdminStore(join(dir, 'linked-dir')), /private/);
  writeFileSync(otherPath, '', {mode: 0o600});
  symlinkSync(otherPath, path);
  assert.throws(() => openAdminStore(dir), /private/);
  rmSync(path);
  linkSync(otherPath, path);
  assert.throws(() => openAdminStore(dir), /private/);
  rmSync(path);
  const store = openAdminStore(dir);
  t.after(() => store.close());
  chmodSync(path, 0o644);
  assert.throws(() => store.check(), /private/);
  chmodSync(path, 0o600);
  symlinkSync(otherPath, path + '-wal');
  assert.throws(() => store.check(), /private/);
  assert.throws(() => openAdminStore(dir), /private/);
  rmSync(path + '-wal');
  store.check();
});

test('refuses a database written by an unsupported migration version', t => {
  const {dir, store} = withStore(t);
  store.close();
  const fixture = new DatabaseSync(join(dir, 'admin.sqlite'));
  fixture.exec('PRAGMA user_version = 3');
  fixture.close();
  assert.throws(() => openAdminStore(dir), /Unsupported admin database/);
});


test('refuses to migrate a version 1 database owned by another application', t => {
  const {dir, store} = withStore(t);
  store.close();
  const fixture = new DatabaseSync(join(dir, 'admin.sqlite'));
  fixture.exec(`
    ALTER TABLE audit DROP COLUMN actor;
    PRAGMA user_version = 1;
    PRAGMA application_id = 0;
  `);
  fixture.close();
  assert.throws(() => openAdminStore(dir), /Unsupported admin database/);
});

test('migrates version 1 and attributes later changes to their respective actors', t => {
  const {dir, store} = withStore(t);
  store.setMinimum(30);
  store.setPaused('phone-55', true);
  const before = store.snapshot();
  store.close();

  const fixture = new DatabaseSync(join(dir, 'admin.sqlite'));
  fixture.exec('ALTER TABLE audit DROP COLUMN actor; PRAGMA user_version = 1;');
  fixture.close();

  const admin = openAdminStore(dir, {actor: 'connect-admin'});
  t.after(() => admin.close());
  assert.deepEqual(admin.snapshot(), {
    ...before,
    audit: before.audit.map(event => ({...event, actor: 'local-preview'})),
  });
  const otherAdmin = openAdminStore(dir, {actor: 'another-admin'});
  t.after(() => otherAdmin.close());
  const preview = openAdminStore(dir);
  t.after(() => preview.close());
  admin.setPaused('phone-55', false);
  otherAdmin.setMinimum(45);
  preview.setPaused('phone-55', true);
  const {audit} = admin.snapshot();
  assert.deepEqual(audit.slice(0, 3).map(({at, ...event}) => event), [
    {action: 'pause', target: 'phone-55', actor: 'local-preview'},
    {action: 'minimum', target: '45', actor: 'another-admin'},
    {action: 'resume', target: 'phone-55', actor: 'connect-admin'},
  ]);
  assert.deepEqual(preview.snapshot().audit, audit.map(({actor, ...event}) => event));
});

test('a failed version 1 migration rolls back the audit column and schema version', t => {
  const {dir, store} = withStore(t);
  store.setMinimum(30);
  store.close();

  const path = join(dir, 'admin.sqlite');
  const fixture = new DatabaseSync(path);
  fixture.exec(`
    ALTER TABLE audit DROP COLUMN actor;
    PRAGMA user_version = 1;
    DELETE FROM settings;
  `);
  fixture.close();

  assert.throws(() => openAdminStore(dir, {actor: 'connect-admin'}), /Invalid minimum/);
  const after = new DatabaseSync(path);
  t.after(() => after.close());
  assert.equal(after.prepare('PRAGMA user_version').get().user_version, 1);
  assert.ok(!after.prepare('PRAGMA table_info(audit)').all().some(column => column.name === 'actor'));
  assert.equal(after.prepare('SELECT minimum_minutes FROM audit').get().minimum_minutes, 30);
});

test('rejects invalid actors before creating an admin database', t => {
  const dir = privateDirectory(t);
  for (const actor of [null, 42, '', 'aa', 'a'.repeat(41), 'UPPER', 'ab_c', 'abc\n', 'abç', 'abc\0']) {
    assert.throws(() => openAdminStore(dir, {actor}), /Invalid audit actor/);
  }
  assert.throws(() => lstatSync(join(dir, 'admin.sqlite')), {code: 'ENOENT'});
});
