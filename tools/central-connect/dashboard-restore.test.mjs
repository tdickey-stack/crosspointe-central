import assert from 'node:assert/strict';
import test from 'node:test';
import {fictionalHistory} from './dashboard-history.mjs';
import {examples, registrationPreview} from './dashboard-registration.mjs';
import {latest} from './dashboard-model.mjs';

const base = fictionalHistory();
const submission = (label, minutes = 30) => ({contact:examples.find(guest=>guest.label === label),
  minutes, adult:true, choices:{visits:true,email:true,sms:false}});
const revision = preview => preview.snapshot().revision;
const change = (preview, action, extra) => assert.deepEqual(preview.change({revision:revision(preview),action,...extra}),{});
const row = (preview, id) => preview.snapshot().registrations.find(entry=>entry.id === id);
const afterJson = state => JSON.parse(JSON.stringify(state));

test('restores directory edits, activity, paused matching and attendance through JSON',()=>{
  const preview = registrationPreview(base);
  const initial = preview.snapshot();
  const devon = initial.registrations.find(r=>r.contact.firstName === 'Devon').id;
  const morgan = initial.registrations.find(r=>r.contact.firstName === 'Morgan').id;
  const jordan = initial.registrations.find(r=>r.contact.firstName === 'Jordan').id;
  change(preview,'reactivate',{id:devon,personId:'p10'});
  change(preview,'approve',{id:devon,field:'email'});
  change(preview,'decline',{id:devon,field:'phone'});
  change(preview,'dismiss',{id:morgan});
  const first = preview.register(submission('New guest'),latest);
  change(preview,'directory',{online:false});
  const second = preview.register(submission('New guest',15),latest);
  const uniqueContact = {firstName:'Unused',lastName:'Example',email:'unused@example.net',phone:'6155550193'};
  const withdrawn = preview.register({...submission('New guest'),contact:uniqueContact},latest);
  assert.deepEqual(preview.withdraw(withdrawn,revision(preview)),{});

  const saved = afterJson(preview.saveState());
  assert.equal(saved.sessions.length,10);
  assert.equal(saved.directory.sequence,11);
  assert.doesNotMatch(JSON.stringify(saved),/unused@example\.net|6155550193|Unused Example|demo-/);
  const reopened = registrationPreview(base,saved);
  assert.deepEqual(reopened.snapshot(),preview.snapshot());
  assert.deepEqual(reopened.saveState(),saved);
  assert.equal(row(reopened,devon).reactivated,true);
  assert.equal(row(reopened,morgan).status,'dismissed');
  assert.deepEqual(row(reopened,jordan).updates,['email']);
  assert.equal(row(reopened,second).status,'pending');
  assert.deepEqual(reopened.snapshot().profiles.get('p10').emails,['devon@example.com','devon.new@example.com']);
  assert.deepEqual(reopened.snapshot().profiles.get('p10').phones,['6155550114']);
  assert.ok(reopened.withdraw(first,initial.revision).error);
  assert.deepEqual(reopened.withdraw(first,revision(reopened)),{});
  assert.equal(row(reopened,first),undefined);
  assert.ok(!reopened.snapshot().attendance.visits.some(visit=>visit.device === 'registration-9'));
  change(reopened,'directory',{online:true});
  assert.equal(row(reopened,second).personId,row(preview,first).personId);
  const next = reopened.register(submission('New guest'),latest);
  assert.equal(next,'R-012');
  assert.equal(row(reopened,next).visit.device,'registration-12');
  assert.equal(row(reopened,next).personId,row(reopened,second).personId);
  assert.deepEqual(registrationPreview(base,afterJson(reopened.saveState())).snapshot(),reopened.snapshot());
});

test('restores an intentionally empty registration list and isolates saved data from live state',()=>{
  const preview = registrationPreview(base);
  for (const row of preview.snapshot().registrations) {
    assert.deepEqual(preview.withdraw(row.id,revision(preview)),{});
  }
  const saved = afterJson(preview.saveState());
  const restored = registrationPreview(base,saved);
  assert.deepEqual(restored.snapshot(),preview.snapshot());
  assert.equal(restored.snapshot().registrations.length,0);
  const created = restored.register(submission('New guest'),latest);
  assert.equal(created,'R-009');
  const original = restored.saveState();
  saved.directory.profiles[0].emails.length = 0;
  saved.directory.history[0].action = 'Changed';
  const exported = restored.saveState();
  exported.directory.rows[0].contact.firstName = 'Changed';
  exported.sessions[0].minutes = 0;
  assert.deepEqual(restored.saveState(),original);
});

test('rejects incomplete or inconsistent saves instead of seeding a new preview',()=>{
  const original = registrationPreview(base).saveState();
  const changes = [
    state=>delete state.sessions,
    state=>state.sessions.pop(),
    state=>state.sessions[0].id = state.sessions[1].id,
    state=>state.sessions[0].device = state.sessions[1].device,
    state=>state.sessions[0].date = '2026-02-30',
    state=>state.sessions[0].start = -5,
    state=>state.sessions[0].minutes = 19,
    state=>state.directory.sequence++,
    state=>state.directory.revision++,
    state=>state.directory.online = false,
    state=>state.directory.rows[1].id = state.directory.rows[0].id,
    state=>state.directory.rows[4].personId = 'p8',
    state=>state.directory.rows[0].candidates[0].id = 'missing',
    state=>state.directory.rows[0].contact.email = 'guest@live.test',
    state=>state.directory.profiles[0].phones.push('6155550200'),
    state=>state.directory.profiles[1].id = state.directory.profiles[0].id,
    state=>state.directory.history[0].registrationId = 'R-011',
    state=>state.directory.history[0].contact = {email:'guest@example.com'},
  ];
  for (const corrupt of changes) {
    const modified = structuredClone(original);
    corrupt(modified);
    assert.throws(()=>registrationPreview(base,modified),/Invalid saved fictional registrations/);
  }
  for (const invalid of [null,[],{},'']) {
    assert.throws(()=>registrationPreview(base,invalid),/Invalid saved fictional registrations/);
  }
});
