// Server composition for a single test SSID and an enrolled test phone.
// No listener is started here. The desktop app never loads this module.
import {createServer} from 'node:https';
import {createPortal} from './portal.mjs';
import {createGuestAdapter} from './unifi-guest.mjs';
import {consoleRequest} from './home-reader.mjs';

export function createHotspotPortal({origin, tls, settings, ssid, ap, registration,
  request = options => consoleRequest(settings, options)}) {
  if (!tls?.cert || !tls.key || !settings?.key || settings.site === 'auto') {
    throw Error('A test site, console key and portal TLS certificate are required.');
  }
  const guest = createGuestAdapter({settings, ssid, ap, request});
  const portal = createPortal({
    origin, device: settings.site + '/' + settings.mac, registration,
    gateway: {...guest, peer: settings.phone},
  });
  const server = createServer({cert: tls.cert, key: tls.key, minVersion:'TLSv1.2'}, portal.handle);
  server.once('listening', () => {
    const poll = setInterval(portal.tick, 60000);
    const end = setTimeout(() => {
      server.close();
      server.closeAllConnections();
    }, 3600000);
    server.once('close', () => { clearInterval(poll); clearTimeout(end); });
  });
  return server;
}
