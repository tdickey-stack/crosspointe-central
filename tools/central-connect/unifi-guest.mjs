import {isIPv4} from 'node:net';

const macPattern = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;
const idPattern = /^[a-z0-9-]{1,80}$/i;
export const guestPath = '/guest/s/default/';

export function canonicalMac(value) {
  return typeof value === 'string' && macPattern.test(value) ? value.toLowerCase() : null;
}

// This only validates the shape and source context of a redirect. The live
// adapter must still match its enrolled phone and verify the connected guest.
export function redirectDevice(url, apMac, ssid) {
  if (!(url instanceof URL) || url.pathname !== guestPath ||
      !['http:', 'https:'].includes(url.protocol)) return null;
  const query = url.searchParams;
  if (query.size !== new Set(query.keys()).size || !apMac ||
      canonicalMac(query.get('ap')) !== apMac || query.get('ssid') !== ssid) return null;
  return canonicalMac(query.get('id'));
}

export function createGuestAdapter({settings, ssid, ap, request} = {}) {
  const {site, phone, mac} = settings ?? {};
  const phoneMac = canonicalMac(mac);
  const apMac = canonicalMac(ap);
  if (typeof site !== 'string' || !idPattern.test(site) || !isIPv4(phone) ||
      !phoneMac || !apMac || typeof ssid !== 'string' || !ssid || typeof request !== 'function') {
    throw Error('Invalid guest adapter settings');
  }

  const clientsPath = '/proxy/network/integration/v1/sites/' + site + '/clients';
  const filter = new URLSearchParams({filter: `macAddress.eq('${phoneMac}')`, limit: '1'});
  let admission;
  let queue = Promise.resolve();

  // Keep a read, action and confirmation together, including during overlapping requests.
  function inOrder(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }

  async function call(options) {
    try {
      return await request(options);
    } catch {
      throw Error('Guest controller request failed');
    }
  }

  function readIdentity(row, id) {
    if (row?.id !== id || canonicalMac(row.macAddress) !== phoneMac || row.ipAddress !== phone ||
        row.type !== 'WIRELESS' || row.access?.type !== 'GUEST' ||
        typeof row.access.authorized !== 'boolean' ||
        (row.connectedAt !== undefined && typeof row.connectedAt !== 'string')) {
      throw Error('Guest controller identity did not match');
    }
    return {id, connectedAt: row.connectedAt, authorized: row.access.authorized};
  }

  async function connectedGuest() {
    const page = await call({method: 'GET', path: `${clientsPath}?${filter}`});
    if (!Array.isArray(page?.data) || page.offset !== 0 || page.count !== page.data.length ||
        page.totalCount !== page.count || page.count > 1) {
      throw Error('Guest controller returned an invalid client page');
    }
    if (page.count === 0) return null;

    const [row] = page.data;
    const id = row?.id;
    if (typeof id !== 'string' || !idPattern.test(id) || canonicalMac(row.macAddress) !== phoneMac ||
        (row.ipAddress !== undefined && row.ipAddress !== phone) ||
        (row.type !== undefined && row.type !== 'WIRELESS') ||
        (row.access !== undefined && row.access?.type !== 'GUEST')) {
      throw Error('Guest controller identity did not match');
    }
    if (row.ipAddress !== undefined && row.type !== undefined && row.access?.authorized !== undefined) {
      return readIdentity(row, id);
    }
    const detail = await call({method: 'GET', path: `${clientsPath}/${id}`});
    const guest = readIdentity(detail, id);
    if (row.connectedAt !== undefined && row.connectedAt !== guest.connectedAt) {
      throw Error('Guest controller connection changed');
    }
    return guest;
  }

  async function admittedGuest() {
    const guest = await connectedGuest();
    if (guest?.id === admission.id &&
        (admission.connectedAt === undefined || guest.connectedAt === admission.connectedAt)) {
      return guest;
    }
    admission = undefined;
    return null;
  }

  function admit({url, remoteAddress} = {}) {
    return inOrder(async () => {
      if ((remoteAddress !== phone && remoteAddress !== `::ffff:${phone}`) ||
          redirectDevice(url, apMac, ssid) !== phoneMac) {
        throw Error('Guest portal request did not match');
      }
      const guest = await connectedGuest();
      if (!guest) throw Error('Guest is not connected');
      // A repeated redirect for the same connection must not reset a prior
      // authorization attempt, even if the controller response was uncertain.
      const sameConnection = admission?.id === guest.id &&
        (admission.connectedAt === undefined || guest.connectedAt === undefined ||
         admission.connectedAt === guest.connectedAt);
      admission = {...guest, grantAttempted: guest.authorized ||
        (sameConnection && admission.grantAttempted)};
      return true;
    });
  }

  function grant() {
    return inOrder(async () => {
      if (!admission) throw Error('Guest admission is required');
      const guest = await admittedGuest();
      if (!guest) throw Error('Guest is not connected');
      if (guest.authorized) {
        admission.grantAttempted = true;
        return true;
      }
      if (admission.grantAttempted) throw Error('Guest requires a new admission');

      const clientPath = `${clientsPath}/${guest.id}`;
      admission.grantAttempted = true;
      await call({method: 'POST', path: `${clientPath}/actions`,
        body: {action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes: 60}});
      const confirmed = readIdentity(await call({method: 'GET', path: clientPath}), guest.id);
      if (!confirmed.authorized ||
          (guest.connectedAt !== undefined && confirmed.connectedAt !== guest.connectedAt)) {
        throw Error('Guest authorization was not confirmed');
      }
      return true;
    });
  }

  function present() {
    return inOrder(async () => Boolean(admission && (await admittedGuest())?.authorized));
  }

  // A returning connection can have a different connection time. Check the
  // enrolled MAC, IP and current guest access on every observation.
  function status() {
    return inOrder(async () => {
      if (!admission) return 'unknown';
      const guest = await connectedGuest();
      if (!guest) return 'away';
      return guest.authorized ? 'connected' : 'unknown';
    });
  }

  return {admit, grant, present, status};
}
