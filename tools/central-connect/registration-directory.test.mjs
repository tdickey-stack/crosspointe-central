import test from 'node:test';
import assert from 'node:assert/strict';
import {createDashboardStore} from './registration-directory.mjs';
import {createRegistrationStore} from './registration-store.mjs';
import {sampleProfiles,samples} from './registration-samples.mjs';

const sample = label => samples.find(guest=>guest.label === label);
const now = () => Date.parse('2026-12-17T17:00:00Z');
const submission = (device,label) => ({device,contact:sample(label),choices:{visits:true,email:false,sms:false}});
const staff = (store,action,input={}) => store.change({revision:store.snapshot().revision,action,...input});

test('dashboard and server produce the same directory decisions, revision and activity',()=>{
  const dashboard = createDashboardStore({now});
  const server = createRegistrationStore({now,simulated:false});
  for (const store of [dashboard,server]) {
    assert.deepEqual(staff(store,'directory',{online:false}),{});
    const first = store.register(submission('phone-a','New guest'));
    const second = store.register(submission('phone-b','New guest'));
    const review = store.register(submission('phone-c','Inactive, name only'));
    assert.deepEqual(staff(store,'directory',{online:true}),{});
    const stale = store.snapshot().revision;
    assert.deepEqual(staff(store,'reactivate',{id:review,personId:'p10'}),{});
    assert.equal(store.change({revision:stale,action:'approve',id:review,field:'phone'}).stale,true);
    assert.deepEqual(staff(store,'decline',{id:review,field:'email'}),{});
    assert.deepEqual(staff(store,'approve',{id:review,field:'phone'}),{});
    const rows = store.snapshot().registrations;
    assert.equal(rows.find(r=>r.id === first).personId,'p11');
    assert.equal(rows.find(r=>r.id === second).personId,'p11');
    store.withdraw('phone-b');
  }
  const {totals,...serverDirectory} = server.snapshot();
  assert.deepEqual(dashboard.snapshot(),serverDirectory);
});

test('dashboard clones its seed directory and assigns a free ID with custom sample fixtures',()=>{
  const initialProfiles = [
    ...sampleProfiles(),
    {id:'adult-12',firstName:'Addison',lastName:'Hale',emails:[],phones:[],status:'active',child:false},
    {id:'p13',firstName:'Jules',lastName:'Webb',emails:[],phones:[],status:'active',child:false},
  ];
  const store = createDashboardStore({now,initialProfiles});
  const copy = store.snapshot();
  copy.profiles[1].emails.length = 0;
  assert.deepEqual(store.snapshot().profiles,initialProfiles);
  store.register(submission('returning','Inactive profile'));
  const guest = store.register(submission('first-time','New guest'));
  const {profiles, registrations} = store.snapshot();
  assert.equal(initialProfiles[1].status,'inactive');
  assert.equal(profiles[1].status,'active');
  assert.equal(initialProfiles.length,12);
  assert.equal(profiles.length,13);
  assert.equal(new Set(profiles.map(p=>p.id)).size,13);
  assert.equal(registrations.find(r=>r.id === guest).personId,'p14');
});

test('dashboard requires reserved contacts and preserves the first consent on replay',()=>{
  const store = createDashboardStore({now});
  const input = submission('browser-admission','Different phone');
  assert.throws(()=>store.register({...input,contact:{...input.contact,email:'guest@live.test'}}),/fictional/);
  assert.throws(()=>store.register({...input,choices:{...input.choices,visits:false}}),/fictional/);
  assert.equal(store.available(),true);
  const id = store.register(input);
  const state = store.snapshot();
  assert.equal(store.register({...input,choices:{visits:true,email:true,sms:true}}),id);
  assert.deepEqual(store.snapshot(),state);
  assert.equal(state.registrations[0].minutes,0);
  assert.doesNotMatch(JSON.stringify(state),/browser-admission|phoneState/);
});
