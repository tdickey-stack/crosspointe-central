import test from 'node:test';
import assert from 'node:assert/strict';
import {createHttpsGuestVerifier} from './https-guest.mjs';

const mac = '02:00:00:00:00:01';
const ap = '02:00:00:00:00:02';
const peer = '192.168.5.20';
const base = '/proxy/network/integration/v1/sites/home';
const copy = value => structuredClone(value);
function fixture() {
  const state = {
    row:{id:'client-1', macAddress:mac, ipAddress:peer, type:'WIRELESS',
      connectedAt:'2026-12-15T12:00:00Z', uplinkDeviceId:'portkey', access:{type:'GUEST', authorized:false}},
    device:{id:'portkey', macAddress:ap}, calls:[], posts:0, absent:false,
  };
  async function request(options) {
    state.calls.push(copy(options));
    if (state.failure) throw new Error('private controller response must not leak');
    if (options.method === 'POST') {
      state.posts++;
      assert.equal(options.path, base + '/clients/' + state.row.id + '/actions');
      assert.deepEqual(options.body, {action:'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes:60});
      if (state.post) return state.post();
      state.row.access.authorized = true;
      return;
    }
    if (options.path.startsWith(base + '/clients?')) {
      const parsed = new URL(options.path, 'https://console');
      assert.equal(parsed.searchParams.get('filter'), `macAddress.eq('${state.row.macAddress.toLowerCase()}')`);
      assert.equal(parsed.searchParams.get('limit'), '1');
      return state.page ?? {offset:0, count:state.absent ? 0 : 1, totalCount:state.absent ? 0 : 1,
        data:state.absent ? [] : [copy(state.summary ?? state.row)]};
    }
    if (options.path.startsWith(base + '/clients/')) return copy(state.row);
    if (options.path.startsWith(base + '/devices/')) return copy(state.device);
    throw Error('Unexpected request');
  }
  const verifier = createHttpsGuestVerifier({site:'home', ap, request, wait:async delay => state.onWait?.(delay)});
  const input = (params={}, address=peer, path='/guest/s/default/') => ({remoteAddress:address,
    url:new URL('https://portal.example' + path + '?' + new URLSearchParams({id:state.row.macAddress, ...params}))});
  return {state, verifier, input};
}
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code && !error.message.includes('private controller'));

test('configuration is home-scoped and cannot use an unresolved site', () => {
  for (const options of [{}, {site:'auto',ap,request(){}}, {site:'../x',ap,request(){}},
    {site:'home',ap:'bad',request(){}}, {site:'home',ap}]) {
    assert.throws(() => createHttpsGuestVerifier(options), {code:'invalid-settings'});
  }
});

test('missing SSID/AP and mismatched AP are safe only after a full live AP lookup', async () => {
  const {state, verifier, input} = fixture();
  const a = await verifier.admit(input());
  const b = await verifier.admit(input({ap:'02:00:00:00:00:99'}, '::ffff:' + peer, '/'));
  assert.equal(a.connection, b.connection);
  assert.equal(a, b);
  assert.equal(state.posts, 0);
  assert.equal(state.calls.filter(c => c.path === base + '/devices/portkey').length, 2);
  assert.equal(state.calls.filter(c => c.path === base + '/clients/client-1').length, 2);
  assert.equal(await a.present(), false);
  assert.equal(await a.status(), 'unknown');
  assert.equal(await a.grant(), true);
  assert.equal(state.posts, 1);
  assert.equal(await a.present(), true);
  assert.equal(await a.status(), 'connected');
  await rejects(a.grant(), 'grant-already-attempted');
  await rejects(verifier.admit(input()), 'already-authorized');
});

for (const [label, mutate, code] of [
  ['wrong subnet', i => i.remoteAddress='192.168.1.20', 'wrong-peer'],
  ['network address', i => i.remoteAddress='192.168.5.0', 'wrong-peer'],
  ['gateway address', i => i.remoteAddress='192.168.5.1', 'wrong-peer'],
  ['broadcast address', i => i.remoteAddress='192.168.5.255', 'wrong-peer'],
  ['IPv6', i => i.remoteAddress='::1', 'wrong-peer'],
  ['leading zero IPv4', i => i.remoteAddress='192.168.5.020', 'wrong-peer'],
  ['HTTP', i => i.url.protocol='http:', 'invalid-redirect'],
  ['wrong path', i => i.url.pathname='/guest/s/another/', 'invalid-redirect'],
  ['fragment', i => i.url.hash='bad', 'invalid-redirect'],
  ['missing ID', i => i.url.searchParams.delete('id'), 'invalid-device'],
  ['malformed ID', i => i.url.searchParams.set('id', "x')"), 'invalid-device'],
  ['duplicate ID', i => i.url.searchParams.append('id',mac), 'duplicate-parameter'],
  ['duplicate unrelated parameter', i => {i.url.searchParams.append('x','1');i.url.searchParams.append('x','2');}, 'duplicate-parameter'],
  ['wrong SSID', i => i.url.searchParams.set('ssid','Other'), 'wrong-ssid'],
  ['empty SSID', i => i.url.searchParams.set('ssid',''), 'wrong-ssid'],
  ['malformed AP', i => i.url.searchParams.set('ap','invalid'), 'invalid-ap'],
]) test('rejects ' + label + ' before controller access', async () => {
  const {state, verifier, input} = fixture(); const i = input(); mutate(i);
  await rejects(verifier.admit(i), code);
  assert.equal(state.calls.length, 0);
});

for (const [label, mutate, code] of [
  ['missing IP', s => delete s.row.ipAddress, 'peer-ip-missing'],
  ['summary MAC disagrees', s => s.summary={...s.row,macAddress:'02:00:00:00:00:09'}, 'summary-mac-mismatch'],
  ['wrong IP', s => s.row.ipAddress='192.168.5.21', 'peer-ip-mismatch'],
  ['wired device', s => s.row.type='WIRED', 'not-wireless'],
  ['default access', s => s.row.access.type='DEFAULT', 'not-guest'],
  ['missing access status', s => delete s.row.access.authorized, 'guest-status-missing'],
  ['already authorized', s => s.row.access.authorized=true, 'already-authorized'],
  ['missing connection time', s => delete s.row.connectedAt, 'missing-connection-time'],
  ['invalid connection time', s => s.row.connectedAt='yesterday', 'missing-connection-time'],
  ['missing uplink', s => delete s.row.uplinkDeviceId, 'missing-uplink'],
  ['unsafe uplink', s => s.row.uplinkDeviceId='../x', 'missing-uplink'],
  ['wrong AP', s => s.device.macAddress='02:00:00:00:00:88', 'wrong-uplink'],
  ['wrong device ID', s => s.device.id='other', 'wrong-uplink'],
  ['inconsistent list/detail', s => {s.summary=copy(s.row);s.summary.ipAddress='192.168.5.22';}, 'connection-changed'],
  ['invalid page counts', s => s.page={offset:0,count:1,totalCount:2,data:[s.row]}, 'invalid-client-page'],
  ['absent client', s => s.absent=true, 'not-connected'],
  ['controller error', s => s.failure=true, 'controller-unavailable'],
]) test('rejects controller evidence: ' + label, async () => {
  const {state, verifier, input} = fixture(); mutate(state);
  await rejects(verifier.admit(input()), code);
  assert.equal(state.posts, 0);
});

test('fresh MAC and IP create fresh opaque admissions', async () => {
  const {state, verifier, input} = fixture();
  const first = await verifier.admit(input());
  state.row = {...state.row, id:'client-2', macAddress:'02:00:00:00:00:03', ipAddress:'192.168.5.21'};
  const second = await verifier.admit(input({},'192.168.5.21'));
  assert.notEqual(first.connection, second.connection);
  assert.ok(!second.connection.includes(state.row.macAddress));
  assert.equal(await second.grant(), true);
});

test('simultaneous redirects and grants cannot duplicate a write', async () => {
  const {state, verifier, input} = fixture();
  const [a,b] = await Promise.all([verifier.admit(input()),verifier.admit(input())]);
  const results = await Promise.allSettled([a.grant(), b.grant()]);
  assert.deepEqual(results.map(r=>r.status), ['fulfilled','rejected']);
  assert.equal(results[1].reason.code,'grant-already-attempted');
  assert.equal(state.posts,1);
});

test('uncertain writes stay consumed across repeat redirects and fresh identities', async () => {
  const {state, verifier, input} = fixture();
  const a = await verifier.admit(input());
  state.post = () => {throw Error('uncertain private payload');};
  await rejects(a.grant(),'controller-unavailable');
  const again = await verifier.admit(input());
  assert.equal(again.connection,a.connection);
  await rejects(again.grant(),'grant-already-attempted');
  state.row = {...state.row,id:'client-2',macAddress:'02:00:00:00:00:03',ipAddress:'192.168.5.21'};
  const other = await verifier.admit(input({},'192.168.5.21'));
  await rejects(other.grant(),'grant-already-attempted');
  assert.equal(state.posts,1);
});

for (const field of ['ipAddress','connectedAt','uplinkDeviceId','id']) {
  test('connection change before grant invalidates the handle: ' + field, async () => {
    const {state, verifier, input} = fixture(); const a = await verifier.admit(input());
    const original = copy(state.row);
    state.row[field] = {ipAddress:'192.168.5.23',connectedAt:'2026-12-15T12:01:00Z',uplinkDeviceId:'other-ap',id:'client-2'}[field];
    await assert.rejects(a.grant());
    assert.equal(state.posts,0);
    state.row=original;
    await rejects(a.grant(),'stale-admission');
    await rejects(verifier.admit(input()),'stale-admission');
  });
}

test('externally authorized client is not mistaken for this portal grant', async () => {
  const {state,verifier,input}=fixture();const a=await verifier.admit(input());
  state.row.access.authorized=true;
  await rejects(a.grant(),'already-authorized');
  assert.equal(await a.present(),false);
  assert.equal(await a.status(),'unknown');
  assert.equal(state.posts,0);
});

for (const kind of ['not-authorized','changed-time','changed-ap','gone']) {
  test('post-write confirmation fails safely: '+kind, async () => {
    const {state,verifier,input}=fixture();const a=await verifier.admit(input());
    state.post=()=>{
      if(kind==='not-authorized') return;
      state.row.access.authorized=true;
      if(kind==='changed-time') state.row.connectedAt='2026-12-15T12:01:00Z';
      if(kind==='changed-ap') state.device.macAddress='02:00:00:00:00:99';
      if(kind==='gone') state.absent=true;
    };
    await assert.rejects(a.grant());
    assert.equal(await a.present(),false);
    await rejects(a.grant(),'grant-already-attempted');
    assert.equal(state.posts,1);
  });
}

test('absence means away; reappearance cannot revive a stale handle', async () => {
  const {state,verifier,input}=fixture();const a=await verifier.admit(input());
  await a.grant();state.absent=true;
  assert.equal(await a.status(),'away');state.absent=false;
  assert.equal(await a.status(),'unknown');assert.equal(await a.present(),false);
});

test('read outages report unknown without exposing errors or issuing actions', async () => {
  const {state,verifier,input}=fixture();const a=await verifier.admit(input());
  await a.grant();state.failure=true;
  assert.equal(await a.status(),'unknown');assert.equal(await a.present(),false);
  assert.equal(state.posts,1);
});

test('closing the launcher while revalidating a grant cancels the pending write',async () => {
  const {verifier, input, state} = fixture();
  const session = await verifier.admit(input());
  const action = session.grant();
  await Promise.resolve();
  verifier.close();
  await rejects(action,'closed');
  assert.equal(state.posts,0);
});

test('delayed grant confirmation polls the same connection without repeating the write',async()=>{
  const {state,verifier,input}=fixture();
  const session=await verifier.admit(input());
  state.post=()=>{};
  state.onWait=()=>{state.row.access.authorized=true;};
  assert.equal(await session.grant(),true);
  assert.equal(state.posts,1);
});
