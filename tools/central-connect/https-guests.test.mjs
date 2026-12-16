import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {homeHttpsFlow, origin} from './home-https.mjs';
import {createHttpsGuestVerifier} from './https-guest.mjs';

const code = '618273';
const base = '/proxy/network/integration/v1/sites/home';
const ap = '02:00:00:00:00:aa';
const dashboardHost = '127.0.0.1:43727';

function guest(index, address = index + 10) {
  return {id:'client-' + index, macAddress:'02:00:00:00:00:0' + index, ipAddress:'192.168.5.' + address,
    type:'WIRELESS', connectedAt:`2026-12-15T12:0${index}:00Z`, uplinkDeviceId:'portkey',
    access:{type:'GUEST', authorized:false}};
}

function fixture({uncertain = false} = {}) {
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
  const verifier = createHttpsGuestVerifier({site:'home', ap, request, multipleGuests:true, wait});
  const flow = homeHttpsFlow({verifier, code, dashboard:'local dashboard', multipleGuests:true, now:() => time, wait});

  async function send(url, {ip, cookie, body, operator = false} = {}) {
    const method = body === undefined ? 'GET' : 'POST';
    const req = Readable.from(body === undefined ? [] : [body.toString()]);
    Object.assign(req, {url, method, socket:{remoteAddress:operator ? '127.0.0.1' : ip, encrypted:!operator},
      headers:{host:operator ? dashboardHost : new URL(origin).host, cookie,
        ...(method === 'POST' && {origin, 'content-type':'application/x-www-form-urlencoded'})}});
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
  return {first, second, clients, writes, reading, count, entry, form, admit, submit,
    advance:milliseconds => { time += milliseconds; }};
}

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
