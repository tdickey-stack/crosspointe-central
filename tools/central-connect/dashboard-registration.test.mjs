import assert from 'node:assert/strict';
import test from 'node:test';
import {fictionalHistory} from './dashboard-history.mjs';
import {csv, indexHistory, latest, minimums, series, summarize, trailing} from './dashboard-model.mjs';
import {dashboardWeeks} from './dashboard-weeks.mjs';
import {examples, needsAction, needsMatch, registrationPreview} from './dashboard-registration.mjs';

const base = fictionalHistory();
const sample = label => examples.find(s => s.label === label);
const submission = label => ({contact: sample(label), minutes: 20, adult: true, choices: {visits: true, email: false, sms: false}});
const totals = (attendance, min = 20) => summarize(indexHistory(attendance, min), trailing(12)).totals;
const apply = (preview, change) => {
  assert.deepEqual(preview.change({revision: preview.snapshot().revision, ...change}), {});
  return preview.snapshot();
};

test('starter registrations share historical identities without changing baseline figures at any minimum', () => {
  const preview = registrationPreview(base);
  const {attendance, registrations, profiles} = preview.snapshot();
  assert.equal(registrations.filter(needsAction).length, 6);
  assert.equal(registrations.filter(needsMatch).length, 4);
  assert.equal(profiles.get('p2').status, 'inactive');
  assert.equal(registrations.find(r => r.contact.firstName === 'Riley').personId, 'adult-4');
  assert.deepEqual(profiles.get('adult-4').emails, ['riley.stone@example.com']);
  assert.deepEqual(profiles.get('p1').emails, ['jordan@example.com']);
  assert.deepEqual(profiles.get('p3').phones, []);
  assert.equal(attendance.people.length, base.people.length);
  for (const min of minimums) assert.deepEqual(totals(attendance, min), totals(base, min));
  const visit = attendance.visits.find(v => v.device === registrations.at(-1).visit.device);
  const minutes = visit.minutes;
  visit.minutes = 0;
  attendance.visits[0].minutes = 0;
  assert.equal(preview.snapshot().registrations.at(-1).visit.minutes, minutes);
  assert.ok(base.visits[0].minutes > 0);
});

test('profile resolution, correction and dismissal change only the submitted visit across People, reports and Scoreboard', () => {
  const preview = registrationPreview(base);
  const {registrations, attendance} = preview.snapshot();
  const {id, visit} = registrations.find(r => r.contact.firstName === 'John');
  const before = totals(attendance);
  assert.equal(before.unique, 724);
  assert.ok(!attendance.visits.some(v => v.device === visit.device));
  const linked = apply(preview, {id, action: 'link', personId: 'p6'});
  assert.equal(totals(linked.attendance).unique, before.unique + 1);
  assert.equal(totals(linked.attendance).personDays, before.personDays + 1);
  assert.deepEqual(linked.profiles.get('p6').phones, ['6155550107']);
  assert.deepEqual(linked.registrations.find(r => r.id === id).updates, ['phone']);
  assert.equal(dashboardWeeks(linked.attendance).at(-1).week.totals.unique, 421);
  const index = indexHistory(linked.attendance, 20);
  const exported = csv(summarize(index, trailing(12)), series(index, trailing(12), 'week'), 'week', 20);
  assert.match(exported, /20,725,118,607,7478,/);
  assert.doesNotMatch(exported, /John|@|555010|registration-/);
  const reopened = apply(preview, {id, action: 'reopen'});
  assert.deepEqual(totals(reopened.attendance), before);
  // Jordan already qualified on this day, so attributing another phone changes no counts.
  const relinked = apply(preview, {id, action: 'link', personId: 'p1'});
  assert.deepEqual(totals(relinked.attendance), before);
  assert.deepEqual(relinked.attendance.visits.find(v => v.device === visit.device), visit);
  apply(preview, {id, action: 'reopen'});
  const dismissed = apply(preview, {id, action: 'dismiss'});
  assert.deepEqual(totals(dismissed.attendance), before);
  assert.ok(!dismissed.attendance.visits.some(v => v.device === visit.device));
});

test('new fictional profiles deduplicate across phones, honor date, duration and withdrawal, and reset between previews', () => {
  const preview = registrationPreview(base);
  const input = submission('New guest');
  const start = preview.snapshot();
  const id = preview.register({...input, choices: {...input.choices, sms: true}}, latest);
  const second = preview.register({...input, minutes: 15}, latest);
  const state = preview.snapshot();
  assert.equal(state.profiles.size, start.profiles.size + 1);
  assert.equal(state.registrations[0].personId, state.registrations[1].personId);
  assert.equal(state.registrations[1].sms, true);
  assert.equal(state.registrations[0].sms, false);
  assert.equal(totals(state.attendance, 15).unique, totals(base, 15).unique + 1);
  assert.equal(totals(state.attendance, 30).unique, totals(base, 30).unique);
  assert.ok(preview.withdraw(id, start.revision).error);
  assert.deepEqual(preview.withdraw(id, state.revision), {});
  assert.deepEqual(totals(preview.snapshot().attendance), totals(base));
  assert.equal(preview.snapshot().registrations[0].id, second);
  preview.register(input, '2026-03-08');
  const history = preview.snapshot().attendance;
  assert.deepEqual(totals(history), totals(base));
  assert.equal(dashboardWeeks(history).find(r => r.week.sunday === '2026-03-08').week.days[0].unique,
    indexHistory(base, 20).days.get('2026-03-08').size + 1);
  assert.equal(registrationPreview(base).snapshot().profiles.size, start.profiles.size);
});

test('refuses real domains, missing consent and unsupported visit dates or durations without modifying the preview', () => {
  const preview = registrationPreview(base);
  const input = submission('New guest');
  const {revision} = preview.snapshot();
  for (const bad of [{adult: false}, {choices: {...input.choices, visits: false}}, {minutes: 18},
    {contact: {...input.contact, email: 'guest@invalid.test'}}, {contact: {...input.contact, phone: '6155550999'}}]) {
    assert.throws(() => preview.register({...input, ...bad}, latest));
  }
  for (const date of ['2026-02-30', '2026-12-13', '2025-12-13']) assert.throws(() => preview.register(input, date));
  assert.equal(preview.snapshot().revision, revision);
});

test('paused directory retries in order and manual contact changes remain separate from activation', () => {
  const preview = registrationPreview(base);
  const initial = apply(preview, {action:'directory', online:false});
  preview.register(submission('New guest'), latest);
  preview.register(submission('New guest'), latest);
  assert.deepEqual(totals(preview.snapshot().attendance), totals(base));
  const resumed = apply(preview, {action:'directory', online:true});
  assert.equal(resumed.profiles.size, initial.profiles.size + 1);
  assert.deepEqual(resumed.registrations.slice(0, 2).map(row => row.status), ['matched', 'new']);
  const id = resumed.registrations.find(r => r.contact.firstName === 'Devon').id;
  const reactivated = apply(preview, {action:'reactivate', id, personId:'p10'});
  assert.equal(reactivated.profiles.get('p10').status, 'active');
  assert.deepEqual(reactivated.profiles.get('p10').emails, ['devon@example.com']);
  apply(preview, {action:'approve', id, field:'email'});
  const updated = apply(preview, {action:'decline', id, field:'phone'});
  assert.deepEqual(updated.profiles.get('p10').emails, ['devon@example.com', 'devon.new@example.com']);
  assert.deepEqual(updated.profiles.get('p10').phones, ['6155550114']);
  preview.register(submission('Inactive profile'), latest);
  assert.equal(preview.snapshot().profiles.get('p2').status, 'active');
});
