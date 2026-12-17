import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {homeHttpsFlow, origin} from './home-https.mjs';
import {createHttpsGuestVerifier} from './https-guest.mjs';
import {createSelfMatch} from './pco-self.mjs';
import {createRegistrationStore} from './registration-store.mjs';
import {samples} from './registration-samples.mjs';
import {setImmediate as settle} from 'node:timers/promises';

const code = '618273';
const base = '/proxy/network/integration/v1/sites/home';
const ap = '02:00:00:00:00:aa';
const dashboardHost = '127.0.0.1:43727';

function guest(index, address = index + 10) {
  return {id:'client-' + index, macAddress:'02:00:00:00:00:0' + index, ipAddress:'192.168.5.' + address,
    type:'WIRELESS', connectedAt:`2026-12-15T12:0${index}:00Z`, uplinkDeviceId:'portkey',
    access:{type:'GUEST', authorized:false}};
}

function fixture({uncertain = false, selfMatch, preview} = {}) {
  const first = guest(1);
  const second = guest(2);
  const clients = new Map([[first.id, first], [second.id, second]]);
  const writes = [];
  let time = Date.now();
  async function request({method, path, body}) {
    if (method === 'POST') {
      const row = clients.get(path.split('/').at(-2));
      assert.ok(row, 'Authorization reached an unknown client');
      assert.equal(path, base + '/clients/' + row.id + '/actions');
      assert.deepEqual(body, {action:'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes:60});
      writes.push(row.id);
      if (uncertain && row === first) throw Error('mock transport failed after sending');
      row.access.authorized = true;
      return;
    }
    assert.equal(method, 'GET');
    if (path === base + '/devices/portkey') return {id:'portkey', macAddress:ap};
    if (path.startsWith(base + '/clients?')) {
      const {searchParams} = new URL(path, 'https://mock-console.test');
      assert.equal(searchParams.get('limit'), '1');
      const data = [...clients.values()].filter(row => searchParams.get('filter') === `macAddress.eq('${row.macAddress}')`);
      return {offset:0, count:data.length, totalCount:data.length, data:structuredClone(data)};
    }
    assert.ok(path.startsWith(base + '/clients/'), 'Unexpected mock controller request');
    return structuredClone(clients.get(path.split('/').at(-1)));
  }
  const wait = async () => {};
  const multipleGuests = selfMatch === undefined;
  const verifier = createHttpsGuestVerifier({site:'home', ap, request, multipleGuests, wait});
  const flow = homeHttpsFlow({verifier, code, dashboard:'local dashboard', multipleGuests, selfMatch, preview, now:() => time, wait});

  async function send(url, {ip, cookie, body, operator = false, encrypted = !operator, headers = {}} = {}) {
    const method = body === undefined ? 'GET' : 'POST';
    const req = Readable.from(body === undefined ? [] : [body.toString()]);
    Object.assign(req, {url, method, socket:{remoteAddress:operator ? '127.0.0.1' : ip, encrypted},
      headers:{host:operator ? dashboardHost : new URL(origin).host, cookie,
        ...(method === 'POST' && {origin, 'content-type':'application/x-www-form-urlencoded'}), ...headers}});
    const res = {headers:{}, setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
      writeHead(status, extra = {}) {
        this.statusCode = status;
        for (const [name, value] of Object.entries(extra)) this.setHeader(name, value);
        return this;
      }, end(bodyText) { this.body = bodyText; return this; }};
    await (operator ? flow.handleOperator : flow.handleGuest)(req, res);
    return res;
  }
  const entry = row => send('/?' + new URLSearchParams({id:row.macAddress}), {ip:row.ipAddress});
  async function form(row, cookie) {
    const page = await send('/', {ip:row.ipAddress, cookie});
    const csrf = page.body?.match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(csrf, 'Verified guest did not receive a form');
    return {cookie, csrf};
  }
  async function admit(row) {
    const redirect = await entry(row);
    assert.equal(redirect.statusCode, 303);
    return form(row, redirect.headers['set-cookie'].split(';')[0]);
  }
  const submit = (row, {cookie, csrf}, sample='returning') => send('/connect', {ip:row.ipAddress, cookie,
    body:new URLSearchParams({csrf, pilotCode:code, sample, adult:'yes', attendance:'agree-v2'})});
  const reading = async () => JSON.parse((await send('/reading', {operator:true})).body);
  const count = async () => (await reading()).grantedCount;
  return {first, second, clients, writes, reading, count, entry, form, admit, submit, send, flow,
    advance:milliseconds => { time += milliseconds; }};
}

function submitFictional(f,row,{csrf,cookie},label,extra={}) {
  const {firstName,lastName,email,phone}=samples.find(item=>item.label===label);
  return f.send('/connect',{ip:row.ipAddress,cookie,body:new URLSearchParams({
    csrf,pilotCode:code,firstName,lastName,email,phone,adult:'yes',attendance:'agree-v2',...extra})});
}

test('supervised registration requires a verified connection, reserved data and the shared home code',async()=>{
  const preview=createRegistrationStore({simulated:false});
  assert.throws(()=>fixture({preview:createRegistrationStore()}));
  assert.throws(()=>fixture({preview,selfMatch:async()=>{}}));
  const f=fixture({preview});
  const {first,second}=f;
  const a=await f.admit(first),b=await f.admit(second);
  assert.equal((await submitFictional(f,second,a,'Full match')).statusCode,403);
  assert.equal((await submitFictional(f,first,a,'Full match',{pilotCode:''})).statusCode,422);
  assert.equal((await submitFictional(f,first,await f.form(first,a.cookie),'Full match',{phone:'6155550200'})).statusCode,422);
  assert.deepEqual(f.writes,[]);
  assert.equal(preview.snapshot().registrations.length,0);
  const responses=await Promise.all([
    submitFictional(f,first,await f.form(first,a.cookie),'Different email',{updates:'yes'}),
    submitFictional(f,second,b,'Shared family email',{sms:'yes'}),
  ]);
  assert.deepEqual(responses.map(r=>r.statusCode),[303,303]);
  assert.equal(await f.count(),2);
  assert.deepEqual(f.writes.slice().sort(),[first.id,second.id]);
  for(const [row,session] of [[first,a],[second,b]]) {
    const result=await f.send('/',{ip:row.ipAddress,cookie:session.cookie});
    assert.ok(result.body.includes('You’re connected!'));
    assert.ok(!/Jordan|John Smith|@example|needs review|suggested/i.test(result.body.split('<body>')[1]));
  }
  const {registrations}=preview.snapshot();
  assert.deepEqual(registrations.find(r=>r.email && !r.sms)?.updates,['email']);
  assert.equal(registrations.find(r=>!r.email && r.sms)?.status,'review');
  await f.flow.tick(); // Same timestamp as the post-grant observation.
  for(let i=0;i<20;i++) { f.advance(60000); await f.flow.tick(); }
  assert.deepEqual(preview.snapshot().totals,{confirmed:1,unresolved:1});
  const latest=await f.form(second,b.cookie);
  const withdrawn=await f.send('/unlink',{ip:second.ipAddress,cookie:latest.cookie,body:new URLSearchParams({csrf:latest.csrf})});
  assert.equal(withdrawn.statusCode,303);
  assert.deepEqual(preview.snapshot().totals,{confirmed:1,unresolved:0});
});

test('an unconfirmed controller grant cannot create a profile or visit through registration',async()=>{
  const preview=createRegistrationStore({simulated:false});
  const f=fixture({preview,uncertain:true});
  const before=preview.snapshot();
  const session=await f.admit(f.first);
  await submitFictional(f,f.first,session,'New guest');
  await submitFictional(f,f.first,session,'New guest');
  await f.flow.tick();
  assert.deepEqual(f.writes,[f.first.id]);
  assert.equal(await f.count(),0);
  assert.deepEqual(preview.snapshot(),before);
});

test('one approval code grants two verified connections independently in parallel', async () => {
  const {first, second, admit, submit, count, writes} = fixture();
  const [a, b] = await Promise.all([admit(first), admit(second)]);
  assert.equal(await count(), 0);
  await submit(second, a);
  await submit(first, b);
  assert.deepEqual(writes, []);
  const results = await Promise.all([submit(first, a), submit(second, b)]);
  assert.deepEqual(results.map(result => result.statusCode), [303, 303]);
  assert.deepEqual(writes.slice().sort(), [first.id, second.id]);
  assert.equal(await count(), 2);
  await Promise.all([submit(first, a), submit(second, b)]);
  assert.equal(writes.length, 2);
});

test('a fresh private MAC on a reused IP gets its own form and cannot use the stale session', async () => {
  const {first, clients, admit, submit, count, writes} = fixture();
  const oldSession = await admit(first);
  const replacement = guest(3, 11);
  clients.delete(first.id);
  clients.set(replacement.id, replacement);
  await submit(replacement, oldSession);
  assert.deepEqual(writes, []);
  const session = await admit(replacement);
  assert.notEqual(session.cookie, oldSession.cookie);
  await submit(replacement, oldSession);
  await submit(replacement, {...session, csrf:oldSession.csrf});
  assert.deepEqual(writes, []);
  await submit(replacement, session);
  assert.deepEqual(writes, [replacement.id]);
  assert.equal(await count(), 1);
});

test('an uncertain write is consumed for that connection while another guest can still connect', async () => {
  const {first, second, entry, form, admit, submit, count, writes} = fixture({uncertain:true});
  const original = await admit(first);
  await submit(first, original);
  assert.deepEqual(writes, [first.id]);
  assert.equal(await count(), 0);
  await submit(first, await form(first, original.cookie));
  const retry = await entry(first);
  if (retry.statusCode === 303) {
    await submit(first, await form(first, retry.headers['set-cookie'].split(';')[0]));
  } else assert.ok(retry.statusCode >= 400);
  assert.deepEqual(writes, [first.id]);
  await submit(second, await admit(second));
  assert.deepEqual(writes, [first.id, second.id]);
  assert.equal(await count(), 1);
});

test('the shared code expires ten minutes after launch even for an already open form', async () => {
  const {first, second, advance, admit, submit, count, writes} = fixture();
  const pending = await admit(second);
  advance(599999);
  await submit(first, await admit(first));
  advance(1);
  await submit(second, pending);
  assert.deepEqual(writes, [first.id]);
  assert.equal(await count(), 1);
});

test('a DHCP change before authorization accepts a fresh form without borrowing the earlier one',async()=>{
  const {first,admit,submit,writes,count}=fixture();
  const old = await admit(first);
  first.ipAddress = '192.168.5.40';
  const current = await admit(first);
  assert.notEqual(current.cookie,old.cookie);
  await submit(first,old);
  assert.deepEqual(writes,[]);
  await submit(first,current);
  assert.deepEqual(writes,[first.id]);
  assert.equal(await count(),1);
});

test('a DHCP change does not reopen a write attempt for the same association',async()=>{
  const {first,admit,submit,entry,writes}=fixture({uncertain:true});
  await submit(first,await admit(first));
  first.ipAddress='192.168.5.42';
  const response=await entry(first);
  assert.equal(response.statusCode,403);
  assert.equal(response.headers['set-cookie'],undefined);
  assert.deepEqual(writes,[first.id]);
});

test('group admission requires explicit agreement between the flow and the controller adapter',()=>{
  const options={site:'home',ap,request:async()=>assert.fail()};
  const single=createHttpsGuestVerifier(options);
  const group=createHttpsGuestVerifier({...options,multipleGuests:true});
  assert.throws(()=>homeHttpsFlow({code,verifier:single,multipleGuests:true}));
  assert.throws(()=>homeHttpsFlow({code,verifier:group}));
  assert.throws(()=>createHttpsGuestVerifier({...options,multipleGuests:'true'}));
});

test('parallel returning and new guests report independent link totals without device data',async()=>{
  const {first,second,admit,submit,reading}=fixture();
  const [a,b]=await Promise.all([admit(first),admit(second)]);
  assert.deepEqual((await reading()).linkedProfiles,{match:0,new:0});
  await Promise.all([submit(first,a,'returning'),submit(second,b,'new')]);
  const status=await reading();
  assert.equal(status.grantedCount,2);
  assert.deepEqual(status.linkedProfiles,{match:1,new:1});
  for (const value of [first.ipAddress,second.ipAddress,first.macAddress,second.macAddress,code,'Jordan','Alex']) {
    assert.ok(!JSON.stringify(status).includes(value));
  }
});

const contact = {firstName:'Riley',lastName:'Example',email:'riley@example.com',phone:'(405) 555-0146'};
const agreed = {...contact, adult:'yes', attendance:'agree-v2'};
const match = {kind:'match',personId:'private-person'};
const noPrivateData = /private-person|4055550146|riley|private-error|secret-key|192\.168\.5\.|02:00:00:00/i;

function selfTest(selfMatch, options = {}) {
  const f = fixture({selfMatch,...options});
  const ip = f.first.ipAddress;
  const view = cookie => f.send('/',{ip,cookie});
  const post = (path,session,fields,extra = {}) => f.send(path,{ip,cookie:session.cookie,
    body:new URLSearchParams({csrf:session.csrf,...fields}),...extra});
  async function unlock() {
    const gate = await f.admit(f.first);
    const response = await post('/unlock',gate,{pilotCode:code});
    assert.equal(response.statusCode,303);
    const cookie = response.headers['set-cookie'].split(';')[0];
    assert.notEqual(cookie,gate.cookie);
    assert.match(response.headers['set-cookie'],/^__Host-cc_home=.*HttpOnly.*SameSite=Lax.*Secure/);
    assert.equal((await view(gate.cookie)).statusCode,403);
    return f.form(f.first,cookie);
  }
  return {...f,ip,view,post,unlock};
}

test('only one supervised TLS session can unlock the real fields, with no profile lookup or grant yet',async()=>{
  let calls = 0;
  const f = selfTest(async()=>{calls++;return match;});
  const gate = await f.admit(f.first);
  assert.deepEqual(await f.admit(f.first),gate);
  const page = await f.view(gate.cookie);
  assert.match(page.body,/name="pilotCode"/);
  assert.doesNotMatch(page.body,/name="(?:sample|firstName|email|phone)"|Jordan|Alex Rivera/);
  const other = await f.admit(f.second);
  assert.equal((await f.post('/connect',gate,agreed)).statusCode,403);
  const form = await f.unlock();
  assert.equal((await f.post('/unlock',other,{pilotCode:code},{ip:f.second.ipAddress})).statusCode,403);
  assert.equal((await f.entry(f.first)).statusCode,403);
  const response = await f.view(form.cookie);
  assert.equal(response.headers['cache-control'],'no-store');
  assert.match(response.headers['content-security-policy'],/form-action 'self'/);
  for (const key of ['firstName','lastName','email','phone','adult','attendance','updates','sms'])
    assert.ok(response.body.includes('name="'+key+'"'));
  assert.doesNotMatch(response.body,/name="(?:sample|pilotCode)"| checked|Jordan Taylor|Alex Rivera|\/reading|\/scoreboard/);
  for (const extra of [{ip:f.second.ipAddress},{encrypted:false},{headers:{origin:'https://other.test'}},
    {headers:{host:'other.test'}},{cookie:gate.cookie}]) {
    assert.equal((await f.post('/connect',form,agreed,extra)).statusCode,403);
  }
  assert.equal((await f.post('/connect',form,{...agreed,csrf:'forged'})).statusCode,403);
  assert.equal(calls,0);
  assert.equal(f.writes.length,0);
  assert.throws(()=>homeHttpsFlow({code,multipleGuests:true,verifier:{multipleGuests:true,admit(){}},selfMatch:async()=>match}));
});

test('self-test rejects lockout, expired codes and expired unlocked forms',async()=>{
  for (const state of ['locked','expired','unlocked']) {
    let calls = 0;
    const f = selfTest(async()=>{calls++;return match;});
    const session = state === 'unlocked' ? await f.unlock() : await f.admit(f.first);
    if (state === 'locked') {
      for (let i=0;i<5;i++) {
        const gate = await f.form(f.first,session.cookie);
        const denied = await f.post('/unlock',gate,{pilotCode:'111111'});
        assert.doesNotMatch(denied.body,/name="email"|111111|618273/);
      }
      assert.equal((await f.reading()).lastCheck,'code-locked');
    } else f.advance(600000);
    if (state === 'locked') session.csrf = (await f.form(f.first,session.cookie)).csrf;
    const denied = state === 'unlocked' ? await f.post('/connect',session,agreed) :
      await f.post('/unlock',session,{pilotCode:code});
    assert.ok(denied.statusCode >= 400);
    assert.equal(calls,0);
    assert.equal(f.writes.length,0);
  }
});

test('invalid, extra, duplicate and fictional fields cannot grant Wi-Fi or reach People',async()=>{
  let calls = 0;
  const f = selfTest(async()=>{calls++;return match;});
  const {cookie} = await f.unlock();
  for (const invalid of [{adult:''},{attendance:'agree-v1'},{email:'invalid'},{firstName:''},{phone:'+4461551234'},
    {sample:'new'},{personId:'private-person'},{updates:'maybe'},{pilotCode:code}]) {
    const response = await f.post('/connect',await f.form(f.first,cookie),{...agreed,...invalid});
    assert.ok(response.statusCode >= 400);
    assert.doesNotMatch(response.body,noPrivateData);
  }
  const {csrf} = await f.form(f.first,cookie);
  const body = new URLSearchParams({...agreed,csrf});
  body.append('email',contact.email);
  assert.equal((await f.send('/connect',{ip:f.ip,cookie,body})).statusCode,400);
  assert.equal(calls,0);
  assert.equal(f.writes.length,0);
});

test('verified UniFi grant, GET-only owner and duplicate checks, temporary device link and local readings',async()=>{
  const calls = [];
  const email = {type:'Email',id:'e1'}, phone = {type:'PhoneNumber',id:'p1'};
  const owner = {type:'Person',id:match.personId,attributes:{first_name:contact.firstName,last_name:contact.lastName,
    status:'active',child:false},relationships:{emails:{data:[email]},phone_numbers:{data:[phone]}}};
  const profile = {data:owner,included:[{...email,attributes:{address:contact.email}},
    {...phone,attributes:{number:'4055550146',e164:'+14055550146'}}]};
  const transport = async (url,options) => {
    calls.push([new URL(url),options.method,options.redirect]);
    const {pathname,searchParams} = new URL(url);
    if (pathname === '/people/v2') return Response.json({data:{type:'Organization',id:'2453'}});
    if (pathname === '/people/v2/me' || pathname === '/people/v2/people/private-person') return Response.json(profile);
    if (pathname !== '/people/v2/people') throw Error('unknown request');
    const data = searchParams.get('where[status]') === 'active' ? [owner] : [];
    return Response.json({data,meta:{count:data.length,total_count:data.length}});
  };
  const selfMatch = await createSelfMatch({appId:'test-app',secret:'secret-key',transport});
  const f = selfTest(selfMatch);
  const form = await f.unlock();
  assert.equal(calls.length,2);
  const [a,b] = await Promise.all([f.post('/connect',form,{...agreed,sms:'yes'}),f.post('/connect',form,agreed)]);
  assert.equal(a.statusCode,303);
  assert.equal(b.statusCode,409);
  await settle();
  assert.equal(calls.length,12);
  assert.ok(calls.every(([url,method,redirect])=>url.origin === 'https://api.planningcenteronline.com' && method === 'GET' && redirect === 'error'));
  assert.deepEqual(f.writes,[f.first.id]);
  const status = await f.reading();
  assert.equal(status.grantedCount,1);
  assert.equal(status.selfPilot,true);
  assert.equal(status.outcome,'match');
  assert.equal(status.linked,true);
  assert.equal(status.sms,true);
  assert.equal(status.email,false);
  assert.equal(status.result.status,'connected');
  assert.doesNotMatch(JSON.stringify(status),noPrivateData);
  assert.equal((await f.send('/reading',{ip:f.ip,cookie:form.cookie})).statusCode,404);
  assert.equal((await f.post('/connect',form,agreed)).statusCode,403);
  await f.post('/unlink',await f.form(f.first,form.cookie),{});
  assert.equal((await f.reading()).linked,false);
  assert.equal((await f.reading()).result,null);
  assert.equal(calls.length,12);
});

test('match, ambiguous, mismatch, new, outage and failed phone check give identical guest pages and withdrawal',async()=>{
  const pages = new Set();
  for (const kind of ['match','mismatch','review','new','unavailable','offline','phone']) {
    const f = selfTest(async()=>{
      if (kind === 'offline') throw Error('private-error');
      if (kind === 'phone') { f.first.connectedAt = '2026-12-15T13:01:00Z'; return match; }
      return {...match,kind};
    });
    const form = await f.unlock();
    const response = await f.post('/connect',form,{...agreed,updates:'yes'});
    assert.equal(response.statusCode,303);
    await settle();
    const status = await f.reading();
    assert.equal(status.linked,kind === 'match');
    assert.equal(status.outcome,['new','offline'].includes(kind)?'unavailable':kind);
    assert.equal(status.email,true);
    assert.equal(status.sms,false);
    assert.doesNotMatch(JSON.stringify(status),noPrivateData);
    assert.deepEqual(f.writes,[f.first.id]);
    const {body} = await f.view(form.cookie);
    assert.doesNotMatch(body,noPrivateData);
    assert.match(body,/You’re connected!/);
    assert.match(body,/Stop visit counting/);
    pages.add(body.replace(/name="csrf" value="[^"]+"/,''));
  }
  assert.equal(pages.size,1);
});

test('connection changes or uncertain grants prevent People requests and repeated grant attempts',async()=>{
  for (const uncertain of [true,false]) {
    let calls = 0;
    const f = selfTest(async()=>{calls++;return match;},{uncertain});
    const form = await f.unlock();
    if (!uncertain) f.first.ipAddress = '192.168.5.70';
    await f.post('/connect',form,agreed);
    await f.post('/connect',form,agreed);
    assert.equal(calls,0);
    assert.equal(f.writes.length,uncertain?1:0);
    assert.equal((await f.reading()).stage,'failed');
    assert.doesNotMatch((await f.view(form.cookie)).body,/name="email"/);
  }
});

test('guest response does not wait for People and withdrawal, shutdown or expiry prevents a late link',async()=>{
  for (const reason of ['withdraw','close','expire']) {
    const gate = Promise.withResolvers();
    let active;
    const f = selfTest(input=>{active = input.active;return gate.promise;});
    const form = await f.unlock();
    const res = await f.post('/connect',form,agreed);
    assert.equal(res.statusCode,303);
    assert.equal((await f.reading()).outcome,'checking');
    assert.equal(active(),true);
    if (reason === 'withdraw') await f.post('/unlink',await f.form(f.first,form.cookie),{});
    if (reason === 'close') f.flow.close();
    if (reason === 'expire') f.advance(3600000);
    assert.equal(active(),false);
    gate.resolve(match);
    await settle();
    assert.equal((await f.reading()).linked,false);
  }
});
