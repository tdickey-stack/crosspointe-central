import {normalizeContact} from './guest-match.mjs';

// Defaults let the existing validator normalize one directory field at a time.
const validationContact = {
  firstName: 'Sample', lastName: 'Name', email: 'sample@example.com', phone: '6155550100',
};

const nicknameGroups = [
  ['alexander', 'alex'], ['alexandra', 'alex'], ['andrew', 'andy', 'drew'],
  ['anthony', 'tony'], ['benjamin', 'ben'], ['christopher', 'chris'], ['daniel', 'dan', 'danny'],
  ['david', 'dave'], ['elizabeth', 'liz', 'lizzie', 'beth', 'eliza', 'betty'],
  ['james', 'jim', 'jimmy'], ['jennifer', 'jen', 'jenny'], ['john', 'johnny', 'jack'],
  ['jonathan', 'jon', 'jonny'], ['joseph', 'joe', 'joey'], ['katherine', 'kate', 'katie', 'kathy'],
  ['margaret', 'maggie', 'meg', 'peggy'], ['matthew', 'matt'], ['michael', 'mike', 'mikey'],
  ['nicholas', 'nick'], ['patricia', 'pat', 'patty'], ['patrick', 'pat'],
  ['rebecca', 'becca', 'becky'], ['richard', 'rick', 'dick'], ['robert', 'rob', 'bob', 'bobby'],
  ['samantha', 'sam'], ['samuel', 'sam', 'sammy'], ['stephen', 'steve'], ['steven', 'steve'],
  ['susan', 'sue', 'susie'], ['thomas', 'tom', 'tommy'], ['timothy', 'tim'], ['william', 'will', 'bill', 'billy', 'liam'],
];

function cleanName(value) {
  if (typeof value !== 'string') return value;
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ')
    .replace(/[‘ʼ]/gu, '’').replace(/[‐‑–]/gu, '-');
}

function nameKey(value) {
  return value.toLowerCase().replace(/[.'’]/gu, '').replace(/\s*-\s*/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function normalizeDirectory(records) {
  if (!Array.isArray(records)) return null;

  const ids = new Set();
  const people = [];
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || !record.id.trim() || record.id.trim() !== record.id || ids.has(record.id)
      || !['active', 'inactive'].includes(record.status) || typeof record.child !== 'boolean'
      || !Array.isArray(record.emails) || !Array.isArray(record.phones)) return null;

    const name = normalizeContact({...validationContact, firstName: cleanName(record.firstName), lastName: cleanName(record.lastName)});
    if (!name) return null;

    const firstNames = new Set([nameKey(name.firstName)]);
    for (const alias of [record.givenName, record.nickname]) {
      if (alias === undefined) continue;
      const normalized = normalizeContact({...validationContact, firstName: cleanName(alias)});
      if (!normalized) return null;
      firstNames.add(nameKey(normalized.firstName));
    }
    const emails = Array.from(record.emails, email => normalizeContact({...validationContact, email})?.email);
    const phones = Array.from(record.phones, phone => normalizeContact({...validationContact, phone})?.phone);
    if (emails.includes(undefined) || phones.includes(undefined)) return null;

    ids.add(record.id);
    people.push({id: record.id, status: record.status, child: record.child, firstNames,
      lastName: nameKey(name.lastName), emails, phones});
  }
  return people;
}

function isCloseSpelling(a, b) {
  const [short, long] = [[...a], [...b]].sort((left, right) => left.length - right.length);
  if (short.length < 4 || long.length - short.length > 1) return false;

  const difference = long.findIndex((letter, index) => letter !== short[index]);
  if (difference < 0) return false;
  const afterDifference = difference + 1;
  if (short.length !== long.length) {
    return short.slice(difference).join('') === long.slice(afterDifference).join('');
  }
  return short.slice(afterDifference).join('') === long.slice(afterDifference).join('')
    || (short[difference] === long[afterDifference] && long[difference] === short[afterDifference]
      && short.slice(difference + 2).join('') === long.slice(difference + 2).join(''));
}

function identifyCandidate(person, contact) {
  const firstName = person.firstNames.has(contact.firstName);
  const lastName = person.lastName === contact.lastName;
  const name = firstName && lastName;
  const email = person.emails.includes(contact.email);
  const phone = person.phones.includes(contact.phone);
  const possibleNickname = !name && lastName && nicknameGroups.some(group =>
    group.includes(contact.firstName) && group.some(alias => person.firstNames.has(alias)));
  const possibleTypo = !name && !possibleNickname && (
    (lastName && [...person.firstNames].some(value => isCloseSpelling(value, contact.firstName)))
    || (firstName && isCloseSpelling(person.lastName, contact.lastName)));
  if (!name && !email && !phone && !possibleNickname && !possibleTypo) return null;

  const hints = [];
  if (name) hints.push('Same name');
  else if (possibleNickname) hints.push('Possible nickname with the same last name');
  else if (possibleTypo) hints.push('Similar name spelling');
  else hints.push('Different name');
  if (email) hints.push('same email');
  if (phone) hints.push('same phone');
  if (person.status === 'inactive') hints.push('inactive record');
  if (person.child) hints.push('child record');

  const candidate = {id: person.id, name, email, phone, hint: `${hints.join(', ')}.`};
  const score = Number(name) * 6 + Number(email) * 4 + Number(phone) * 4
    + Number(possibleNickname) * 2 + Number(possibleTypo);
  return {candidate, score, child: person.child, inactive: person.status === 'inactive'};
}

export function normalizeRegistrationContact(contact) {
  return normalizeContact({
    firstName: cleanName(contact?.firstName), lastName: cleanName(contact?.lastName),
    email: contact?.email, phone: contact?.phone,
  });
}

export function decideRegistration(contact, records) {
  const result = {personId: null, candidates: [], updates: []};
  const normalized = normalizeRegistrationContact(contact);
  if (!normalized) return {...result, status: 'pending', reason: 'The submitted contact details are incomplete or invalid.'};

  const people = normalizeDirectory(records);
  if (!people) return {...result, status: 'pending', reason: 'The directory lookup is incomplete or invalid.'};

  const matchingContact = {...normalized, firstName: nameKey(normalized.firstName), lastName: nameKey(normalized.lastName)};
  const ranked = people.map(person => identifyCandidate(person, matchingContact)).filter(Boolean)
    .sort((a, b) => b.score - a.score);
  result.candidates = ranked.map(match => match.candidate);
  if (!ranked.length) return {...result, status: 'new', reason: 'No directory record has a matching contact detail or a credible name match.'};
  if (ranked.length > 1) return {...result, status: 'review', reason: 'More than one directory record could be associated with this submission.'};

  const [{candidate, child, inactive}] = ranked;
  if (child) return {...result, status: 'review', reason: 'This is a child profile. Only adult profiles can be linked.'};
  if (!candidate.name) return {...result, status: 'review', reason: 'The directory name needs confirmation before the record can be linked.'};
  if (!candidate.email && !candidate.phone) return {...result, status: 'review', reason: 'The name matches, but neither submitted contact detail matches the record.'};

  const updates = ['email', 'phone'].filter(field => !candidate[field]);
  const evidence = updates.length ? 'one contact detail' : 'both contact details';
  const change = updates.length ? ` Review the submitted ${updates[0]} before changing the directory record.` : '';
  return {...result, status: 'matched', personId: candidate.id, updates, reactivate: inactive,
    reason: `The name and ${evidence} identify one ${inactive ? 'inactive' : 'active'} adult record.${change}`};
}
