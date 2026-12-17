import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createRegistrationStore} from './registration-store.mjs';
import {samples,sampleProfiles} from './registration-samples.mjs';
import {openReturnsStorage} from './returns-storage.mjs';
import {deviceKey} from './return-visits.mjs';

const secret=()=>randomBytes(32).toString('base64url');
const choices={visits:true,email:false,sms:true};
const sample=label=>samples.find(s=>s.label===label);
function fixture(t,start='2026-12-17T18:00:00Z') {
  const folder=mkdtempSync(join(tmpdir(),'fictional-visits-'));
  let store,db,time=Date.parse(start);
  const now=()=>time;
  const restart=()=>{
    db?.close();
    db=openReturnsStorage(folder);
    store=createRegistrationStore({now,storage:db});
  };
  t.after(()=>{db?.close();rmSync(folder,{recursive:true,force:true});});
  restart();
  const snapshot=()=>store.snapshot();
  const register=(device,label='Full match')=>store.register({device,contact:sample(label),choices});
  const change=(action,fields={})=>store.change({action,revision:snapshot().revision,...fields});
  const advance=minutes=>{
    for(let n=0;n<minutes;n++) {time+=1000;store.tick();}
  };
  return {restart,register,advance,change,snapshot,store:()=>store,disk:()=>db.read(),skip:ms=>time+=ms,
    row:id=>snapshot().registrations.find(r=>r.id===id)};
}

test('return across an app restart and expired pass keeps one profile and ignores time while stopped',t=>{
  const f=fixture(t),phone=secret(),id=f.register(phone,'New guest');
  f.advance(12);
  assert.equal(f.row(id).minutes,12);
  f.skip(120000);
  f.restart();
  assert.equal(f.store().connection(phone),'expired');
  assert.equal(f.row(id).minutes,12);
  assert.equal(f.store().phoneAction(phone,'reconnect'),true);
  assert.equal(f.store().phoneAction(phone,'reconnect'),false);
  assert.equal(f.register(phone,'Full match'),id);
  f.advance(9);
  assert.equal(f.row(id).qualified,false);
  assert.equal(f.row(id).visits,2);
  assert.equal(f.row(id).connection.returns,1);
  assert.equal(f.row(id).connection.passRemaining,51);
  f.advance(11);
  assert.equal(f.snapshot().totals.confirmed,1);
  assert.equal(f.snapshot().profiles.length,sampleProfiles().length+1);
  assert.equal(f.row(id).sms,true);
  assert.equal(f.row(id).email,false);
  assert.ok(!JSON.stringify(f.disk()).includes(phone));
  assert.ok(!JSON.stringify(f.snapshot()).includes(deviceKey(phone)));
  assert.ok(!JSON.stringify(f.snapshot()).includes('phoneState'));
});

test('the active pass keeps its original expiry across a disconnect and a short restart',t=>{
  const f=fixture(t),phone=secret(),id=f.register(phone);
  f.advance(14);
  assert.deepEqual(f.change('disconnect',{id}),{});
  f.advance(6);
  assert.equal(f.store().connection(phone),'away');
  f.restart();
  assert.equal(f.store().phoneAction(phone,'reconnect'),true);
  assert.equal(f.row(id).connection.passRemaining,40);
  f.advance(10);
  assert.equal(f.row(id).minutes,14);
  assert.equal(f.row(id).qualified,false);
  f.advance(30);
  assert.equal(f.store().connection(phone),'expired');
  assert.equal(f.row(id).minutes,40);
  assert.equal(f.row(id).connection.currentMinutes,0);
  f.advance(10);
  assert.equal(f.row(id).minutes,40);
  assert.equal(f.row(id).qualified,true);
});

test('a gap ends the stretch at the last observation, and the minimum is configurable and durable',t=>{
  const f=fixture(t),phone=secret(),id=f.register(phone);
  f.advance(11);
  f.skip(21000);
  assert.equal(f.row(id).minutes,11);
  assert.equal(f.row(id).connection.status,'away');
  assert.equal(f.row(id).qualified,false);
  for(const minutes of [0,NaN,'10',11,21,60]) assert.ok(f.change('minimum',{minutes}).error);
  assert.deepEqual(f.change('minimum',{minutes:10}),{});
  f.restart();
  assert.equal(f.snapshot().minimumMinutes,10);
  assert.equal(f.row(id).qualified,true);
  assert.deepEqual(f.change('minimum',{minutes:45}),{});
  assert.equal(f.row(id).qualified,false);
});

test('qualified days split at Chicago midnight, and two phones never count the person twice',t=>{
  for (const start of ['2026-03-09T04:59:40Z','2026-11-02T05:59:40Z']) {
    const f=fixture(t,start);
    const one=f.register(secret()),two=f.register(secret());
    f.advance(20);
    assert.equal(f.row(one).connection.previousDays,1);
    assert.equal(f.row(two).minutes,0);
    assert.equal(f.snapshot().totals.confirmed,0);
    f.advance(19);
    assert.equal(f.snapshot().totals.confirmed,0);
    f.advance(1);
    assert.equal(f.snapshot().totals.confirmed,1);
  }
});

test('directory retry, manual reactivation, contact decisions and attribution survive restarts',t=>{
  const f=fixture(t),phone=secret();
  f.change('directory',{online:false});
  const id=f.register(phone,'Inactive, name only');
  f.advance(20);
  f.restart();
  assert.equal(f.row(id).status,'pending');
  assert.equal(f.snapshot().online,false);
  assert.deepEqual(f.change('expire',{id}),{});
  assert.equal(f.store().phoneAction(phone,'reconnect'),true);
  assert.deepEqual(f.change('directory',{online:true}),{});
  assert.equal(f.row(id).status,'review');
  assert.equal(f.snapshot().totals.unresolved,1);
  const personId=f.row(id).candidates[0].id;
  assert.deepEqual(f.change('reactivate',{personId,id}),{});
  assert.deepEqual(f.change('approve',{field:'phone',id}),{});
  f.restart();
  assert.deepEqual(f.row(id).updates,['email']);
  assert.equal(f.row(id).connection.status,'away');
  const profile=f.snapshot().profiles.find(p=>p.id===personId);
  assert.equal(profile.status,'active');
  assert.deepEqual(profile.phones,['6155550114','6155550185']);
  assert.deepEqual(profile.emails,['devon@example.com']);
  assert.equal(f.snapshot().totals.confirmed,1);
  assert.deepEqual(f.change('reopen',{id}),{});
  assert.equal(f.snapshot().totals.unresolved,1);
  assert.deepEqual(f.change('dismiss',{id}),{});
  f.restart();
  assert.equal(f.store().connection(phone),null);
  assert.deepEqual(f.snapshot().totals,{confirmed:0,unresolved:0});
});

test('forget, withdrawal and reset cannot leave a reusable device credential',t=>{
  const f=fixture(t),phone=secret(),id=f.register(phone);
  f.advance(21);
  assert.equal(f.store().connection(secret()),null);
  assert.deepEqual(f.change('forget',{id}),{});
  f.restart();
  assert.equal(f.row(id).connection.status,'forgotten');
  assert.equal(f.row(id).devices,0);
  assert.equal(f.row(id).qualified,true);
  assert.equal(f.store().phoneAction(phone,'reconnect'),false);
  const next=secret(),id2=f.register(next);
  f.store().withdraw(next);
  assert.equal(f.row(id2),undefined);
  assert.equal(f.store().connection(next),null);
  const third=secret();
  f.register(third,'New guest');
  const stale=f.snapshot().revision;
  assert.deepEqual(f.change('reset'),{});
  f.restart();
  assert.ok(f.change('reset',{revision:stale}).stale);
  assert.equal(f.store().connection(third),null);
  assert.deepEqual(f.snapshot().profiles,sampleProfiles());
  assert.deepEqual(f.snapshot().history,[]);
  assert.deepEqual(f.snapshot().registrations,[]);
});

test('saved mode rejects unlisted guests, live observations and invalid data; a failed commit stops access',t=>{
  const f=fixture(t),phone=secret();
  assert.throws(()=>f.store().register({device:phone,contact:{...sample('New guest'),firstName:'Other'},choices}));
  assert.throws(()=>f.register('untrusted'));
  assert.throws(()=>createRegistrationStore({storage:{},simulated:false}));
  assert.throws(()=>createRegistrationStore({storage:{read:()=>({rows:[]})}}));
  const storage={read:()=>null,write(){throw Error('No storage');}};
  const broken=createRegistrationStore({storage});
  assert.throws(()=>broken.register({device:phone,contact:sample('New guest'),choices}),/No storage/);
  assert.throws(()=>broken.snapshot());
  assert.throws(()=>broken.connection(phone));
  assert.throws(()=>broken.tick());
});
