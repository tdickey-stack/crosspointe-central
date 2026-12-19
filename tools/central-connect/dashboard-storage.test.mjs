import assert from 'node:assert/strict';
import test from 'node:test';
import {fictionalHistory} from './dashboard-history.mjs';
import {examples} from './dashboard-registration.mjs';
import {indexHistory, latest, summarize, trailing} from './dashboard-model.mjs';
import {dashboardWeeks} from './dashboard-weeks.mjs';
import {DashboardSaveError, openBrowserDashboard, openDashboard} from './dashboard-storage.mjs';

const base = fictionalHistory();
const key = 'fictional-test';
const guest = {adult: true, contact: examples.find(e => e.label === 'New guest'),
  minutes: 30, choices: {visits: true, email: true, sms: false}};
function fixture() {
  const values = new Map();
  const storage = {
    getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
  };
  let time = 100;
  return {values, storage, reopen: () => openDashboard(base, {getStorage: () => storage, key, now: () => ++time})};
}
const change = (app, action, fields) => app.change({action, revision: app.snapshot().revision, ...fields});
const totals = app => {
  const {minimum, range} = app.getState().settings;
  return summarize(indexHistory(app.snapshot().attendance, minimum), range).totals;
};

test('each action is saved before returning, including submissions closed before the success dialog is dismissed', () => {
  const {reopen, values} = fixture();
  const app = reopen();
  assert.equal(totals(app).unique, 724);
  const id = app.register(guest, latest);
  const restored = reopen();
  assert.equal(restored.snapshot().registrations[0].id, id);
  assert.equal(restored.snapshot().registrations[0].email, true);
  assert.equal(totals(restored).unique, 725);
  restored.register(guest, latest);
  assert.equal(totals(reopen()).unique, 725);
  assert.equal(totals(reopen()).personDays, 7478);
  assert.equal(dashboardWeeks(reopen().snapshot().attendance).at(-1).week.totals.unique, 421);
  assert.doesNotMatch(values.get(key), /"attendance"|"visits":\[/);
  assert.ok(values.get(key).length < 400000);
});

test('approved and declined updates, resolved and pending registrations and filters persist across launches', () => {
  const {reopen} = fixture();
  const app = reopen();
  const row = app.snapshot().registrations.find(r => r.contact.firstName === 'Devon');
  const id = row.id;
  assert.deepEqual(change(app, 'reactivate', {id, personId: 'p10'}), {});
  assert.deepEqual(change(app, 'approve', {id, field: 'email'}), {});
  assert.deepEqual(change(app, 'decline', {id, field: 'phone'}), {});
  assert.deepEqual(change(app, 'directory', {online:false}), {});
  app.register(guest, latest);
  const settings = {minimum: 30, range: trailing(26), unit: 'month', cutoff: '2026-12-05',
    forgotten: [row.visit.device, base.people[0].devices[0]]};
  app.configure(settings);
  const restored = reopen();
  assert.deepEqual(restored.getState(), app.getState());
  assert.deepEqual(restored.getState().settings, settings);
  const state = restored.snapshot();
  assert.deepEqual(state.profiles.get('p10').emails, ['devon@example.com','devon.new@example.com']);
  assert.deepEqual(state.profiles.get('p10').phones, ['6155550114']);
  assert.deepEqual(state.registrations.find(r => r.id === id).updates, []);
  assert.deepEqual(state.history, app.snapshot().history);
  assert.equal(state.online, false);
  assert.equal(state.registrations[0].status, 'pending');
  assert.deepEqual(totals(app), totals(restored));
  assert.deepEqual(change(restored, 'directory', {online:true}), {});
  assert.equal(reopen().snapshot().registrations[0].status, 'new');
  assert.deepEqual(restored.withdraw(id, restored.snapshot().revision), {});
  assert.deepEqual(reopen().getState().settings.forgotten, [base.people[0].devices[0]]);
  assert.ok(!reopen().snapshot().registrations.some(r => r.id === id));
});

test('quota failures roll back registration, review and settings instead of claiming a save', () => {
  const {reopen, storage, values} = fixture();
  const app = reopen();
  const saved = values.get(key);
  const write = storage.setItem;
  storage.setItem = () => {throw Error('quota');};
  assert.throws(() => app.register(guest, latest), DashboardSaveError);
  assert.equal(app.getState().issue, 'failed');
  assert.ok(change(app, 'approve', {id: 'R-002', field: 'phone'}).error);
  assert.ok(app.configure({minimum: 45}).error);
  assert.equal(app.getState().settings.minimum, 20);
  assert.equal(app.snapshot().registrations.length, 8);
  assert.deepEqual(app.snapshot().profiles.get('p3').phones, []);
  assert.equal(saved, values.get(key));
  storage.setItem = write;
  assert.equal(app.register(guest, latest), 'R-009');
  assert.equal(app.getState().issue, null);
  assert.equal(reopen().snapshot().registrations.length, 9);
});

test('an older window cannot overwrite or reset a newer save', () => {
  const {reopen, values} = fixture();
  const app = reopen(), stale = reopen();
  app.register(guest, latest);
  const latestSave = values.get(key);
  assert.ok(stale.configure({minimum: 30}).error);
  assert.equal(stale.getState().issue, 'conflict');
  assert.ok(stale.reset().error);
  assert.throws(() => stale.register(guest, latest), DashboardSaveError);
  assert.equal(values.get(key), latestSave);
  assert.equal(reopen().snapshot().registrations.length, 9);
});

test('browser writes for two windows use one exclusive lock and a stale writer never reports success', async () => {
  const {storage, reopen} = fixture();
  let active = false;
  let queue = Promise.resolve();
  const locks = {
    request(name, task) {
      assert.equal(name, key);
      const result = queue.then(() => {
        active = true;
        try { return task(); }
        finally { active = false; }
      });
      queue = result.catch(() => {});
      return result;
    },
  };
  const set = storage.setItem;
  storage.setItem = (k, value) => {
    assert.ok(active);
    set(k, value);
  };
  const open = () => openBrowserDashboard(base, {getStorage: () => storage, key, locks});
  const [first, second] = await Promise.all([open(), open()]);
  const [saved, rejected] = await Promise.allSettled([first.register(guest, latest), second.register(guest, latest)]);
  assert.equal(saved.value, 'R-009');
  assert.ok(rejected.reason instanceof DashboardSaveError);
  assert.equal(second.getState().issue, 'conflict');
  assert.equal(reopen().snapshot().registrations.length, 9);
});

test('unreadable or unknown saves stay untouched until an explicit reset of this dashboard only', () => {
  const {reopen, values} = fixture();
  reopen();
  const valid = JSON.parse(values.get(key));
  values.set('other', 'unrelated');
  for (const broken of ['{', 'null', JSON.stringify({...valid, schema: 99}),
    JSON.stringify({...valid, settings: {...valid.settings, range:{start: latest, end: '2026-02-30'}}}),
    JSON.stringify({...valid, settings: {...valid.settings, minimum: -1}}),
    JSON.stringify({...valid, saved: {...valid.saved, sessions: []}})]) {
    values.set(key, broken);
    const app = reopen();
    assert.equal(app.getState().issue, 'invalid');
    assert.ok(app.configure({minimum: 30}).error);
    assert.equal(values.get(key), broken);
    assert.deepEqual(app.reset(), {});
    assert.equal(reopen().getState().issue, null);
    assert.equal(reopen().snapshot().registrations.length, 8);
    assert.equal(values.get('other'), 'unrelated');
  }
});

test('storage access denial cannot produce a false saved state', () => {
  const app = openDashboard(base, {getStorage() {throw Error('disabled');}, key});
  assert.equal(app.getState().issue, 'unavailable');
  assert.equal(app.getState().savedAt, null);
  assert.throws(() => app.register(guest, latest), DashboardSaveError);
  assert.ok(app.reset().error);
});
