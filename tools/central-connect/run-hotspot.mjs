import {readFileSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {chooseSession, withTerminal} from './start-home.mjs';
import {privateIP, readPhone, readSingleSite} from './home-reader.mjs';
import {homeHotspot} from './home-hotspot.mjs';
import {configureDisplay, homeHotspotDisplay} from './home-hotspot-display.mjs';

function localAddresses() {
  return [...new Set(Object.values(networkInterfaces()).flat()
    .filter(row => !row.internal && privateIP(row.address)).map(row => row.address))];
}

async function configure(ask) {
  console.log('Hogwarts only. Submitting the sample form can grant this phone 60 minutes of internet access.');
  const addresses = localAddresses();
  if (!addresses.length) throw Error();
  console.log('Local IPv4 addresses', addresses.join(', '));
  const host = (await ask('This Mac’s trusted LAN IPv4 address: ')).trim();
  if (!addresses.includes(host)) throw Error();
  const ap = (await ask('Portkey access point MAC address from UniFi: ')).trim().replaceAll('-',':');
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(ap)) throw Error();
  const settings = await chooseSession(ask);
  if (!settings) return {demo:true};
  if (settings.site === 'auto') settings.site = await readSingleSite(settings);
  if (await readPhone(settings) !== 'connected') throw Error();
  return {host,settings,ap};
}

const displayOnly = process.argv[2] === '--display';
try {
  if (displayOnly) {
    const addresses = localAddresses();
    const options = await withTerminal(ask => {
      console.log('Display only for the Hogwarts guest network (192.168.5.0/24). No sign-ins or grants.');
      console.log('Local IPv4 addresses', addresses.join(', '));
      return configureDisplay(ask, addresses);
    }, {displayOnly:true});
    const server = homeHotspotDisplay({...options, stage: label => console.log(label)});
    await server.start();
    console.log('Awaiting UniFi redirect at', server.origin, 'on the wired LAN. Restore the original landing page before stopping.');
    console.log('Display only. Stops after 10 minutes or with Control+C.');
  } else {
    const dashboard = readFileSync(new URL('./home-bundle.html',import.meta.url),'utf8');
    const options = process.argv[2] === '--home' ? await withTerminal(configure) : {demo:true};
    const server = homeHotspot({...options,dashboard});
    await server.start();
    console.log('CrossPointe · Fictional guests only · No Planning Center access');
    if (server.preview) console.log('Simulated Wi-Fi. Open',server.preview);
    else console.log('Awaiting UniFi redirect at',server.origin,'on the home LAN. Restore the original landing page before stopping.');
    console.log('Local Scoreboard', server.scoreboard, '\nStops after one hour or with Control+C.');
  }
} catch (error) {
  console.error(['EADDRINUSE','EACCES','EADDRNOTAVAIL'].includes(error?.code)
    ? 'Cannot bind the selected address or port. Leave the existing UniFi page in place. Do not use sudo.'
    : displayOnly ? 'Unable to start the display check. Check the Mac’s wired LAN address and Portkey.'
    : 'Unable to start. Check your home network, phone, access point, console certificate and key.');
  process.exitCode=1;
}
