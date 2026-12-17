import assert from 'node:assert/strict';
import {test} from 'node:test';
import {decideRegistration, normalizeRegistrationContact} from './registration-match.mjs';

const guest = {firstName: 'Jordan', lastName: 'Taylor', email: 'jordan@example.com', phone: '6155550101'};
const adult = {
  id: 'sample-jordan', firstName: 'Jordan', lastName: 'Taylor',
  emails: ['jordan@example.com'], phones: ['6155550101'], status: 'active', child: false,
};
const unrelated = {
  id: 'sample-casey', firstName: 'Casey', lastName: 'Lee',
  emails: ['casey@example.com'], phones: ['6155550102'], status: 'active', child: false,
};

test('normalizes names with typographic punctuation and spacing at the registration entry point', () => {
  assert.deepEqual(normalizeRegistrationContact({
    firstName: '  Anne‑Marie  ', lastName: '  O‘Neil\u00A0 van\tDyke ',
    email: ' SAMPLE@Example.com ', phone: '+1 (615) 555-0101',
  }), {firstName: 'Anne-Marie', lastName: 'O’Neil van Dyke', email: 'sample@example.com', phone: '6155550101'});
  assert.equal(normalizeRegistrationContact({...guest, phone: 'invalid'}), null);
});

test('recognizes case, spacing, punctuation, and matching secondary contact entries', () => {
  const result = decideRegistration({
    firstName: '  aNNe‑mArie  ', lastName: 'o’NEIL  van   dYKe ',
    email: ' ALTERNATE@Example.com ', phone: '+1 (615) 555-0130',
  }, [{...adult, firstName: 'Anne Marie', lastName: 'ONeil van Dyke',
    emails: ['primary@example.com', ' Alternate@Example.com '], phones: ['6155550129', '1-615-555-0130']}]);
  assert.equal(result.status, 'matched');
  assert.equal(result.personId, adult.id);
  assert.deepEqual(result.updates, []);
  assert.deepEqual(result.candidates, [{id: adult.id, name: true, email: true, phone: true,
    hint: 'Same name, same email, same phone.'}]);
});

test('accepts a recorded given name or nickname with the same last name', () => {
  const person = {...adult, firstName: 'Jordy', givenName: 'Jordan', nickname: 'Jo'};
  for (const firstName of ['Jordy', 'Jordan', 'Jo']) {
    const result = decideRegistration({...guest, firstName}, [person]);
    assert.equal(result.status, 'matched');
    assert.equal(result.personId, adult.id);
  }
  assert.equal(decideRegistration({...guest, firstName: 'Jo', lastName: 'Lee'}, [person]).status, 'review');
});

test('matches an exact name and one contact while flagging a different or missing directory contact', () => {
  for (const person of [{...adult, phones: []}, {...adult, phones: ['6155550103']}]) {
    const result = decideRegistration(guest, [person]);
    assert.equal(result.status, 'matched');
    assert.equal(result.personId, adult.id);
    assert.deepEqual(result.updates, ['phone']);
    assert.match(result.reason, /Review the submitted phone/);
  }
  for (const person of [{...adult, emails: []}, {...adult, emails: ['previous@example.com']}]) {
    const result = decideRegistration(guest, [person]);
    assert.equal(result.status, 'matched');
    assert.deepEqual(result.updates, ['email']);
  }
});

test('only an unambiguous inactive adult match can request reactivation', () => {
  const inactive = {...adult, status:'inactive'};
  for (const person of [inactive, {...inactive,phones:[]}, {...inactive,emails:['old@example.com']}]) {
    const result = decideRegistration(guest,[person]);
    assert.equal(result.status,'matched');
    assert.equal(result.reactivate,true);
    assert.equal(result.personId,person.id);
    assert.equal(person.status,'inactive');
  }
  for (const people of [
    [{...inactive,child:true}], [{...inactive,firstName:'Jack'}],
    [{...inactive,phones:[],emails:[]}], [inactive,{...unrelated,phones:inactive.phones}],
  ]) {
    const result = decideRegistration(guest,people);
    assert.equal(result.status,'review');
    assert.ok(!result.reactivate);
    assert.equal(result.personId,null);
  }
  assert.equal(decideRegistration(guest,[adult]).reactivate,false);
});

test('routes contacts without a confirmed name, names without confirmed contacts and children to review', () => {
  for (const person of [
    {...adult, child: true}, {...adult, status: 'inactive', child:true},
    {...adult, phones: [], emails: []}, {...adult, phones: ['6155550199'], emails: ['other@example.com']},
    {...adult, firstName: 'Sally', phones: []}, {...adult, firstName: 'Sally', emails: []},
    {...adult, firstName: 'Sally'},
  ]) {
    const result = decideRegistration(guest, [person]);
    assert.equal(result.status, 'review');
    assert.equal(result.personId, null);
    assert.deepEqual(result.updates, []);
    assert.equal(result.candidates[0].id, adult.id);
  }
});

test('holds splits and shared detail for review and puts stronger evidence first', () => {
  const sharedName = {...unrelated, firstName: 'Jordan', lastName: 'Taylor'};
  const sharedEmail = {...unrelated, emails: [guest.email]};
  const sharedPhone = {...unrelated, phones: [guest.phone]};
  for (const candidate of [sharedName, sharedEmail, sharedPhone, {...sharedPhone, child: true}]) {
    const result = decideRegistration(guest, [candidate, adult]);
    assert.equal(result.status, 'review');
    assert.equal(result.personId, null);
    assert.deepEqual(result.candidates.map(value => value.id), [adult.id, unrelated.id]);
  }
  const result = decideRegistration(guest, [sharedPhone, {...adult, phones: []}]);
  assert.equal(result.status, 'review');
  assert.deepEqual(result.candidates.map(({id, name, email, phone}) => [id, name, email, phone]), [
    [adult.id, true, true, false], [unrelated.id, false, false, true],
  ]);
});

test('uses inferred nicknames and single-edit spelling similarities as review hints', () => {
  const formalName = {...adult, firstName: 'Elizabeth'};
  const nickname = decideRegistration({...guest, firstName: 'Liz'}, [formalName]);
  assert.equal(nickname.status, 'review');
  assert.equal(nickname.candidates[0].name, false);
  assert.match(nickname.candidates[0].hint, /Possible nickname/);
  const withoutContacts = {...adult, phones: [], emails: []};
  for (const contact of [
    {...guest, firstName: 'Jorden'}, {...guest, firstName: 'Jodan'}, {...guest, firstName: 'Jordann'},
    {...guest, firstName: 'Jodran'}, {...guest, lastName: 'Taylro'},
  ]) {
    const result = decideRegistration(contact, [withoutContacts]);
    assert.equal(result.status, 'review');
    assert.deepEqual(result.candidates[0], {id: adult.id, name: false, email: false, phone: false,
      hint: 'Similar name spelling.'});
  }
  const conflicting = {...unrelated, firstName: 'Jorden', lastName: guest.lastName};
  assert.equal(decideRegistration(guest, [adult, conflicting]).status, 'review');
});

test('returns new only for a complete directory with no credible candidate', () => {
  for (const records of [[], [unrelated], [{...unrelated, firstName: 'Jodran', lastName: 'Taylro'}],
    [{...unrelated, firstName: 'Jana', lastName: guest.lastName}]]) {
    const result = decideRegistration(guest, records);
    assert.equal(result.status, 'new');
    assert.equal(result.personId, null);
    assert.deepEqual(result.candidates, []);
    assert.deepEqual(result.updates, []);
  }
  const shortDifferentName = {...unrelated, firstName: 'Ana', lastName: 'Lee'};
  assert.equal(decideRegistration({...guest, firstName: 'Ann', lastName: 'Lee'}, [shortDifferentName]).status, 'new');
});

test('holds malformed inputs and directories pending even when another record would match', () => {
  for (const records of [undefined, {}, [adult, adult], [adult, null], [adult, {}], new Array(1),
    ...[
      {firstName: ''}, {emails: null}, {phones: undefined}, {emails: ['invalid']}, {phones: ['123']},
      {emails: new Array(1)}, {status: undefined}, {child: undefined}, {nickname: false},
    ].map(fields => [adult, {...unrelated, ...fields}])]) {
    const result = decideRegistration(guest, records);
    assert.equal(result.status, 'pending');
    assert.equal(result.personId, null);
    assert.deepEqual(result.candidates, []);
  }
  for (const contact of [null, {...guest, firstName: ''}, {...guest, email: ''}, {...guest, phone: '+440000000000'}]) {
    assert.equal(decideRegistration(contact, [adult]).status, 'pending');
  }
});
