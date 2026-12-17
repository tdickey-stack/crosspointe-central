import {createServer} from 'node:http';
import {createPortal} from './portal.mjs';
import {createGuestAdapter} from './unifi-guest.mjs';
import {consoleRequest, privateIP} from './home-reader.mjs';

const loopback = '127.0.0.1';
const ssid = 'Hogwarts';
const fixture = {site:'preview', phone:loopback, mac:'02:00:00:00:00:01'};
const fixtureAP = '02:00:00:00:00:02';

function simulatedConsole() {
  const row = {id:'sample-device', macAddress:fixture.mac, type:'WIRELESS',
    ipAddress:loopback, access:{type:'GUEST',authorized:false}};
  return async ({method, path, body}) => {
    if (method === 'POST' && body.action === 'AUTHORIZE_GUEST_ACCESS') {
      row.access.authorized = true;
      return;
    }
    if (path.endsWith('/' + row.id)) return row;
    return {offset:0, count:1, totalCount:1, data:[row]};
  };
}

// Two sockets. The guest listener never serves the operator's dashboard.
// The loopback simulation traverses the same redirect and grant code as the phone.
export function homeHotspot({host, settings, ap, dashboard, demo=false, request, now=Date.now}) {
  if (demo) {
    if (settings || ap || host || request) throw Error('Simulation cannot use home settings');
    host = loopback;
    settings = fixture;
    ap = fixtureAP;
    request = simulatedConsole();
  } else {
    if (!privateIP(host) || !settings?.key || !privateIP(settings.ip) || settings.site === 'auto' ||
        !privateIP(settings.phone) || new Set([host,settings.ip,settings.phone]).size !== 3) {
      throw Error('Check private home settings');
    }
    request ??= options => consoleRequest(settings, options);
  }
  const guestPort = demo ? 43725 : 43880;
  const operatorPort = demo ? 43726 : 43727;
  const origin = 'http://' + host + ':' + guestPort;
  const operator = loopback + ':' + operatorPort;
  const adapter = createGuestAdapter({settings, ap, ssid, request});
  const entry = '/guest/s/default/?' + new URLSearchParams({id:settings.mac, ap, ssid});
  const portal = createPortal({origin, device:settings.site + '/' + settings.mac, sample:true, demo, now,
    gateway:{...adapter, peer:settings.phone, previewEntry:demo ? entry : undefined}});
  // Firmware can append the guest parameters directly to a full portal URL.
  // Both shapes pass through the same peer, AP, SSID and guest checks.
  // Only expose the stage of the enrolled phone's last request on loopback.
  // Never retain redirect URLs, query values, cookies or guest details.
  let lastCheck;
  async function handleGuest(req,res) {
    if (!demo && req.method === 'GET' && req.url.startsWith('/?')) {
      req.url = '/guest/s/default/' + req.url.slice(1);
    }
    const ownPhone = !demo && req.socket.remoteAddress === settings.phone && req.headers.host === new URL(origin).host;
    const entryRequest = ownPhone && req.method === 'GET' && req.url.startsWith('/guest/s/');
    if (entryRequest) lastCheck = 'checking-redirect';
    await portal.handle(req,res);
    if (entryRequest) lastCheck = (res.statusCode ?? res.status) === 303 ? 'redirect-accepted' : 'redirect-rejected';
    else if (ownPhone && req.url === '/' && req.method === 'GET')
      lastCheck = (res.statusCode ?? res.status) === 200 ? 'page-opened' : 'missing-session';
  }
  function handleOperator(req, res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method !== 'GET' || req.headers.host !== operator || req.socket.remoteAddress !== loopback)
      return res.writeHead(403).end();
    if (req.url === '/scoreboard')
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(dashboard);
    if (req.url === '/reading') {
      const reading = portal.operatorReading();
      if (reading && lastCheck) reading.lastCheck = lastCheck;
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(reading));
    }
    return res.writeHead(404).end();
  }
  const make = handler => createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192},handler);
  const phoneServer = make(handleGuest);
  const boardServer = make(handleOperator);
  let poll, end;
  function stop() {
    clearInterval(poll);
    clearTimeout(end);
    for (const server of [phoneServer,boardServer]) {
      server.close();
      server.closeAllConnections();
    }
  }
  async function start() {
    function listen(server, port, ip) {
      return new Promise((resolve,reject) => {
        server.once('error',reject);
        server.listen(port,ip,resolve);
      });
    }
    try {
      await listen(boardServer,operatorPort,loopback);
      await listen(phoneServer,guestPort,host);
    } catch (error) {
      stop();
      throw error;
    }
    poll = setInterval(portal.tick,demo ? 1000 : 60000);
    end = setTimeout(stop,3600000);
  }
  return {start, stop, handleGuest, handleOperator, origin, scoreboard:'http://' + operator + '/scoreboard',
    preview:demo ? origin + '/' : undefined};
}
