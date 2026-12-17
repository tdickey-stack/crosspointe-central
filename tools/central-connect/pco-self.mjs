import {Buffer} from 'node:buffer';
import {matchContact, normalizeContact} from './guest-match.mjs';
import {createPcoDirectory, readPcoProfile} from './pco-directory.mjs';

const ORIGIN = 'https://api.planningcenteronline.com';
const ORG_PATH = '/people/v2';
const ORG_ID = '2453';
const SELF_PATH = '/people/v2/me?include=emails,phone_numbers';
const DIRECTORY_PATH = /^\/people\/v2\/people(?:\?.+|\/[a-z0-9_-]+\?include=emails,phone_numbers)$/i;
const REQUEST_WINDOW_MS = 30_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const ERRORS = {
  auth: 'Planning Center credentials were rejected or missing',
  org: 'Planning Center organization could not be verified',
  profile: 'Planning Center active adult profile could not be verified',
  unavailable: 'Planning Center is unavailable',
};

function failure(code) {
  return Object.assign(new Error(ERRORS[code]), {code});
}

// Load this module only from the local server. The PAT inherits the operator’s permissions. Limit its use here to reads.
export async function createSelfMatch({appId, secret, transport = fetch} = {}) {
  if (typeof appId !== 'string' || !/^[^:\s\x00-\x1f\x7f]+$/.test(appId) ||
      typeof secret !== 'string' || !/^[^\s\x00-\x1f\x7f]+$/.test(secret)) {
    throw failure('auth');
  }
  if (typeof transport !== 'function') throw failure('unavailable');

  const credentials = Buffer.from(appId + ':' + secret, 'utf8').toString('base64');
  async function get(path, signal) {
    if (signal.aborted) throw failure('unavailable');
    let response;
    try {
      response = await transport(ORIGIN + path, {
        method: 'GET',
        redirect: 'error',
        signal,
        headers: {
          Authorization: 'Basic ' + credentials,
          Accept: 'application/json',
          'User-Agent': 'CrossPointe Central Connect (https://central.crosspointe.tv)',
          'X-PCO-API-Version': '2026-10-05',
        },
      });
    } catch {
      throw failure('unavailable');
    }
    if (!response || response.redirected || signal.aborted) throw failure('unavailable');
    if (response.status === 401 || response.status === 403) throw failure('auth');
    if (!response.ok) throw failure('unavailable');
    let document;
    try {
      // Bound the decoded response even when there is no Content-Length.
      // Exiting the stream early also cancels the remaining download.
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (signal.aborted || size > MAX_RESPONSE_BYTES) throw failure('unavailable');
        chunks.push(chunk);
      }
      document = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    } catch {
      throw failure('unavailable');
    }
    if (!document || typeof document !== 'object' || Object.hasOwn(document, 'errors') || signal.aborted) {
      throw failure('unavailable');
    }
    return document;
  }

  async function getSelf(signal, expectedId) {
    const document = await get(SELF_PATH, signal);
    try {
      const profile = readPcoProfile(document, expectedId ?? document.data?.id);
      if (profile.status !== 'active' || profile.child) throw failure('profile');
      return profile;
    } catch {
      throw failure('profile');
    }
  }

  const setupSignal = AbortSignal.timeout(REQUEST_WINDOW_MS);
  const organization = await get(ORG_PATH, setupSignal);
  if (organization.data?.type !== 'Organization' || organization.data.id !== ORG_ID) throw failure('org');
  const personId = (await getSelf(setupSignal)).id;

  return async function register({contact, active = true} = {}) {
    const isActive = () => (typeof active === 'function' ? active() : active) === true;
    try {
      if (!isActive()) return {kind: 'unavailable'};
      const normalized = normalizeContact(contact);
      if (!normalized) return {kind: 'mismatch'};

      const signal = AbortSignal.timeout(REQUEST_WINDOW_MS);
      const self = await getSelf(signal, personId);
      if (!isActive()) return {kind: 'unavailable'};
      if (matchContact(normalized, [self]).kind !== 'match') return {kind: 'mismatch'};

      // Only contact values confirmed on the authenticated profile reach a search query.
      const confirmed = {...normalized, firstName: self.firstName, lastName: self.lastName};
      const directory = createPcoDirectory({request: async ({method, path}) => {
        if (method !== 'GET' || !isActive() || !DIRECTORY_PATH.test(path)) throw failure('unavailable');
        return get(path, signal);
      }});
      const records = await directory.lookup(confirmed);
      if (!isActive() || signal.aborted) return {kind: 'unavailable'};
      if (records.some(record => record.id !== personId)) return {kind: 'review'};
      const result = matchContact(confirmed, records);
      return result.kind === 'match' && result.personId === personId
        ? {kind: 'match', personId}
        : {kind: 'unavailable'};
    } catch {
      return {kind: 'unavailable'};
    }
  };
}
