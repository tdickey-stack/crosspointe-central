import {isIPv4} from 'node:net';
import {randomUUID} from 'node:crypto';
import {canonicalMac} from './unifi-guest.mjs';

const safeId = value => typeof value === 'string' && /^[a-z0-9-]{1,80}$/i.test(value);
const timestamp = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));
const failure = code => Object.assign(new Error('Home guest verification failed: ' + code), {code});

// Home-only: a new private address is a new admission, never a person match.
// The caller owns HTTPS/origin validation, operator approval, session expiry,
// cookie/CSRF handling and checking the admitted socket peer on EVERY request.
// This verifier never consumes forwarded-address headers or logs identifiers.
export function createHttpsGuestVerifier({site, ap, request} = {}) {
  const apMac = canonicalMac(ap);
  if (!safeId(site) || site === 'auto' || !apMac || typeof request !== 'function') {
    throw failure('invalid-settings');
  }
  const base = '/proxy/network/integration/v1/sites/' + site;
  const clients = base + '/clients';
  const admissions = new Map();
  let writeAttempted = false, closed = false;
  let queue = Promise.resolve();
  function inOrder(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }
  async function call(options) {
    if (closed) throw failure('closed');
    try { return await request(options); }
    catch { throw failure('controller-unavailable'); }
  }
  function redirect({url, remoteAddress} = {}) {
    const peer = typeof remoteAddress === 'string' ? remoteAddress.replace(/^::ffff:/, '') : '';
    if (!isIPv4(peer) || !peer.startsWith('192.168.5.') ||
        Number(peer.split('.')[3]) < 2 || Number(peer.split('.')[3]) > 254) throw failure('wrong-peer');
    if (!(url instanceof URL) || url.protocol !== 'https:' || url.hash ||
        !['/', '/guest/s/default/'].includes(url.pathname)) throw failure('invalid-redirect');
    const params = url.searchParams;
    if (params.size !== new Set(params.keys()).size) throw failure('duplicate-parameter');
    const mac = canonicalMac(params.get('id'));
    if (!mac) throw failure('invalid-device');
    if (params.has('ssid') && params.get('ssid') !== 'Hogwarts') throw failure('wrong-ssid');
    // A different/missing AP hint is not authority. A supplied malformed hint
    // remains invalid; a valid mismatch is resolved by the live device lookup.
    if (params.has('ap') && !canonicalMac(params.get('ap'))) throw failure('invalid-ap');
    return {peer, mac};
  }
  async function read({peer, mac}) {
    const query = new URLSearchParams({filter: `macAddress.eq('${mac}')`, limit: '1'});
    const page = await call({method:'GET', path:clients + '?' + query});
    if (!Array.isArray(page?.data) || page.offset !== 0 || page.count !== page.data.length ||
        page.totalCount !== page.count || page.count > 1) throw failure('invalid-client-page');
    if (page.count === 0) return null;
    const [summary] = page.data;
    if (!safeId(summary?.id) || canonicalMac(summary.macAddress) !== mac) throw failure('identity-mismatch');
    const row = await call({method:'GET', path:clients + '/' + summary.id});
    if (row?.id !== summary.id || canonicalMac(row.macAddress) !== mac || row.ipAddress !== peer ||
        row.type !== 'WIRELESS' || row.access?.type !== 'GUEST' ||
        typeof row.access.authorized !== 'boolean') throw failure('identity-mismatch');
    if (!timestamp(row.connectedAt)) throw failure('missing-connection-time');
    if (!safeId(row.uplinkDeviceId)) throw failure('missing-uplink');
    // Reject inconsistent list/detail snapshots rather than choosing one.
    for (const key of ['ipAddress', 'type', 'connectedAt', 'uplinkDeviceId']) {
      if (summary[key] !== undefined && summary[key] !== row[key]) throw failure('connection-changed');
    }
    if (summary.access !== undefined && (summary.access?.type !== 'GUEST' ||
        (summary.access.authorized !== undefined && summary.access.authorized !== row.access.authorized))) {
      throw failure('connection-changed');
    }
    const device = await call({method:'GET', path:base + '/devices/' + row.uplinkDeviceId});
    if (device?.id !== row.uplinkDeviceId || canonicalMac(device.macAddress) !== apMac) throw failure('wrong-uplink');
    return {peer, mac, id:row.id, connectedAt:row.connectedAt, uplink:row.uplinkDeviceId,
      authorized:row.access.authorized};
  }
  const identity = row => JSON.stringify([site, row.id, row.mac, row.peer, row.connectedAt, row.uplink]);
  async function refresh(record) {
    if (record.invalid) throw failure('stale-admission');
    try {
      const current = await read(record.initial);
      if (!current) { record.invalid = true; return null; }
      if (identity(current) !== record.key) throw failure('connection-changed');
      return current;
    } catch (error) {
      // A changed or unavailable connection must not revive an older session.
      record.invalid = true;
      throw error;
    }
  }
  function session(record) {
    return Object.freeze({
      connection: record.token,
      grant: () => inOrder(async () => {
        if (writeAttempted) throw failure('grant-already-attempted');
        const current = await refresh(record);
        if (!current) throw failure('not-connected');
        if (current.authorized) throw failure('already-authorized');
        // Consume BEFORE the action. Never retry an uncertain POST, even through
        // a second redirect or another device, until the operator restarts.
        writeAttempted = true;
        await call({method:'POST', path:clients + '/' + current.id + '/actions',
          body:{action:'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes:60}});
        const confirmed = await refresh(record);
        if (!confirmed?.authorized) throw failure('grant-unconfirmed');
        record.confirmed = true;
        return true;
      }),
      present: () => inOrder(async () => {
        try { return Boolean(record.confirmed && (await refresh(record))?.authorized); }
        catch { return false; }
      }),
      status: () => inOrder(async () => {
        try {
          const current = await refresh(record);
          if (!current) return 'away';
          return record.confirmed && current.authorized ? 'connected' : 'unknown';
        } catch { return 'unknown'; }
      }),
    });
  }
  return {close() { closed = true; }, admit: input => inOrder(async () => {
    const candidate = redirect(input);
    const current = await read(candidate);
    if (!current) throw failure('not-connected');
    if (current.authorized) throw failure('already-authorized');
    const key = identity(current);
    const previous = admissions.get(key);
    if (previous?.invalid) throw failure('stale-admission');
    if (previous) return previous.session;
    if (admissions.size >= 128) throw failure('admission-limit');
    const record = {key, initial:current, token:randomUUID(), invalid:false, confirmed:false};
    record.session = session(record);
    admissions.set(key, record);
    return record.session;
  })};
}
