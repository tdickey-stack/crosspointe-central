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
// for the short window. The default mode consumes it on the first accepted form.
export function homeHttpsFlow({verifier, code, now=Date.now, dashboard, wait=sleep, multipleGuests=false, selfMatch, preview}) {
  const selfPilot = selfMatch !== undefined;
  if (Boolean(preview?.accelerated)!==Boolean(verifier?.accelerated)) throw Error('Test clock mismatch');
  if (Boolean(preview?.homeReturns)!==(typeof verifier?.resume==='function')) throw Error('Invalid recognition settings');
  if (preview !== undefined && (selfPilot || !multipleGuests || preview?.simulated !== false))
    throw Error('Invalid registration preview settings');
  if (selfPilot && (typeof selfMatch !== 'function' || multipleGuests)) throw Error('Invalid self-test settings');
  if (typeof multipleGuests !== 'boolean' || multipleGuests !== (verifier?.multipleGuests ?? false))
    throw Error('Guest window settings do not match');
  if (!verifier?.admit || typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) throw Error('Check pilot settings');
  const started = now();
  const byPeer = new Map();
  let failuresLeft = 5, selected, latest, pending = 0, grantedCount = 0, lastCheck = 'waiting';
  let closed = false;
  const withinWindow = () => !closed && now() < started + 600000;
  const open = () => withinWindow() && ((multipleGuests && !preview?.accelerated) || !selected) && failuresLeft > 0;
  const recordFailure = error => {
    lastCheck = failures.has(error?.code) ? error.code : 'verification-failed';
  };
  function createSession(admission, peer) {
    const session = {connection:admission.connection};
    const current = () => !closed && byPeer.get(peer) === session;
    const gateway = {
      peer, admit:current, present:admission.present, status:admission.status,
      current, withinWindow, recognition:admission.recognition,
      async grant(beforePost) {
        if (!current() || !withinWindow() || !session.claimed || session.attempted) return false;
        session.attempted = true;
        lastCheck = 'confirming-pass';
        try {
          const granted = await admission.grant(beforePost);
          if (granted) grantedCount++;
          lastCheck = granted ? 'pass-confirmed' : 'grant-unconfirmed';
          return granted;
        } catch (error) { recordFailure(error); throw error; }
      },
    };
    session.portal = createPortal({origin, sample:!selfPilot && !preview, selfMatch, preview, device:admission.connection, gateway, now, multipleGuests,
      verifyPilotCode(input) {
        if (!open() || !current() || session.claimed) return false;
        if (typeof input !== 'string' || !/^[0-9]{6}$/.test(input) ||
            !timingSafeEqual(Buffer.from(input),Buffer.from(code))) {
          failuresLeft--;
          lastCheck = failuresLeft === 0 ? 'code-locked' : 'check-code';
          return false;
        }
        session.claimed = true;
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
      displayOnly:true, selfPilot, registrationPreview:Boolean(preview), choices:{}, message:'This test could not verify a new connection. Check the Mac before trying again.'}));
  }
  async function handleGuest(req,res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/,'');
    if (closed || !req.socket.encrypted || req.headers.host !== authority) return res.writeHead(403).end();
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
        !(req.method === 'POST' && (['/connect','/unlink'].includes(req.url) || (selfPilot && req.url === '/unlock')))) {
      return res.writeHead(404).end();
    }
    const session = byPeer.get(peer);
    if (!session || (!multipleGuests && selected && session !== selected)) return res.writeHead(403).end();
    await session.portal.handle(req,res);
    if (!session.claimed && failuresLeft > 0 && req.url === '/' && req.method === 'GET') {
      lastCheck = (res.statusCode ?? res.status) === 200 ? 'page-opened' : 'missing-session';
    }
  }

  // Count only links in the current pilot sessions. No identifiers, history,
  // contact choices or device attributes are needed to verify concurrent tests.
  function groupStatus() {
    const linkedProfiles = {match:0, new:0};
    for (const session of byPeer.values()) {
      if (!session.claimed) continue;
      const result = session.portal.operatorReading();
      if (result?.linked && (result.outcome === 'match' || result.outcome === 'new')) {
        linkedProfiles[result.outcome]++;
      }
    }
    return {multipleGuests,grantedCount,linkedProfiles};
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
    // The existing home dashboard displays a single link. Never merge guest
    // histories or imply that the last submission counts everyone present.
    const reading = (selected || latest)?.portal.operatorReading();
    return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
      stage:'waiting',linked:false, ...reading, lastCheck, accepting:open(),
      ...(selfPilot && {selfPilot, grantedCount, windowExpired:!withinWindow()}),
      ...(multipleGuests && groupStatus()),
    }));
  }
  let polling = false;
  async function tick() {
    if (closed || polling) return;
    polling = true;
    try {
      if (preview?.homeReturns) return await preview.poll(verifier.resume,()=>!closed);
      for (const session of byPeer.values()) {
        if (session.claimed) await session.portal.tick();
      }
    } finally { polling = false; }
  }
  return {handleGuest,handleOperator,tick,close() {
    closed = true;
    byPeer.clear();
    selected = latest = undefined;
  }};
}
