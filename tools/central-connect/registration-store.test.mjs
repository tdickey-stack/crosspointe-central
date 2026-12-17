import test from 'node:test';
import assert from 'node:assert/strict';
import {createRegistrationStore} from './registration-store.mjs';
import {sampleProfiles,samples,fictionalContact} from './registration-samples.mjs';

const sample = label=>samples.find(s=>s.label === label);
function fixture(simulated=true) {
  let t = Date.parse('2026-12-17T17:00:00Z'), deviceNumber=0;
  const store = createRegistrationStore({now:()=>t,simulated});
  const state = store.snapshot;
  const register = (contact,device='device-'+ ++deviceNumber,opts={})=>store.register({
    contact:typeof contact==='string'?sample(contact):contact,device,choices:{email:false,sms:false,visits:true,...opts}});
  const row = id=>state().registrations.find(r=>r.id===id);
  const profile = id=>state().profiles.find(r=>r.id===id);
  const change = input=>store.change({revision:state().revision,...input});
  return {store,state,register,row,profile,change,advance:ms=>{t+=ms;}};
}

test('only reserved fictional data and an affirmative agreement can start a visit',()=>{
  const {register,state}=fixture();
  for (const value of [{email:'test@other.test'},{phone:'6155550200'},{phone:'6155550099'},
    {firstName:'<script>'},{email:'test@example.com.evil'},{email:'test@example.com\n.invalid'}]) {
    assert.throws(()=>register({...sample('New guest'),...value}));
  }
  assert.throws(()=>register('Full match','device',{visits:false}));
  assert.throws(()=>register('Full match','device',{email:'true'}));
  assert.equal(state().registrations.length,0);
  assert.deepEqual(state().profiles,sampleProfiles());
  assert.equal(fictionalContact({...sample('Full match'),phone:'+1 615-555-0199'}).phone,'6155550199');
});

test('Riley has an independent address and the separate email-only example goes to review',()=>{
  const {register,row,profile}=fixture();
  const riley = samples.find(person=>person.firstName==='Riley');
  assert.equal(riley.email,'riley.stone@example.com');
  assert.ok(!sampleProfiles().some(person=>person.emails.includes(riley.email)));
  const first = row(register(riley));
  assert.equal(first.status,'new');
  assert.deepEqual(profile(first.personId).emails,[riley.email]);
  const shared = row(register('Shares Jordan’s email'));
  assert.equal(shared.status,'review');
  assert.deepEqual(shared.candidates.map(c=>[c.id,c.name,c.email,c.phone]),[['p1',false,true,false]]);
  assert.deepEqual(profile('p1').emails,['jordan@example.com']);
});

test('a confident return reactivates once on the original profile and never changes contact details',()=>{
  const {register,row,profile,state,advance,change}=fixture();
  const first=register('Inactive profile');
  assert.equal(row(first).personId,'p2');
  assert.equal(row(first).reactivated,true);
  assert.deepEqual(profile('p2'),{...sampleProfiles()[1],status:'active'});
  const second=register('Inactive profile');
  assert.equal(row(second).personId,'p2');
  assert.ok(!row(second).reactivated);
  assert.equal(state().profiles.length,sampleProfiles().length);
  assert.equal(state().history.filter(e=>e.action.includes('Reactivated')).length,1);
  advance(20000);
  assert.deepEqual(state().totals,{confirmed:1,unresolved:0});
  assert.deepEqual(change({action:'reopen',id:first}),{});
  assert.equal(row(first).reactivated,false);
  assert.equal(profile('p2').status,'active');
});

test('pending return waits for directory recovery and keeps the proposed new phone separate',()=>{
  const {register,change,row,profile}=fixture();
  change({action:'directory',online:false});
  const id=register({...sample('Inactive profile'),phone:'6155550196'});
  assert.equal(profile('p2').status,'inactive');
  assert.equal(row(id).status,'pending');
  change({action:'directory',online:true});
  assert.equal(profile('p2').status,'active');
  assert.deepEqual(row(id).updates,['phone']);
  assert.deepEqual(profile('p2').phones,['6155550102']);
  assert.deepEqual(change({action:'decline',id,field:'phone'}),{});
  assert.deepEqual(profile('p2').phones,['6155550102']);
});

test('ambiguous returns require an explicit staff decision and preserve the original visit',()=>{
  const {register,change,row,profile,state,advance}=fixture();
  const id=register('Inactive, name only');
  assert.equal(row(id).status,'review');
  const personId=row(id).candidates[0].id;
  assert.equal(profile(personId).status,'inactive');
  const action={action:'reactivate',id,personId};
  for(const invalid of [{action:'link'},{personId:'p8'},{personId:'p1'},{personId:'unknown'},{email:'forged'}])
    assert.ok(change({...action,...invalid}).error);
  assert.deepEqual(state().profiles,sampleProfiles());
  advance(20000);
  assert.deepEqual(state().totals,{confirmed:0,unresolved:1});
  assert.deepEqual(change(action),{});
  assert.equal(profile(personId).status,'active');
  assert.equal(row(id).personId,personId);
  assert.deepEqual(row(id).updates,['email','phone']);
  assert.deepEqual(profile(personId).emails,['devon@example.com']);
  assert.deepEqual(profile(personId).phones,['6155550114']);
  assert.deepEqual(state().totals,{confirmed:1,unresolved:0});
  assert.ok(change(action).error);
});

test('a device registration replay cannot change consent and two devices count once after qualification',()=>{
  const {register,state,advance,row}=fixture();
  const first=register('New guest','first',{sms:true});
  const replay=register('Different phone','first',{email:true});
  const second=register('New guest','second',{email:true});
  assert.equal(first,replay);
  assert.equal(state().profiles.length,sampleProfiles().length+1);
  assert.equal(row(first).status,'new');
  assert.equal(row(second).status,'matched');
  assert.equal(row(first).personId,row(second).personId);
  assert.deepEqual(state().registrations.map(r=>[r.email,r.sms]),[[true,false],[false,true]]);
  advance(19999);
  assert.deepEqual(state().totals,{confirmed:0,unresolved:0});
  advance(1);
  assert.deepEqual(state().totals,{confirmed:1,unresolved:0});
  assert.equal(state().registrations.length,2);
});

test('a name plus one contact links without updating a missing or different field',()=>{
  for (const [scenario,field] of [['Missing phone','phone'],['Different phone','phone'],['Different email','email'],['Missing email','email']]) {
    const {register,row,profile,change,state}=fixture();
    const id=register(scenario);
    const guest=row(id);
    assert.equal(guest.status,'matched');
    assert.deepEqual(guest.updates,[field]);
    assert.deepEqual(state().profiles,sampleProfiles());
    const original=profile(guest.personId);
    assert.ok(change({action:'approve',id,field,value:'forged'}).error);
    assert.ok(change({action:'approve',id,field:field==='email'?'phone':'email'}).error);
    const revision=state().revision;
    assert.deepEqual(change({action:'approve',id,field}),{});
    assert.deepEqual(row(id).updates,[]);
    assert.deepEqual(profile(guest.personId)[field+'s'],[...original[field+'s'],guest.contact[field]]);
    assert.ok(change({revision,action:'approve',id,field}).stale);
    assert.ok(change({action:'approve',id,field}).error);
    assert.match(state().history[0].action,/Approved/);
  }
});

test('manual links restore qualified attendance without writing contacts and per-field decisions stay independent',()=>{
  const {register,state,advance,row,change,profile}=fixture();
  const id=register('Name only');
  advance(20000);
  assert.equal(row(id).status,'review');
  assert.equal(row(id).personId,null);
  assert.deepEqual(state().totals,{confirmed:0,unresolved:1});
  for(const personId of ['p2','p8','unknown']) assert.ok(change({action:'link',id,personId}).error);
  assert.deepEqual(change({action:'link',id,personId:'p1'}),{});
  assert.deepEqual(state().profiles,sampleProfiles());
  assert.deepEqual(row(id).updates,['email','phone']);
  assert.deepEqual(state().totals,{confirmed:1,unresolved:0});
  assert.deepEqual(change({action:'decline',id,field:'email'}),{});
  assert.deepEqual(row(id).updates,['phone']);
  assert.deepEqual(change({action:'approve',id,field:'phone'}),{});
  assert.deepEqual(profile('p1').emails,['jordan@example.com']);
  assert.deepEqual(profile('p1').phones,['6155550101','6155550182']);
  assert.ok(change({action:'dismiss',id}).error);
  assert.equal(row(id).qualified,true);
});

test('staff can correct automatic attributions without losing visits or undoing approved directory edits',()=>{
  const {register,change,row,state,advance,profile}=fixture();
  const id=register('Different phone');
  advance(20000);
  assert.deepEqual(change({action:'approve',id,field:'phone'}),{});
  assert.deepEqual(change({action:'reopen',id}),{});
  assert.equal(row(id).personId,null);
  assert.deepEqual(state().totals,{confirmed:0,unresolved:1});
  assert.deepEqual(profile('p1').phones,['6155550101','6155550150']);
  assert.deepEqual(change({action:'dismiss',id}),{});
  assert.deepEqual(state().totals,{confirmed:0,unresolved:0});
});

test('outages queue independent submissions and replay in order without auto-creating duplicates',()=>{
  const {register,change,state,advance,row}=fixture();
  assert.deepEqual(change({action:'directory',online:false}),{});
  const a=register('New guest'),b=register('New guest'),c=register('Shared family email');
  advance(20000);
  assert.deepEqual(state().totals,{confirmed:0,unresolved:3});
  assert.ok(state().registrations.every(r=>r.status==='pending'));
  assert.deepEqual(state().profiles,sampleProfiles());
  assert.ok(change({action:'create',id:c}).error);
  assert.deepEqual(change({action:'directory',online:true}),{});
  assert.equal(row(a).status,'new');
  assert.equal(row(b).personId,row(a).personId);
  assert.equal(row(c).status,'review');
  assert.deepEqual(state().totals,{confirmed:1,unresolved:1});
  assert.equal(state().profiles.length,sampleProfiles().length+1);
});

test('staff can create a genuinely distinct profile, dismiss an invalid one and reject stale duplicate creation',()=>{
  const {register,change,row,state,advance,store}=fixture();
  const one=register('Name only','one'),two=register('Name only','two');
  const three=register('Shared family email','three');
  const blocked=register('Child profile');
  advance(20000);
  assert.ok(change({action:'create',id:blocked}).error);
  assert.deepEqual(change({action:'create',id:one}),{});
  assert.equal(row(one).status,'new');
  assert.equal(row(two).creationBlocked,true);
  assert.ok(change({action:'create',id:two}).error);
  assert.deepEqual(change({action:'dismiss',id:three}),{});
  assert.equal(row(three).qualified,false);
  assert.deepEqual(state().totals,{confirmed:1,unresolved:2});
  store.withdraw('one');
  assert.deepEqual(state().totals,{confirmed:0,unresolved:2});
  assert.equal(row(one),undefined);
  assert.equal(state().profiles.length,sampleProfiles().length+1);
  assert.ok(change({action:'link',id:three,personId:'p3'}).error);
});

test('unresolved contact collisions block automatic creation and staff can search beyond the suggested candidates',()=>{
  const {register,change,row}=fixture();
  register('Name only');
  const id=register({...sample('New guest'),email:sample('Name only').email});
  assert.equal(row(id).status,'review');
  assert.equal(row(id).personId,null);
  assert.deepEqual(change({action:'link',id,personId:'p9'}),{});
  assert.equal(row(id).personId,'p9');
  assert.deepEqual(row(id).updates,['email','phone']);
});

test('a proposed contact prevents automatic creation until staff decide what to do with it',()=>{
  for (const [label,field] of [['Different phone','phone'],['Different email','email']]) {
    const {register,row,profile,change,state}=fixture();
    const first=register(label);
    const submission={...sample('New guest'),[field]:sample(label)[field]};
    const next=register(submission);
    assert.equal(row(next).status,'review');
    assert.deepEqual(state().profiles,sampleProfiles());
    assert.deepEqual(change({action:'approve',id:first,field}),{});
    assert.deepEqual(row(next).candidates.map(c=>c.id),['p1']);
    assert.equal(row(next).personId,null);
    assert.ok(profile('p1')[field+'s'].includes(row(next).contact[field]));
  }
});

test('real-time preview requires observations, breaks at gaps and retains pending visits during review',()=>{
  const {register,row,change,state,advance,store}=fixture(false);
  const id=register('Phone only','phone');
  advance(20000);
  assert.equal(row(id).minutes,0);
  for(let i=0;i<=19;i++) {store.observe('phone','connected');advance(60000);}
  store.observe('phone','unknown');
  advance(60000);
  store.observe('phone','connected');
  assert.equal(row(id).qualified,false);
  for(let i=1;i<=20;i++) {advance(60000);store.observe('phone','connected');}
  assert.deepEqual(state().totals,{confirmed:0,unresolved:1});
  assert.deepEqual(change({action:'link',id,personId:'p1'}),{});
  assert.deepEqual(state().totals,{confirmed:1,unresolved:0});
  store.withdraw('phone');
  advance(60000);
  store.observe('phone','connected');
  assert.deepEqual(state().totals,{confirmed:0,unresolved:0});
});
