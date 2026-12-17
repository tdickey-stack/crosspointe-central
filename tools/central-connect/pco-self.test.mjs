import assert from 'node:assert/strict';
import test from 'node:test';
import {createSelfMatch} from './pco-self.mjs';

const creds = {appId: 'test-app', secret: 'test-secret'};
const contact = {firstName: 'Leah', lastName: 'Test', email: 'leah+test@example.com', phone: '4055550138'};
const org = {data: {type: 'Organization', id: '2453'}};
const paths = {org: '/people/v2', me: '/people/v2/me', people: '/people/v2/people'};
const respond = (data, status = 200) => Response.json(data, {status});

function profile(id = '55', {
  status = 'active',
  firstName = contact.firstName,
  email = contact.email,
  phone = contact.phone,
  child = false,
} = {}) {
  const emailLink = {id: 'email' + id, type: 'Email'};
  const phoneLink = {id: 'phone' + id, type: 'PhoneNumber'};
  return {
    data: {
      id,
      type: 'Person',
      attributes: {first_name: firstName, last_name: contact.lastName, status, child},
      relationships: {emails: {data: [emailLink]}, phone_numbers: {data: [phoneLink]}},
    },
    included: [
      {...emailLink, attributes: {address: email}},
      {...phoneLink, attributes: {number: phone, e164: '+1' + phone}},
    ],
  };
}

function mockTransport({profileForMe = () => profile(), profiles = [profile()], beforeRequest} = {}) {
  const calls = [];
  const transport = async (rawUrl, options) => {
    const url = new URL(rawUrl);
    calls.push(url);
    if (beforeRequest) await beforeRequest(url);
    assert.equal(url.origin, 'https://api.planningcenteronline.com');
    assert.equal(options.method, 'GET');
    assert.match(options.headers['User-Agent'],/Central Connect/);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from(creds.appId + ':' + creds.secret).toString('base64'));
    assert.equal(options.headers['X-PCO-API-Version'], '2026-10-05');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body, undefined);
    if (url.pathname === paths.org) return respond(org);
    if (url.pathname === paths.me) {
      assert.equal(url.searchParams.get('include'), 'emails,phone_numbers');
      return respond(profileForMe());
    }
    if (url.pathname === paths.people) {
      const query = url.searchParams;
      const rows = profiles.filter(row => {
        if (row.data.attributes.status !== query.get('where[status]')) return false;
        if (query.has('where[first_name]')) {
          return row.data.attributes.first_name === query.get('where[first_name]') &&
            row.data.attributes.last_name === query.get('where[last_name]');
        }
        if (query.has('where[emails][address]')) {
          return row.included[0].attributes.address === query.get('where[emails][address]');
        }
        if (query.has('where[search_phone_number_e164]')) {
          return row.included[1].attributes.e164 === query.get('where[search_phone_number_e164]');
        }
        assert.ok(query.has('where[search_phone_number]'));
        return row.included[1].attributes.number === query.get('where[search_phone_number]');
      }).map(row => row.data);
      return respond({data: rows, meta: {count: rows.length, total_count: rows.length}});
    }
    const found = profiles.find(row => url.pathname === paths.people + '/' + row.data.id);
    assert.ok(found);
    return respond(found);
  };
  return {calls, transport};
}

test('verifies the organization and credential owner eagerly, then verifies unique exact self', async () => {
  const {transport, calls} = mockTransport();
  const register = await createSelfMatch({...creds, transport});
  assert.deepEqual(calls.map(url => url.pathname), [paths.org, paths.me]);
  assert.deepEqual(await register({contact: {...contact, firstName: 'LEAH'}, active: () => true}), {kind: 'match', personId: '55'});
  assert.equal(calls[2].pathname, paths.me);
  assert.equal(calls.filter(url => url.pathname === paths.people).length, 8);
  assert.ok(calls.some(url => url.searchParams.get('where[first_name]') === 'Leah'));
  assert.equal(calls.at(-1).pathname, paths.people + '/55');
});

test('does not send a different contact to Planning Center', async () => {
  const {transport, calls} = mockTransport();
  const register = await createSelfMatch({...creds, transport});
  for (const other of [
    {...contact, firstName: 'Different'},
    {...contact, email: 'different@example.com'},
    {...contact, phone: '4055550148'},
    undefined,
  ]) {
    assert.deepEqual(await register({contact: other}), {kind: 'mismatch'});
  }
  assert.deepEqual(calls.map(url => url.pathname), [paths.org, paths.me, paths.me, paths.me, paths.me]);
  assert.ok(calls.every(url => !url.href.includes('different')));
});

test('sends confirmed self matches to review when another record matches a name, email, or phone', async () => {
  for (const conflict of [
    profile('56', {email: 'other@example.com', phone: '4055550158'}),
    profile('56', {firstName: 'Annie', status: 'inactive', phone: '4055550158'}),
    profile('56', {firstName: 'Annie', child: true, email: 'other@example.com'}),
  ]) {
    const {transport} = mockTransport({profiles: [profile(), conflict]});
    const register = await createSelfMatch({...creds, transport});
    assert.deepEqual(await register({contact}), {kind: 'review'});
  }
});

test('fails closed when the profile identity changes, records are missing, or the caller is inactive', async () => {
  let self = profile();
  const {transport, calls} = mockTransport({profileForMe: () => self, profiles: []});
  const register = await createSelfMatch({...creds, transport});
  assert.deepEqual(await register({contact, active: false}), {kind: 'unavailable'});
  assert.equal(calls.length, 2);
  self = profile('56');
  assert.deepEqual(await register({contact}), {kind: 'unavailable'});
  assert.equal(calls.length, 3);
  self = profile();
  assert.deepEqual(await register({contact}), {kind: 'unavailable'});
  assert.equal(calls.length, 12);
});

test('checks liveness again before any contact query can leave', async () => {
  let active = true;
  let reads = 0;
  const {transport, calls} = mockTransport({beforeRequest: url => {
    if (url.pathname === paths.me && ++reads === 2) active = false;
  }});
  const register = await createSelfMatch({...creds, transport});
  assert.deepEqual(await register({contact, active: () => active}), {kind: 'unavailable'});
  assert.deepEqual(calls.map(url => url.pathname), [paths.org, paths.me, paths.me]);
});

test('classifies sanitized setup errors without allowing write or redirect requests', async () => {
  await assert.rejects(createSelfMatch({appId: '', secret: ''}), {code: 'auth'});
  for (const [transport, code] of [
    [async () => respond({}, 401), 'auth'],
    [async () => respond({}, 403), 'auth'],
    [async () => respond({data: {type: 'Organization', id: '19'}}), 'org'],
    [async url => respond(new URL(url).pathname === paths.org ? org : profile('55', {child: true})), 'profile'],
    [async url => respond(new URL(url).pathname === paths.org ? org : profile('55', {status: 'inactive'})), 'profile'],
    [async url => respond(new URL(url).pathname === paths.org ? org : {...profile(), included: []}), 'profile'],
    [async () => Object.defineProperty(respond(org),'redirected',{value:true}), 'unavailable'],
    [async () => respond({},429), 'unavailable'],
    [async () => respond({},503), 'unavailable'],
    [async () => new Response('not valid JSON'), 'unavailable'],
    [async () => { throw new Error('secret or address can leak here'); }, 'unavailable'],
  ]) {
    await assert.rejects(createSelfMatch({...creds, transport}), error => {
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /secret|example\.com/);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test('cancels oversized streamed People responses without exposing the body', async () => {
  let cancelled = false;
  const transport = async () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(600000)); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(createSelfMatch({...creds,transport}), {code:'unavailable'});
  assert.equal(cancelled,true);
});
