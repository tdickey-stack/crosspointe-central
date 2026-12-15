import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {homeSession} from './home-session.mjs';
import {readPhone} from './home-reader.mjs';

import {setup} from './start-home.mjs';

const mode = process.argv[2] || '--simulate';
if (!['--simulate', '--setup'].includes(mode)) throw Error('Choose --simulate or --setup.');
let settings = null;
if (mode === '--setup') {
  try {
    settings = await setup();
  } catch (error) {
    const reason = /CERT|TLS|SELF_SIGNED|ISSUER/.test(error.code || '') ?
      'Verify the home console certificate and IP.' :
      error.message === 'Enter your home site ID explicitly.' ?
        'Enter the home site ID explicitly.' :
        error.message === 'Phone did not match.' ?
          'Check the phone is on guest Wi-Fi and confirm its current IP and private Wi-Fi address.' :
          'Check the setup guide, local network and read permissions.';
    console.error('Home test did not start.', reason);
    process.exit(1);
  }
}
const simulated = !settings;
const html = await readFile(new URL('./home-bundle.html', import.meta.url), 'utf8').catch(async err => {
  if (err.code !== 'ENOENT') throw err;
  return (await import('./build-preview.mjs')).bundle('home');
});
const observe = homeSession();
const start = Date.now();
let result = null;
let count = 0;
async function poll() {
  if (simulated) {
    const i = count++ % 32;
    result = observe(i === 24 ? 'away' : i === 29 ? 'unknown' : 'connected',
      start + (count - 1) * 60000);
  } else {
    const status = await readPhone(settings).catch(err => {
      console.warn(/CERT|TLS|SELF_SIGNED|ISSUER/.test(err.code || '') ?
        'Home TLS verification failed. Check the trusted certificate and address.' :
        'Home API unavailable. Check local access and read permissions.');
      return 'unknown';
    });
    result = observe(status, Date.now());
  }
  setTimeout(poll, simulated ? 1000 : 60000);
}

const server = createServer((req, res) => {
  if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:43721' ||
      !['/', '/reading'].includes(req.url) ||
      (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:43721') ||
      req.headers['sec-fetch-site'] === 'cross-site') {
    res.writeHead(403).end();
    return;
  }
  const data = req.url === '/reading';
  res.writeHead(200, {'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
    'Content-Type': data ? 'application/json' : 'text/html; charset=utf-8'});
  res.end(data ? JSON.stringify({simulated, result}) : html);
});
server.on('error', () => {
  console.error('Could not start. Close any other Central Connect test on port 43721 and retry.');
  process.exit(1);
});
server.listen(43721, '127.0.0.1', () => {
  console.log(simulated ? 'Simulated readings.' : 'Home phone only.',
    'Open http://127.0.0.1:43721/ · Ctrl+C to stop. Ends after one hour.');
  setTimeout(() => process.exit(0), 3600000);
  poll();
});
