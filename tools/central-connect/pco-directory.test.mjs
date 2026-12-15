import assert from 'node:assert/strict';
import test from 'node:test';
import {createPcoDirectory} from './pco-directory.mjs';

const contact = {firstName: 'Ava', lastName: "O'Brien", email: 'ava+guest@example.com', phone: '4055550142'};
const people = '/people/v2/people';

function makePerson(id, options = {}) {
  const {firstName = contact.firstName, lastName = contact.lastName, status = 'active', child = false,
    emails = [], phones = []} = options;
  const included = [];
  const related = (type, values, attribute) => ({
    data: values.map((value, index) => {
      const identifier = {type, id: id + '-' + index};
      const attributes = {[attribute]: value};
      included.push({...identifier, attributes});
      return identifier;
    }),
  });
  return {
    data: {
      type: 'Person',
      id,
      attributes: {first_name: firstName, last_name: lastName, status, child},
      relationships: {emails: related('Email', emails, 'address'), phone_numbers: related('PhoneNumber', phones, 'number')},
    },
    included,
  };
}

function page(data, total = data.length, next) {
  return {
    data,
    meta: {count: data.length, total_count: total, ...(next === undefined ? {} : {next: {offset: next}})},
  };
}

test('targeted lookup returns distinct duplicate names, active and inactive contact matches, and children', async () => {
  const profiles = [
    makePerson('1', {emails: ['unrelated@example.com', 'AVA+guest@example.com'], phones: ['(405) 555-0142', '+44 20 7946 0958']}),
    makePerson('2', {firstName: 'Alex', status: 'inactive', emails: [contact.email]}),
    makePerson('3', {firstName: 'Addie', child: true, phones: ['+1 405-555-0142']}),
    makePerson('4'),
  ];
  const statuses = [];
  const hydrated = [];
  const directory = createPcoDirectory({request: async req => {
    assert.equal(req.method, 'GET');
    const url = new URL(req.path, 'https://example.test');
    if (url.pathname !== people) {
      assert.equal(url.searchParams.get('include'), 'emails,phone_numbers');
      const id = url.pathname.split('/').at(-1);
      hydrated.push(id);
      return profiles.find(profile => profile.data.id === id);
    }
    const query = url.searchParams;
    const status = query.get('where[status]');
    statuses.push(status);
    const candidates = profiles.filter(profile => profile.data.attributes.status === status);
    const exactName = query.get('where[first_name]');
    if (exactName) {
      assert.equal(exactName, contact.firstName);
      assert.equal(query.get('where[last_name]'), contact.lastName);
      return page(candidates.filter(profile => ['1', '4'].includes(profile.data.id)).map(profile => profile.data));
    }
    if (query.has('where[emails][address]')) {
      assert.equal(query.get('where[emails][address]'), contact.email);
      assert.equal(query.get('include'), 'emails');
      return page(candidates.filter(profile => ['1', '2'].includes(profile.data.id)).map(profile => profile.data));
    }
    assert.ok(query.get('where[search_phone_number_e164]') === '+1' + contact.phone ||
      query.get('where[search_phone_number]') === contact.phone);
    return page(candidates.filter(profile => ['1', '3'].includes(profile.data.id)).map(profile => profile.data));
  }});
  assert.deepEqual(await directory.lookup(contact), [
    {id: '1', firstName: 'Ava', lastName: "O'Brien", emails: ['unrelated@example.com', contact.email], phones: [contact.phone], status: 'active', child: false},
    {id: '4', firstName: 'Ava', lastName: "O'Brien", emails: [], phones: [], status: 'active', child: false},
    {id: '3', firstName: 'Addie', lastName: "O'Brien", emails: [], phones: [contact.phone], status: 'active', child: true},
    {id: '2', firstName: 'Alex', lastName: "O'Brien", emails: [contact.email], phones: [], status: 'inactive', child: false},
  ]);
  assert.deepEqual(statuses, ['active', 'active', 'active', 'active', 'inactive', 'inactive', 'inactive', 'inactive']);
  assert.deepEqual(hydrated, ['1', '4', '3', '2']);
});

test('uses original search filters for every page and ignores link destinations', async () => {
  const profiles = [makePerson('1'), makePerson('2')];
  const offsets = [];
  const directory = createPcoDirectory({request: async ({path}) => {
    const url = new URL(path, 'https://example.test');
    const query = url.searchParams;
    if (url.pathname !== people) return profiles.find(profile => url.pathname === people + '/' + profile.data.id);
    if (query.get('where[status]') === 'active' && query.get('where[first_name]') === contact.firstName) {
      const offset = Number(query.get('offset'));
      offsets.push(offset);
      return offset === 0
        ? {...page([profiles[0].data], 2, 1), links: {next: 'https://untrusted.example/people'}}
        : page([profiles[1].data], 2);
    }
    return page([]);
  }});
  assert.deepEqual((await directory.lookup(contact)).map(record => record.id), ['1', '2']);
  assert.deepEqual(offsets, [0, 1]);
});

test('rejects incomplete, inconsistent, and oversized result sets', async () => {
  const person = makePerson('1').data;
  for (const [response, pattern] of [
    [{data: []}, /Incomplete/],
    [page([person], 2), /pagination/],
    [page([person], 55, 1), /oversized/],
    [page([person], 2, 1), /Inconsistent/],
  ]) {
    const directory = createPcoDirectory({request: async () => response});
    await assert.rejects(directory.lookup(contact), pattern);
  }
});

test('fails closed on missing associations or a candidate skipped by a targeted search', async () => {
  const person = makePerson('1', {emails: [contact.email]});
  for (const expected of [/Missing Planning Center contact resource/, /results did not agree/]) {
    const directory = createPcoDirectory({request: async ({path}) => {
      const url = new URL(path, 'https://example.test');
      const query = url.searchParams;
      if (url.pathname !== people) return expected.source.startsWith('Missing') ? {...person, included: []} : person;
      if (query.get('where[status]') === 'active' && query.has('where[first_name]')) return page([person.data]);
      return page([]);
    }});
    await assert.rejects(directory.lookup(contact), expected);
  }
});

test('reports confirmed empty searches and sanitizes transport errors', async () => {
  const empty = createPcoDirectory({request: async () => page([])});
  assert.deepEqual(await empty.lookup(contact), []);
  const failing = createPcoDirectory({request: async () => { throw new Error(contact.email); }});
  await assert.rejects(failing.lookup(contact), {message: 'Planning Center request failed'});
});

function postedResource(type, attributes = {}) {
  return {data: {type, id: '12', attributes, relationships: {person: {data: {type: 'Person', id: '12'}}}}};
}

test('creates a person, email, and phone with only explicitly provided data', async () => {
  const calls = [];
  const directory = createPcoDirectory({request: async request => {
    calls.push(request);
    const {type, attributes} = request.body.data;
    return postedResource(type, attributes);
  }});
  assert.deepEqual(await directory.create(contact), {id: '12'});
  assert.deepEqual(calls, [
    {method: 'POST', path: people, body: {data: {type: 'Person', attributes: {first_name: 'Ava', last_name: "O'Brien"}}}},
    {method: 'POST', path: people + '/12/emails', body: {data: {type: 'Email', attributes: {address: contact.email, location: 'Other'}}}},
    {method: 'POST', path: people + '/12/phone_numbers', body: {data: {type: 'PhoneNumber', attributes: {number: '+1' + contact.phone, location: 'Other'}}}},
  ]);
});

test('halts after every uncertain create step and reports the known person ID without retrying', async () => {
  const steps = ['person', 'email', 'phone'];
  for (const [index, step] of steps.entries()) {
    let calls = 0;
    const directory = createPcoDirectory({request: async ({body}) => {
      calls += 1;
      if (calls === index + 1) throw new Error(contact.email);
      return postedResource(body.data.type, body.data.attributes);
    }});
    await assert.rejects(directory.create(contact), {
      message: 'Planning Center creation needs staff review',
      code: 'PCO_CREATE_UNCERTAIN',
      personId: index === 0 ? undefined : '12',
      step,
    });
    assert.equal(calls, index + 1);
  }
});
