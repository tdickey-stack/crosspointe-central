import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createPortal} from './portal.mjs';
import {createSelfMatch} from './pco-self.mjs';
import {readPhone} from './home-reader.mjs';
import {setup} from './start-home.mjs';

const self = process.argv[2] === '--self';
const port = self ? 43724 : 43723;
const origin = 'http://127.0.0.1:' + port;

async function initialize() {
  if (!self && process.argv[2] !== '--setup') return {};
  const input = await setup({self}).catch(() => {
    console.error('Home check failed. Confirm MY PHONE, the home console certificate, key and phone addresses.');
    process.exit(1);
  });
  if (!self) return {settings:input};
  const {settings,appId,secret} = input;
  console.log('Checking your CrossPointe account with read-only People requests…');
  const selfMatch = await createSelfMatch({appId,secret}).catch(error => {
    const messages = {
      auth:'Check the personal token Application ID and Secret, and that your account can read People.',
      org:'Select CrossPointe Church in Planning Center and create the token there.',
      profile:'An active adult profile is required. Check your name, email and phone in People.',
      unavailable:'The Planning Center lookup was unavailable or incomplete. Check the connection and People permissions.',
    };
    console.error(messages[error?.code] || 'Could not verify your Planning Center account. No link created.');
    process.exit(1);
  });
  return {settings,selfMatch};
}
const {settings,selfMatch} = await initialize();
const ready = async () => !settings || (await readPhone(settings)) === 'connected';
const portal = createPortal({
  origin, demo: !settings, selfMatch,
  device: settings ? settings.site + '/' + settings.mac : 'fictional-phone',
  gateway: {grant: ready, present: ready, status: () => readPhone(settings)},
  dashboard: readFileSync(new URL('./home-bundle.html', import.meta.url), 'utf8'),
});
const server = createServer(portal.handle);
server.on('error', () => {
  console.error('Could not start. Check for another portal on port ' + port + '.');
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(self ? 'Home phone · Read-only Planning Center match · Enter only your own details.' :
    settings ? 'Home phone · Sample directory only. No messages or PCO access.' :
    'Simulation · No router or Planning Center access.');
  console.log('Guest portal', origin + '/', '\nLocal Scoreboard', origin + '/scoreboard');
  console.log('Stop with Ctrl+C. The link expires after one hour.');
  const poll = async () => {
    await portal.tick();
    setTimeout(poll, settings ? 60000 : 1000);
  };
  poll();
  setTimeout(() => process.exit(0), 3600000);
});
