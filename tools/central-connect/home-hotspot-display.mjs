import {createServer} from 'node:http';
import {createHmac, randomBytes} from 'node:crypto';
import {privateIP} from './home-reader.mjs';
import {canonicalMac, guestPath, redirectDevice} from './unifi-guest.mjs';
import {samplePage} from './sample-page.mjs';

const lifetime = 600;
const guestPrefix = '192.168.5.';

export async function configureDisplay(ask, localAddresses) {
  const host = (await ask('This Mac’s wired LAN IPv4 address: ')).trim();
  if (!localAddresses.includes(host)) throw Error('Use the wired address on this Mac');
  if ((await ask('Type HOGWARTS to confirm the home guest network: ')).trim() !== 'HOGWARTS')
    throw Error('Confirm the home guest network');
  const ap = (await ask('Portkey access point MAC address from UniFi: ')).trim().replaceAll('-', ':');
  return {host, ap};
}

// No controller, registration or authorization handler. The guest IP is used
// only to keep the redirect and its follow-up together, never for identity.
export function homeHotspotDisplay({host, ap, stage = () => {}, now = Date.now}) {
  const apMac = canonicalMac(ap);
  if (!privateIP(host) || host.startsWith(guestPrefix) || !apMac) throw Error('Check home settings');
  const authority = host + ':43880';
  const origin = 'http://' + authority;
  const expires = now() + lifetime * 1000;
  const secret = randomBytes(32);
  const html = samplePage({step:'welcome', displayOnly:true, choices:{}});
  function guest(address) {
    const ip = address?.replace(/^::ffff:/, '');
    if (!privateIP(ip) || !ip.startsWith(guestPrefix)) return null;
    const octet = Number(ip.slice(guestPrefix.length));
    return octet > 1 && octet < 255 ? ip : null;
  }
  function observeConnection(socket) {
    if (guest(socket.remoteAddress)) stage('guest-tcp');
  }

  function serve(res, label) {
    stage(label);
    return res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(html);
  }

  function handleGuest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    const peer = guest(req.socket.remoteAddress);
    if (!peer || req.headers.host !== authority) return res.writeHead(403).end();
    if (req.method !== 'GET') return res.writeHead(405, {Allow:'GET'}).end();
    if (now() >= expires) return res.writeHead(410).end();

    // Stateless and scoped to this process. Overlapping probes cannot replace
    // another browser's session. A new address can start a fresh redirect.
    const cookie = 'cc_display=' + createHmac('sha256', secret).update(peer).digest('base64url');
    const path = req.url.startsWith('/?') ? guestPath + req.url.slice(1) : req.url;
    if (path.startsWith('/guest/s/')) {
      if (!path.startsWith(guestPath + '?')) {
        stage('unexpected-path');
        return res.writeHead(404).end();
      }
      const url = new URL(path, origin);
      if (!redirectDevice(url, apMac, 'Hogwarts')) {
        // Public read-only artwork only. Never treat an unverified entry as
        // an admission or issue a session cookie. Print fixed labels only.
        const q = url.searchParams;
        if (q.size !== new Set(q.keys()).size) stage('duplicate-parameter');
        if (!canonicalMac(q.get('id'))) stage(q.has('id') ? 'invalid-id' : 'missing-id');
        if (canonicalMac(q.get('ap')) !== apMac) stage(q.has('ap') ? 'different-ap' : 'missing-ap');
        if (q.get('ssid') !== 'Hogwarts') stage(q.has('ssid') ? 'different-ssid' : 'missing-ssid');
        return serve(res, 'unverified-preview-served');
      }
      stage('redirect-accepted');
      return res.writeHead(303, {Location:'/',
        'Set-Cookie':cookie + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + lifetime}).end();
    }
    if (path !== '/') return res.writeHead(404).end();
    if (!req.headers.cookie?.split(/;\s*/).includes(cookie)) {
      stage('missing-session');
      return res.writeHead(403).end();
    }
    return serve(res, 'page-served');
  }

  const server = createServer({requestTimeout:15000, headersTimeout:10000, maxHeaderSize:8192}, handleGuest);
  server.on('connection', observeConnection);
  let end;
  function stop() {
    clearTimeout(end);
    server.close();
    server.closeAllConnections();
  }
  async function start() {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(43880, host, resolve);
    });
    end = setTimeout(stop, lifetime * 1000);
  }
  return {start, stop, origin, handleGuest, observeConnection};
}
