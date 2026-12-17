import {isIPv4} from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {canonicalMac} from './unifi-guest.mjs';

const safeId = value => typeof value === 'string' && /^[a-z0-9-]{1,80}$/i.test(value);
const timestamp = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));
const failure = code => Object.assign(new Error('Home guest verification failed: ' + code), {code});
const guestIp = peer => isIPv4(peer) && peer.startsWith('192.168.5.') &&
  Number(peer.split('.')[3]) >= 2 && Number(peer.split('.')[3]) <= 254;

// Home-only: a new private address is a new admission, never a person match.
// The caller owns HTTPS/origin validation, operator approval, session expiry,
// cookie/CSRF handling and checking the admitted socket peer on EVERY request.
// This verifier never consumes forwarded-address headers or logs identifiers.
export function createHttpsGuestVerifier({site, ap, request, wait = sleep, multipleGuests = false, identify, accelerated=false} = {}) {
  const apMac = canonicalMac(ap);
  if (typeof accelerated!=='boolean' || (accelerated && !identify)) throw failure('invalid-settings');
  if (identify!==undefined && (!multipleGuests || typeof identify!=='function')) throw failure('invalid-settings');
  if (typeof multipleGuests !== 'boolean' || !safeId(site) || site === 'auto' || !apMac || typeof request !== 'function') {
    throw failure('invalid-settings');
  }
  const base = '/proxy/network/integration/v1/sites/' + site;
  const clients = base + '/clients';
  const admissions = new Map();
  // In the supervised group window the launch can serve different connections.
  // A DHCP change alone must not allow a second attempt for the same join.
  const attempts = new Set();
  const attemptKey = row => multipleGuests && !accelerated ? JSON.stringify([row.id,row.mac,row.connectedAt]) : 'launch';
  let closed = false;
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
    if (!guestIp(peer)) throw failure('wrong-peer');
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
    if (!safeId(summary?.id)) throw failure('summary-id-invalid');
    if (canonicalMac(summary.macAddress) !== mac) throw failure('summary-mac-mismatch');
    const row = await call({method:'GET', path:clients + '/' + summary.id});
    if (row?.id !== summary.id) throw failure('detail-id-mismatch');
    if (canonicalMac(row.macAddress) !== mac) throw failure('detail-mac-mismatch');
    if (!row.ipAddress) throw failure('peer-ip-missing');
    if (!guestIp(row.ipAddress) || (peer!==undefined && row.ipAddress !== peer)) throw failure('peer-ip-mismatch');
    if ([summary.ssid,row.ssid].some(value=>value!==undefined && value!=='Hogwarts')) throw failure('wrong-ssid');
    if (row.type !== 'WIRELESS') throw failure('not-wireless');
    if (row.access?.type !== 'GUEST') throw failure('not-guest');
    if (typeof row.access.authorized !== 'boolean') throw failure('guest-status-missing');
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
    return {peer:row.ipAddress, mac, id:row.id, connectedAt:row.connectedAt, uplink:row.uplinkDeviceId,
      authorized:row.access.authorized};
  }
  const identity = row => JSON.stringify([site, row.id, row.mac, row.peer, row.connectedAt, row.uplink]);
  // Read-only observation is separate from admission. After restart, recover
  // only a specific, previously granted client. A recycled ID is never enough.
  // No client list scan, access to a grant method or revival of a portal cookie.
  function monitor(digest,clientId,initial) {
    if (!safeId(clientId) || !/^[a-f0-9]{64}$/.test(digest)) throw failure('invalid-device');
    let mac=initial?.mac, prior=initial;
    return () => inOrder(async()=>{
      try {
        if (!mac) {
          const detail=await call({method:'GET',path:clients+'/'+clientId});
          const candidate=canonicalMac(detail?.macAddress);
          if (detail?.id!==clientId || !candidate || identify(candidate)!==digest) return {status:'unknown'};
          mac=candidate;
        }
        const current=await read({mac});
        if (!current) return {status:'away'};
        if (!current.authorized) return {status:'expired'};
        const rejoined=Boolean(prior && (prior.connectedAt!==current.connectedAt || prior.id!==current.id));
        prior=current;
        return {status:'connected',rejoined,clientId:current.id};
      } catch { return {status:'unknown'}; }
    });
  }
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
    const digest=identify?.(record.initial.mac);
    return Object.freeze({
      connection: record.token,
      ...(identify && {recognition:Object.freeze({digest,clientId:record.initial.id,
        watch:monitor(digest,record.initial.id,record.initial)})}),
      grant: beforePost => inOrder(async () => {
        const key = attemptKey(record.initial);
        if (attempts.has(key)) throw failure('grant-already-attempted');
        const current = await refresh(record);
        if (!current) throw failure('not-connected');
        if (current.authorized) throw failure('already-authorized');
        if (identify && (typeof beforePost!=='function' || beforePost()!==true)) throw failure('stale-admission');
        // Claim before writing. An uncertain POST remains consumed.
        attempts.add(key);
        await call({method:'POST', path:clients + '/' + current.id + '/actions',
          body:{action:'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes:accelerated?5:60}});
        // Wait briefly for a delayed status change on this exact connection.
        // Neither an identity change nor a failed read can trigger a repeat POST.
        let confirmed = await refresh(record);
        for (const delay of [350,800,1500]) {
          if (!confirmed || confirmed.authorized) break;
          await wait(delay);
          confirmed = await refresh(record);
        }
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
  return {multipleGuests, accelerated, ...(identify && {resume:(digest,id)=>monitor(digest,id)}),
    close() { closed = true; }, admit: input => inOrder(async () => {
    const candidate = redirect(input);
    const current = await read(candidate);
    if (!current) throw failure('not-connected');
    if (current.authorized) throw failure('already-authorized');
    if (multipleGuests && attempts.has(attemptKey(current))) throw failure('grant-already-attempted');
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
