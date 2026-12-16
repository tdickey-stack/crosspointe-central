import {timingSafeEqual} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {isIPv4} from 'node:net';
import {createPortal} from './portal.mjs';
import {samplePage} from './sample-page.mjs';

export const homeName = 'wifi-home.crosspointe.tv';
export const origin = 'https://' + homeName + ':43880';
const authority = new URL(origin).host;
const operator = '127.0.0.1:43727';
const guest = ip => isIPv4(ip) && ip.startsWith('192.168.5.') &&
  Number(ip.split('.')[3]) >= 2 && Number(ip.split('.')[3]) <= 254;
const failures = new Set(['wrong-peer','invalid-redirect','duplicate-parameter','invalid-device',
  'wrong-ssid','invalid-ap','invalid-client-page','summary-id-invalid','summary-mac-mismatch',
  'detail-id-mismatch','detail-mac-mismatch','peer-ip-missing','peer-ip-mismatch','not-wireless',
  'not-guest','guest-status-missing','missing-connection-time',
  'missing-uplink','connection-changed','wrong-uplink','controller-unavailable','not-connected',
  'already-authorized','stale-admission','grant-unconfirmed','grant-already-attempted','admission-limit']);

const settling = new Set(['not-connected','peer-ip-missing','peer-ip-mismatch','not-guest',
  'guest-status-missing','missing-connection-time','missing-uplink','connection-changed']);

// No proxy or forwarding headers. The controller verifies the current connection
// on each entry and again at grant time. The code belongs to the operator, shared
// across all candidate connections and consumed before any network write.
export function homeHttpsFlow({verifier, code, now=Date.now, dashboard, wait=sleep}) {
  if (!verifier?.admit || typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) throw Error('Check pilot settings');
  const started = now();
  const byPeer = new Map();
  let attempts = 0, selected, latest, pending = 0, lastCheck = 'waiting';
  const open = () => now() < started + 600000 && !selected && attempts < 5;
  const recordFailure = error => {
    lastCheck = failures.has(error?.code) ? error.code : 'verification-failed';
  };
  function createSession(admission, peer) {
    const session = {connection:admission.connection};
    const current = () => byPeer.get(peer) === session;
    const gateway = {
      peer, admit:current, present:admission.present, status:admission.status,
      async grant() {
        if (!current() || selected !== session) return false;
        lastCheck = 'confirming-pass';
        try {
          const granted = await admission.grant();
          lastCheck = granted ? 'pass-confirmed' : 'grant-unconfirmed';
          return granted;
        } catch (error) { recordFailure(error); throw error; }
      },
    };
    session.portal = createPortal({origin, sample:true, device:admission.connection, gateway, now,
      verifyPilotCode(input) {
        if (!open() || !current()) return false;
        attempts++;
        if (typeof input !== 'string' || !/^[0-9]{6}$/.test(input) ||
            !timingSafeEqual(Buffer.from(input),Buffer.from(code))) {
          lastCheck = attempts === 5 ? 'code-locked' : 'check-code';
          return false;
        }
        selected = session;
        return true;
      }});
    return session;
  }

  // The captive sheet can arrive before the controller has a DHCP address
  // or guest status. Repeat only initial reads, outside the controller queue.
  // Every try uses the original redirect and TCP peer. A partial match never
  // receives a cookie. No grant operation passes through this retry loop.
  async function admit(req,peer) {
    const url = new URL(req.url,origin);
    const deadline = now() + 11000;
    for (const delay of [0,500,1000,2000,3000,3500]) {
      if (delay) await wait(delay);
      if (req.socket.destroyed || !open() || now() > deadline) return null;
      try { return await verifier.admit({url,remoteAddress:peer}); }
      catch (error) {
        if (!settling.has(error.code) || delay === 3500) throw error;
        lastCheck = error.code;
      }
    }
  }
  function unavailable(res) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'none'; form-action 'none'");
    return res.writeHead(403,{'Content-Type':'text/html; charset=utf-8'}).end(samplePage({
      displayOnly:true, choices:{}, message:'This test could not verify a new connection. Check the Mac before trying again.'}));
  }
  async function handleGuest(req,res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/,'');
    if (!req.socket.encrypted || req.headers.host !== authority) return res.writeHead(403).end();
    if (req.method === 'GET' && req.url === '/check' && (guest(peer) ||
        (isIPv4(peer) && peer.startsWith('192.168.25.')))) {
      return res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'}).end('CrossPointe · HTTPS ready');
    }
    if (!guest(peer)) return res.writeHead(403).end();
    const entry = req.method === 'GET' && (req.url.startsWith('/?') || req.url.startsWith('/guest/s/default/?'));
    if (entry) {
      if (!open() || pending >= 6) return unavailable(res);
      pending++;
      try {
        lastCheck = 'checking-redirect';
        const admission = await admit(req,peer);
        if (!open() || !admission?.connection) return unavailable(res);
        if (byPeer.get(peer)?.connection !== admission.connection) byPeer.set(peer,createSession(admission,peer));
        latest = byPeer.get(peer);
        lastCheck = 'redirect-verified';
        req.url = '/guest/s/default/';
      } catch (error) {
        recordFailure(error);
        return unavailable(res);
      } finally { pending--; }
    } else if (!(req.method === 'GET' && req.url === '/') &&
        !(req.method === 'POST' && ['/connect','/unlink'].includes(req.url))) {
      return res.writeHead(404).end();
    }
    const session = byPeer.get(peer);
    if (!session || (selected && session !== selected)) return res.writeHead(403).end();
    await session.portal.handle(req,res);
    if (!selected && req.url === '/' && req.method === 'GET') {
      lastCheck = (res.statusCode ?? res.status) === 200 ? 'page-opened' : 'missing-session';
    }
  }

  function handleOperator(req,res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method !== 'GET' || req.headers.host !== operator || req.socket.remoteAddress !== '127.0.0.1')
      return res.writeHead(403).end();
    if (req.url === '/scoreboard')
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(dashboard);
    if (req.url !== '/reading') return res.writeHead(404).end();
    const reading = (selected || latest)?.portal.sampleReading();
    return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
      stage:'waiting',linked:false, ...reading, lastCheck, accepting:open(),
    }));
  }
  return {handleGuest,handleOperator,tick:async () => selected?.portal.tick()};
}
