import {normalizeContact} from './guest-match.mjs';

const PEOPLE = '/people/v2/people';
const STATUSES = ['active', 'inactive'];
const PAGE_SIZE = 25;
const MAX_CANDIDATES = 50;
const MAX_PAGES = 3;

function requireContact(input) {
  const contact = normalizeContact(input);
  // A leading or trailing percent sign changes PCO's equality filter.
  if (!contact || input.phone !== contact.phone || contact.email.startsWith('%') || contact.email.endsWith('%')) {
    throw new TypeError('Invalid Planning Center contact');
  }
  return contact;
}

function requireResource(resource, type) {
  if (resource?.type !== type || typeof resource.id !== 'string' || !/^[a-z0-9_-]+$/i.test(resource.id)) {
    throw new Error('Unexpected Planning Center resource');
  }
  return resource;
}

function readPhone(attributes) {
  if (!attributes || typeof attributes.number !== 'string' || !attributes.number.trim()) {
    throw new Error('Incomplete Planning Center phone number');
  }
  if (attributes.e164) {
    if (!/^\+[1-9]\d{6,14}$/.test(attributes.e164)) {
      throw new Error('Invalid Planning Center phone number');
    }
    return /^\+1\d{10}$/.test(attributes.e164) ? attributes.e164.slice(2) : null;
  }

  const number = attributes.number.trim();
  if (!/^(?:\+?\d|\()[\d ().-]*$/.test(number)) {
    throw new Error('Unrecognized Planning Center phone number');
  }
  const digits = number.replace(/\D/g, '');
  if (/^1\d{10}$/.test(digits)) return digits.slice(1);
  if (!number.startsWith('+') && /^\d{10}$/.test(digits)) return digits;
  if (number.startsWith('+') && /^[1-9]\d{6,14}$/.test(digits)) return null;
  throw new Error('Unrecognized Planning Center phone number');
}

function readEmail(attributes) {
  const address = typeof attributes?.address === 'string' && attributes.address.trim().toLowerCase();
  if (!address || address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw new Error('Incomplete Planning Center email address');
  }
  return address;
}

export function readPcoProfile(response, expectedId) {
  const person = requireResource(response?.data, 'Person');
  const {first_name, last_name, status, child} = person.attributes ?? {};
  if (person.id !== expectedId || typeof first_name !== 'string' || !first_name.trim() ||
      typeof last_name !== 'string' || !last_name.trim() || !STATUSES.includes(status) ||
      typeof child !== 'boolean' || (response.included !== undefined && !Array.isArray(response.included))) {
    throw new Error('Incomplete Planning Center profile');
  }

  const included = new Map();
  for (const resource of response.included ?? []) {
    if (resource?.type !== 'Email' && resource?.type !== 'PhoneNumber') {
      throw new Error('Unexpected Planning Center contact resource');
    }
    const key = resource.type + ':' + requireResource(resource, resource.type).id;
    if (included.has(key)) throw new Error('Duplicate Planning Center contact resource');
    included.set(key, resource.attributes);
  }

  const readRelationship = (name, type, read) => {
    const relationship = person.relationships?.[name];
    if (!Array.isArray(relationship?.data) || relationship.links?.next) {
      throw new Error('Incomplete Planning Center contact relationship');
    }
    const values = relationship.data.map(resource => {
      const key = type + ':' + requireResource(resource, type).id;
      if (!included.has(key)) throw new Error('Missing Planning Center contact resource');
      return read(included.get(key));
    });
    return [...new Set(values.filter(value => value !== null))];
  };

  return {
    id: person.id,
    firstName: first_name.trim(),
    lastName: last_name.trim(),
    emails: readRelationship('emails', 'Email', readEmail),
    phones: readRelationship('phone_numbers', 'PhoneNumber', readPhone),
    status,
    child,
  };
}

const foldName = name => name.toLocaleLowerCase();

// The transport must use a People credential with full profile visibility and
// must never retry a POST. An HTTP success alone cannot establish visibility.
export function createPcoDirectory({request}) {
  if (typeof request !== 'function') throw new TypeError('Planning Center request is required');

  async function send(method, path, body) {
    let response;
    try {
      response = await request(body === undefined ? {method, path} : {method, path, body});
    } catch {
      // Transport errors can embed a query string or body containing contact data.
      throw new Error('Planning Center request failed');
    }
    if (!response || Object.hasOwn(response, 'errors')) {
      throw new Error('Planning Center returned an unsuccessful response');
    }
    return response;
  }

  async function search(status, filters) {
    const results = new Set();
    let total;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const offset = results.size;
      const params = new URLSearchParams({
        ...filters,
        'where[status]': status,
        per_page: String(PAGE_SIZE),
        offset: String(offset),
        order: 'created_at',
      });
      const response = await send('GET', PEOPLE + '?' + params);
      const {data, meta} = response;
      if (!Array.isArray(data) || !Number.isSafeInteger(meta?.total_count) ||
          meta.total_count < 0 || meta.total_count > MAX_CANDIDATES || meta.count !== data.length ||
          data.length > PAGE_SIZE || offset + data.length > meta.total_count ||
          (total !== undefined && total !== meta.total_count)) {
        throw new Error('Incomplete or oversized Planning Center search');
      }
      total = meta.total_count;
      for (const resource of data) {
        const {id, attributes} = requireResource(resource, 'Person');
        if (attributes?.status !== status || results.has(id)) {
          throw new Error('Inconsistent Planning Center search results');
        }
        results.add(id);
      }

      if (results.size === total) {
        if (meta.next || response.links?.next) throw new Error('Inconsistent Planning Center pagination');
        return results;
      }
      // Rebuild each page from the original filters. Never follow a returned URL.
      if (!data.length || meta.next?.offset !== results.size) {
        throw new Error('Incomplete Planning Center pagination');
      }
    }
    throw new Error('Planning Center search exceeded its page limit');
  }

  async function lookup(input) {
    const contact = requireContact(input);
    const searches = [
      {
        field: 'name',
        filters: [{'where[first_name]': contact.firstName, 'where[last_name]': contact.lastName}],
        matches: record => foldName(record.firstName) === foldName(contact.firstName) &&
          foldName(record.lastName) === foldName(contact.lastName),
      },
      {
        field: 'email',
        filters: [{include: 'emails', 'where[emails][address]': contact.email}],
        matches: record => record.emails.includes(contact.email),
      },
      {
        field: 'phone',
        filters: [
          {'where[search_phone_number_e164]': '+1' + contact.phone},
          {'where[search_phone_number]': contact.phone},
        ],
        matches: record => record.phones.includes(contact.phone),
      },
    ];

    const candidates = new Map();
    for (const status of STATUSES) {
      for (const {field, filters} of searches) {
        for (const query of filters) {
          for (const id of await search(status, query)) {
            const candidate = candidates.get(id) ?? {status, fields: new Set()};
            if (candidate.status !== status) throw new Error('Planning Center profile status changed during search');
            candidate.fields.add(field);
            candidates.set(id, candidate);
          }
          if (candidates.size > MAX_CANDIDATES) throw new Error('Planning Center search found too many candidates');
        }
      }
    }

    const records = [];
    for (const [id, {status, fields}] of candidates) {
      const path = PEOPLE + '/' + id + '?include=emails,phone_numbers';
      const record = readPcoProfile(await send('GET', path), id);
      if (record.status !== status || !searches.every(({field, matches}) => fields.has(field) === matches(record))) {
        throw new Error('Planning Center search and profile results did not agree');
      }
      records.push(record);
    }
    return records;
  }

  async function post(path, type, attributes) {
    const response = await send('POST', path, {data: {type, attributes}});
    return requireResource(response.data, type);
  }

  // The caller must reserve a creation attempt before calling this method and
  // keep uncertain attempts for staff review. These three POSTs are separate.
  async function create(input) {
    const contact = requireContact(input);
    let personId;
    let step = 'person';
    try {
      const person = await post(PEOPLE, 'Person', {first_name: contact.firstName, last_name: contact.lastName});
      personId = person.id;
      const path = PEOPLE + '/' + personId;

      step = 'email';
      const email = await post(path + '/emails', 'Email', {address: contact.email, location: 'Other'});
      if (requireResource(email.relationships?.person?.data, 'Person').id !== personId ||
          readEmail(email.attributes) !== contact.email) {
        throw new Error('Email creation was not confirmed');
      }

      step = 'phone';
      const phone = await post(path + '/phone_numbers', 'PhoneNumber', {number: '+1' + contact.phone, location: 'Other'});
      if (requireResource(phone.relationships?.person?.data, 'Person').id !== personId ||
          readPhone(phone.attributes) !== contact.phone) {
        throw new Error('Phone creation was not confirmed');
      }
      return {id: personId};
    } catch {
      throw Object.assign(new Error('Planning Center creation needs staff review'), {
        code: 'PCO_CREATE_UNCERTAIN', personId, step,
      });
    }
  }

  return {lookup, create};
}
