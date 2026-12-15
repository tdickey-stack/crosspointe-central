import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {createGuestAdapter} from './unifi-guest.mjs';

const settings = {site: 'test-site', phone: '192.168.50.20', mac: '02:00:00:00:00:01'};
const ssid = 'Test Guest';
const ap = '02:00:00:00:00:AB';
const id = '13c04d47-e248-4094-b1ef-b5784eb50b67';
const clientsPath = '/proxy/network/integration/v1/sites/test-site/clients';
const guestPath = `${clientsPath}/${id}`;
const guest = {
  id, macAddress: settings.mac, ipAddress: settings.phone, type: 'WIRELESS',
  connectedAt: '2026-12-14T00:00:00Z', access: {type: 'GUEST', authorized: false},
};

function redirect() {
  const url = new URL('http://guest.example.test/guest/s/default/');
  for (const [key, value] of Object.entries({id: settings.mac, ssid, ap: ap.toLowerCase(),
    url: 'http://destination.example.test/'})) url.searchParams.set(key, value);
  return {url, remoteAddress: settings.phone};
}

const page = (...data) => ({offset: 0, count: data.length, totalCount: data.length, data});

function setup({brief = false, authorize = true, recheckError = false} = {}) {
  const calls = [];
  const state = {row: structuredClone(guest)};
  const request = async options => {
    calls.push(options);
    const {method, path, body} = options;
    if (path.startsWith(`${clientsPath}?`)) {
      assert.equal(method, 'GET');
      const query = new URL(path, 'https://console.example.test').searchParams;
      assert.equal(query.get('filter'), `macAddress.eq('${settings.mac}')`);
      assert.equal(query.get('limit'), '1');
      if ('page' in state) return state.page;
      if (!state.row) return page();
      return page(brief ? {id: state.row.id, macAddress: state.row.macAddress} : state.row);
    }
    if (path === guestPath && method === 'GET') {
      if (recheckError && state.row.access.authorized) throw Error('sensitive controller identifier');
      return state.row;
    }
    assert.equal(path, `${guestPath}/actions`);
    assert.equal(method, 'POST');
    assert.deepEqual(body, {action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes: 60});
    state.row.access.authorized = authorize;
    return null;
  };
  return {adapter: createGuestAdapter({settings, ssid, ap, request}), state, calls};
}

const writes = calls => calls.filter(({method}) => method === 'POST');

test('requires a request injection and a verified admission', async () => {
  assert.throws(() => createGuestAdapter({settings, ssid, ap}), /Invalid guest adapter settings/);
  const {adapter, calls} = setup();
  await assert.rejects(adapter.grant(), /admission is required/);
  assert.equal(await adapter.present(), false);
  assert.deepEqual(calls, []);
});

test('rejects redirects and peers outside the configured phone, AP, SSID, and route', async () => {
  const {adapter, calls} = setup();
  for (const alter of [
    request => { request.remoteAddress = '192.168.50.21'; },
    request => { request.url.pathname = '/other/'; },
    request => { request.url.searchParams.set('id', '02:00:00:00:00:03'); },
    request => { request.url.searchParams.set('ssid', 'Other Guest'); },
    request => { request.url.searchParams.set('ap', '02:00:00:00:00:03'); },
    request => { request.url.searchParams.delete('ap'); },
    request => { request.url.searchParams.append('ssid', ssid); },
    request => { request.url.searchParams.append('url', 'https://other.example.test'); },
  ]) {
    const request = redirect();
    alter(request);
    await assert.rejects(adapter.admit(request), /request did not match/);
    await assert.rejects(adapter.grant(), /admission is required/);
  }
  assert.deepEqual(calls, []);
});

test('fails closed on invalid pages, wrong identities and unverified guest access', async () => {
  const {adapter, state, calls} = setup();
  for (const response of [null, page(), page(guest, guest), {...page(guest), totalCount: 2},
    page({...guest, id: '../other'}), page({...guest, macAddress: ap}),
    page({...guest, ipAddress: '192.168.50.21'}), page({...guest, type: 'WIRED'}),
    page({...guest, access: {type: 'DEFAULT', authorized: true}}),
    page({...guest, access: {type: 'GUEST', authorized: 'false'}}),
  ]) {
    state.page = response;
    await assert.rejects(adapter.admit(redirect()), /Guest/);
    await assert.rejects(adapter.grant(), /admission is required/);
  }
  assert.deepEqual(writes(calls), []);
});

test('rechecks and authorizes just the matched guest once, then confirms it', async () => {
  const {adapter, calls} = setup({brief: true});
  const inbound = redirect();
  inbound.remoteAddress = `::ffff:${settings.phone}`;
  assert.equal(await adapter.admit(inbound), true);
  assert.equal(await adapter.present(), false);
  assert.deepEqual(await Promise.all([adapter.grant(), adapter.grant()]), [true, true]);
  assert.equal(await adapter.present(), true);
  assert.equal(writes(calls).length, 1);
  const writeIndex = calls.indexOf(writes(calls)[0]);
  assert.deepEqual(calls[writeIndex + 1], {method: 'GET', path: guestPath});
});

test('requires a new admission after the phone disconnects or reconnects', async () => {
  const {adapter, calls, state} = setup();
  await adapter.admit(redirect());
  state.row.connectedAt = '2026-12-14T00:01:00Z';
  await assert.rejects(adapter.grant(), /not connected/);
  assert.deepEqual(writes(calls), []);
  await adapter.admit(redirect());
  await adapter.grant();
  state.row = null;
  assert.equal(await adapter.present(), false);
  state.row = {...guest, access: {type: 'GUEST', authorized: true}};
  assert.equal(await adapter.present(), false);
});

test('does not extend access for an already authorized guest', async () => {
  const {adapter, calls, state} = setup();
  state.row.access.authorized = true;
  await adapter.admit(redirect());
  assert.equal(await adapter.grant(), true);
  assert.equal(await adapter.present(), true);
  state.row.access.authorized = false;
  await assert.rejects(adapter.grant(), /new admission/);
  assert.equal(await adapter.present(), false);
  assert.deepEqual(writes(calls), []);
});

test('does not repeat an action that failed confirmation', async () => {
  const {adapter, calls} = setup({authorize: false});
  await adapter.admit(redirect());
  await assert.rejects(adapter.grant(), /authorization was not confirmed/);
  await assert.rejects(adapter.grant(), /new admission/);
  assert.equal(writes(calls).length, 1);
});

test('sanitizes transport errors, then lets the controller confirm without another write', async () => {
  const {adapter, calls} = setup({recheckError: true});
  await adapter.admit(redirect());
  await assert.rejects(adapter.grant(), {message: 'Guest controller request failed'});
  assert.equal(await adapter.grant(), true);
  assert.equal(writes(calls).length, 1);
});

 test('replayed redirects cannot repeat an uncertain authorization on the same connection', async () => {
  const {adapter, calls, state} = setup({authorize:false, brief:true});
  await adapter.admit(redirect());
  await assert.rejects(adapter.grant(), /not confirmed/);
  await adapter.admit(redirect());
  await assert.rejects(adapter.grant(), /new admission/);
  assert.equal(writes(calls).length, 1);
  state.row.connectedAt = '2026-12-14T00:01:00Z';
  await adapter.admit(redirect());
  await assert.rejects(adapter.grant(), /not confirmed/);
  assert.equal(writes(calls).length, 2);
});

test('visit readings stop on revoked guest access and require an authorized guest on return',async()=>{
  const {adapter, state, calls}=setup();
  assert.equal(await adapter.status(),'unknown');
  await adapter.admit(redirect());
  assert.equal(await adapter.status(),'unknown');
  await adapter.grant();
  assert.equal(await adapter.status(),'connected');
  const phone=state.row;
  state.row=null;
  assert.equal(await adapter.status(),'away');
  state.row={...phone,connectedAt:'2026-12-14T00:01:00Z'};
  assert.equal(await adapter.status(),'connected');
  state.row.access.authorized=false;
  assert.equal(await adapter.status(),'unknown');
  state.row.access={type:'DEFAULT',authorized:true};
  await assert.rejects(adapter.status(),/identity/);
  assert.equal(writes(calls).length,1);
});
