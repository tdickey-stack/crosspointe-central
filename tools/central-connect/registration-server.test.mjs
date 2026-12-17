import test from 'node:test';
import assert from 'node:assert/strict';
import {createRegistrationStore} from './registration-store.mjs';
import {samples,sampleProfiles} from './registration-samples.mjs';
import {registrationAdmin,registrationGuests,listenLocal} from './registration-server.mjs';

const code = '3124567890';
async function fixture(t,store=createRegistrationStore()) {
  async function open(server) {
    await listenLocal(server,0);
    t.after(()=>new Promise(resolve=>{
      server.close(resolve);
      server.closeAllConnections();
    }));
    return 'http://127.0.0.1:'+server.address().port;
  }
  const guest = await open(registrationGuests({store}));
  const staff = await open(registrationAdmin({store,code}));
  async function form(cookie='') {
    const response = await fetch(guest+'/',{headers:{cookie}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const html = await response.text();
    const csrf = html.match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(csrf);
    return {cookie:cookie || response.headers.get('set-cookie').split(';')[0],csrf,html};
  }
  function post({cookie,csrf},path,values={},origin=guest) {
    return fetch(guest+path,{method:'POST',headers:{cookie,origin},redirect:'manual',
      body:new URLSearchParams([['csrf',csrf],...Object.entries(values)])});
  }
  function submit(session,label,extra={},origin) {
    const {firstName,lastName,email,phone}=samples.find(sample=>sample.label===label);
    return post(session,'/connect',{firstName,lastName,email,phone,adult:'yes',attendance:'agree-v2',...extra},origin);
  }
  const api = (path,session,data,origin=staff)=>fetch(staff+'/api/admin/'+path,{
    method:data?'POST':'GET',headers:{origin,'content-type':'application/json',authorization:'Bearer '+session},
    body:JSON.stringify(data),
  });
  return {guest,staff,form,submit,post,api,store};
}

test('a saved phone survives a browser and server restart without exposing a profile or auto-counting page loads',async t=>{
  let data=null;
  const storage={read:()=>structuredClone(data),write:value=>{data=structuredClone(value);}};
  const first=await fixture(t,createRegistrationStore({storage}));
  let form=await first.form();
  const rejected=await first.submit(form,'Full match',{firstName:'Other'});
  assert.equal(rejected.status,422);
  assert.equal(data,null);
  form=await first.form(form.cookie);
  const registered=await first.submit(form,'Full match');
  assert.equal(registered.status,303);
  const header=registered.headers.get('set-cookie');
  assert.match(header,/HttpOnly; SameSite=Strict; Max-Age=2592000/);
  const cookie=header.split(';')[0];
  assert.notEqual(cookie,form.cookie);
  assert.equal((await first.submit(form,'New guest')).status,403);
  assert.ok(!JSON.stringify(data).includes(cookie.split('=')[1]));
  const connected=await first.form(cookie);
  const status=async server=>(await fetch(server.guest+'/status',{headers:{cookie}})).text();
  assert.equal(await status(first),'connected');
  assert.ok(connected.html.includes('End simulated pass'));
  assert.ok(!connected.html.includes('Jordan'));
  const second=await fixture(t,createRegistrationStore({storage}));
  assert.equal(await status(second),'reload');
  assert.equal((await second.post(connected,'/reconnect')).status,403);
  const restored=await second.form(cookie);
  assert.ok(restored.html.includes('Welcome back'));
  assert.ok(!restored.html.includes('Jordan'));
  assert.equal(second.store.snapshot().registrations[0].connection.status,'away');
  assert.equal((await second.post(restored,'/reconnect',{},'https://example.com')).status,403);
  assert.equal((await second.post(restored,'/reconnect')).status,303);
  assert.equal((await second.post(restored,'/reconnect')).status,403);
  assert.equal((await second.post(await second.form(cookie),'/expire')).status,303);
  assert.equal(await status(second),'expired');
  const expired=await second.form(cookie);
  assert.ok(expired.html.includes('pass has expired'));
  assert.equal((await second.post(expired,'/reconnect')).status,303);
  const state=second.store.snapshot();
  assert.equal(state.registrations.length,1);
  assert.equal(state.registrations[0].connection.returns,2);
  assert.equal((await second.post(await second.form(cookie),'/rotate')).status,303);
  assert.equal(await status(second),'reload');
  assert.equal(second.store.snapshot().registrations[0].connection.status,'forgotten');
  assert.ok((await second.form(cookie)).html.includes('Choose a sample'));
  const fresh=await second.form();
  const replacement=await second.submit(fresh,'Full match');
  const freshCookie=replacement.headers.get('set-cookie').split(';')[0];
  assert.notEqual(freshCookie,cookie);
  assert.equal((await second.post(await second.form(freshCookie),'/unlink')).status,303);
  assert.ok((await second.form(freshCookie)).html.includes('Choose a sample'));
  assert.equal(second.store.snapshot().registrations.length,1);
});

test('guest endpoint rejects unreserved details, stale forms, forged identity, missing consent and cross-site requests',async t=>{
  const {guest,form,submit,store}=await fixture(t);
  const first = await form();
  assert.doesNotMatch(first.html,/name="pilotCode"|name="personId"|password/);
  assert.equal((await fetch(guest+'/api/admin/state')).status,404);
  assert.equal((await fetch(guest+'/reading')).status,404);
  assert.equal((await submit(first,'Full match',{},'https://example.org')).status,403);
  assert.equal((await submit({...first,cookie:(await form()).cookie},'Full match')).status,403);
  assert.equal((await submit(first,'Full match',{personId:'p1'})).status,400);
  assert.equal((await submit(first,'Full match')).status,403);
  for (const overrides of [{email:'outside@invalid.test'},{phone:'6155550200'},{adult:''},{attendance:''}]) {
    const result = await submit(await form(),'New guest',overrides);
    assert.equal(result.status,422);
    assert.ok(!(await result.text()).includes('outside@invalid.test'));
  }
  assert.deepEqual(store.snapshot().profiles,sampleProfiles());
  assert.equal(store.snapshot().registrations.length,0);
});

test('match, review, new and pending guests get identical results with independent opt-ins and withdrawal',async t=>{
  const {form,submit,post,store}=await fixture(t);
  let session = await form(), success;
  for (const label of ['Full match','Name only','New guest','Missing phone']) {
    if (label==='Missing phone') store.change({action:'directory',online:false,revision:store.snapshot().revision});
    assert.equal((await submit(session,label,label==='Name only'?{updates:'yes'}:{sms:'yes'})).status,303);
    assert.equal((await submit(session,label)).status,403);
    const result = await form(session.cookie);
    const html = result.html.replaceAll(result.csrf,'token');
    assert.ok(html.includes('Try another guest'));
    const text = html.split('<body>')[1].replace(/<[^>]*>/g,' ');
    assert.doesNotMatch(text,/Jordan|@example|\breview\b|matched|pending|profile created/i);
    assert.ok((success ??= html) === html);
    if (label==='Missing phone') {
      const entries=store.snapshot().registrations;
      assert.deepEqual(entries.map(row=>row.status),['pending','new','review','matched']);
      assert.deepEqual(entries.map(row=>[row.email,row.sms]),[[false,true],[false,true],[true,false],[false,true]]);
      assert.equal((await post(result,'/unlink')).status,303);
      assert.equal(store.snapshot().registrations.length,3);
    } else {
      assert.equal((await post(result,'/again')).status,303);
      session=await form(session.cookie);
    }
  }
});

test('opening the guest page cannot reactivate a profile and guests cannot request or see reactivation',async t=>{
  const {form,submit,store,api}=await fixture(t);
  const guest=await form();
  assert.equal(store.snapshot().profiles[1].status,'inactive');
  assert.equal((await submit(guest,'Inactive profile',{reactivate:'true'})).status,400);
  assert.equal(store.snapshot().profiles[1].status,'inactive');
  const next=await form(guest.cookie);
  assert.equal((await submit(next,'Inactive profile')).status,303);
  const html=(await form(next.cookie)).html;
  assert.doesNotMatch(html.split('<body>')[1].replace(/<[^>]*>/g,' '),/Casey|inactive|reactivated/i);
  assert.equal(store.snapshot().profiles[1].status,'active');

  assert.equal((await submit(await form(),'Inactive, name only')).status,303);
  const {registrations:[{id,candidates}],revision}=store.snapshot();
  const personId=candidates[0].id;
  const decision={id,personId,revision,action:'reactivate'};
  assert.equal((await api('change','',decision)).status,401);
  const {session}=await (await api('login','',{code})).json();
  assert.equal((await api('change',session,{...decision,revision:revision-1})).status,409);
  assert.equal(store.snapshot().profiles.find(person=>person.id===personId).status,'inactive');
  assert.equal((await api('change',session,decision)).status,200);
  const saved=store.snapshot();
  assert.equal(saved.profiles.find(person=>person.id===personId).status,'active');
  assert.deepEqual(saved.registrations[0].updates,['email','phone']);
});

test('concurrent new-guest submissions create one record and retain independent device visits',async t=>{
  const {form,submit,store}=await fixture(t);
  const responses = await Promise.all([form(),form()].map(async session=>submit(await session,'New guest')));
  assert.deepEqual(responses.map(result=>result.status),[303,303]);
  const {profiles,registrations}=store.snapshot();
  assert.equal(profiles.length,sampleProfiles().length+1);
  assert.deepEqual(registrations.map(row=>row.status),['matched','new']);
  assert.equal(registrations[0].personId,registrations[1].personId);
});

test('staff-only decisions require a current session and revision, including separate approval of each contact',async t=>{
  const {guest,form,submit,store,api}=await fixture(t);
  assert.equal((await submit(await form(),'Name only')).status,303);
  assert.equal((await api('state')).status,401);
  assert.equal((await api('change','',{action:'create'})).status,401);
  assert.equal((await api('login','',{code},guest)).status,403);
  const {session}=await (await api('login','',{code})).json();
  assert.ok(session);
  const {registrations:[{id}],revision}=await (await api('state',session)).json();
  const link={action:'link',id,revision,personId:'p1'};
  assert.equal((await api('change',session,link,guest)).status,403);
  const linked=await (await api('change',session,link)).json();
  assert.deepEqual(linked.profiles,sampleProfiles());
  assert.deepEqual(linked.registrations[0].updates,['email','phone']);
  const approve={action:'approve',id,revision,field:'phone'};
  assert.equal((await api('change',session,approve)).status,409);
  assert.deepEqual(store.snapshot().profiles,sampleProfiles());
  assert.equal((await api('change',session,{...approve,revision:linked.revision})).status,200);
  const result=store.snapshot();
  assert.deepEqual(result.registrations[0].updates,['email']);
  assert.deepEqual(result.profiles[0].phones,['6155550101','6155550182']);
  assert.deepEqual(result.profiles[0].emails,['jordan@example.com']);
  assert.equal((await api('logout',session,{})).status,200);
  assert.equal((await api('state',session)).status,401);
});
