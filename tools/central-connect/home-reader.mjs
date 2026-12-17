import {isIPv4} from 'node:net';
import {X509Certificate} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {request} from 'node:https';

export function privateIP(ip) {
  return isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

export function homeSettings(env) {
  const {CONNECT_HOME_IP: ip, CONNECT_PHONE_IP: phone, CONNECT_PHONE_MAC: mac,
    CONNECT_HOME_KEY: key, CONNECT_HOME_SITE: site, CONNECT_MY_PHONE: opt} = env;
  if (opt !== 'yes' || !privateIP(ip) || !privateIP(phone) || phone === ip ||
      !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac || '') ||
      !key?.trim() || !/^[a-z0-9-]{1,80}$/i.test(site || '')) {
    throw Error('Use the home setup guide. Confirm your own device and all local settings.');
  }
  const cert = env.CONNECT_HOME_CERT ?
    new X509Certificate(readFileSync(env.CONNECT_HOME_CERT)) : null;
  return {ip, phone, mac: mac.toLowerCase(), site, key, cert};
}

// Never fall back to a full client list on an unsupported filter. Only report
// absence for a valid, empty page. A changed IP or unexpected shape is unknown.
export function classifyPage(page, {phone, mac}) {
  if (!Array.isArray(page?.data) || page.offset !== 0 || page.count !== page.data.length ||
      page.totalCount !== page.count) return 'unknown';
  if (page.count === 0) return 'away';
  const [row] = page.data;
  if (page.count !== 1 || typeof row?.macAddress !== 'string' ||
      row.macAddress.toLowerCase() !== mac || row.ipAddress !== phone ||
      row.type !== 'WIRELESS') return 'unknown';
  return 'connected';
}

// Accept a manually verified console certificate as the sole local trust anchor.
// Exact matching supports a console whose certificate lacks a LAN IP SAN.
export function certificateOptions(cert) {
  if (!cert) return {};
  return {
    ca: cert.toString(), allowPartialTrustChain: true,
    checkServerIdentity: (_host, peer) => {
      if (!peer.raw?.equals(cert.raw)) return Error('Home certificate mismatch');
    },
  };
}

export function singleSite(page) {
  const site = page?.data?.[0]?.id;
  if (page?.offset !== 0 || page.count !== 1 || page.totalCount !== 1 ||
      !Array.isArray(page.data) || page.data.length !== 1 ||
      typeof site !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(site)) {
    throw Error('Enter your home site ID explicitly.');
  }
  return site;
}

export async function readSingleSite(settings) {
  return singleSite(await getPage(settings, '/proxy/network/integration/v1/sites'));
}

export async function readPhone(settings) {
  const {mac, site} = settings;
  const query = new URLSearchParams({filter: "macAddress.eq('" + mac + "')", limit: '1'});
  const path = '/proxy/network/integration/v1/sites/' + site + '/clients?' + query;
  return classifyPage(await getPage(settings, path), settings);
}

function getPage(settings, path) {
  return consoleRequest(settings, {method: 'GET', path});
}

// Used only by the separately configured external portal adapter. Keep the
// operator's existing desktop phone reader on GET requests.
export function consoleRequest(settings, {path, method, body}) {
  let payload;
  if (method !== 'GET') {
    const prefix = '/proxy/network/integration/v1/sites/' + settings.site + '/clients/';
    const timeLimitMinutes=settings.accelerated===true ? 5 : 60;
    if (method !== 'POST' || !path.startsWith(prefix) ||
        !/^[a-zA-Z0-9-]+\/actions$/.test(path.slice(prefix.length)) ||
        body?.action !== 'AUTHORIZE_GUEST_ACCESS' || body.timeLimitMinutes !== timeLimitMinutes) {
      throw Error('Invalid guest request');
    }
    payload = JSON.stringify({action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes});
  }
  const {ip, key} = settings;
  return new Promise((resolve, reject) => {
    // Private IPv4 literal only. Use normal TLS trust, never follow redirects.
    const req = request({hostname: ip, path, method, agent: false,
      ...certificateOptions(settings.cert), rejectUnauthorized: true, signal: AbortSignal.timeout(8000),
      headers: {'X-API-KEY': key, Accept: 'application/json',
        ...(payload && {'Content-Type': 'application/json'})}}, res => {
      if (payload && [200, 202, 204].includes(res.statusCode)) {
        res.resume();
        return resolve(null);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(Object.assign(Error('request'), {code:'HTTP_' + res.statusCode}));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 32768) res.destroy(Error('response'));
      });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch { reject(Error('response')); }
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}
