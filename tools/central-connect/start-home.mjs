import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {homeSettings, readPhone, readSingleSite} from './home-reader.mjs';

export async function chooseSession(ask, self = false) {
  const mode = (await ask(self ? 'Type MY PHONE to test your own phone and profile: ' : 'Press Enter for simulation or type MY PHONE to test your own phone: ')).trim();
  if (!mode && !self) return null;
  if (mode !== 'MY PHONE') throw Error('Choose Enter or MY PHONE.');
  const ip = await ask('Home console private IPv4 address: ');
  const site = await ask('Site ID (Enter for a single-site console): ');
  const phone = await ask('Your phone’s guest Wi-Fi IPv4 address: ');
  const mac = await ask('Your phone’s private Wi-Fi address on that network: ');
  const cert = await ask('Verified console certificate file (Enter for standard TLS trust): ');
  const key = await ask('Home UniFi integration key (hidden): ', true);
  return homeSettings({
    CONNECT_MY_PHONE: 'yes', CONNECT_HOME_IP: ip.trim(), CONNECT_PHONE_IP: phone.trim(),
    CONNECT_PHONE_MAC: mac.trim().replaceAll('-', ':'), CONNECT_HOME_KEY: key.trim(),
    CONNECT_HOME_SITE: site.trim() || 'auto',
    CONNECT_HOME_CERT: cert.trim().replace(/^"(.*)"$|^'(.*)'$/, '$1$2'),
  });
}

export async function withTerminal(operation, {displayOnly = false} = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Use an interactive terminal.');
  console.log(displayOnly ? 'Central Connect · 10-minute display check on your trusted home LAN' :
    'Central Connect · One-hour home test\nKeep this computer on your trusted LAN and connect only your own phone to guest Wi-Fi.');
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (muted) done();
      else process.stdout.write(chunk, encoding, done);
    },
  });
  const terminal = createInterface({input: process.stdin, output, terminal: true, historySize: 0});
  terminal.on('SIGINT', () => terminal.close());
  try {
    const ask = async (label, hidden) => {
      if (!hidden) return terminal.question(label);
      process.stdout.write(label);
      muted = true;
      const answer = await terminal.question('');
      muted = false;
      process.stdout.write('\n');
      return answer;
    };
    return await operation(ask);
  } finally {
    terminal.close();
  }
}

export async function setup({self = false} = {}) {
  return withTerminal(async ask => {
    const settings = await chooseSession(ask, self);
    if (self) {
      console.log('Checking your home phone with UniFi…');
      if (settings.site === 'auto') settings.site = await readSingleSite(settings);
      if (await readPhone(settings) !== 'connected') throw Error('Phone did not match.');
      console.log('Phone confirmed. Use your own Planning Center Personal Access Token. Both fields are hidden.');
      const appId = (await ask('PCO token Application ID (hidden): ', true)).trim();
      const secret = (await ask('PCO token Secret (hidden): ', true)).trim();
      return {settings, appId, secret};
    }
    if (!settings) return null;
    if (settings.site === 'auto') settings.site = await readSingleSite(settings);
    if (await readPhone(settings) !== 'connected') throw Error('Phone did not match.');
    return settings;
  });
}
