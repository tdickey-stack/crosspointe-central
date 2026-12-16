import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {homedir,networkInterfaces} from 'node:os';
import {lookup} from 'node:dns/promises';
import {join} from 'node:path';
import {randomInt,X509Certificate} from 'node:crypto';
import {consoleRequest,readSingleSite,privateIP} from './home-reader.mjs';
import {withTerminal} from './start-home.mjs';
import {homeHttpsFlow,origin,homeName} from './home-https.mjs';
import {createHttpsGuestVerifier} from './https-guest.mjs';
import {startGuestTls} from './guest-tls.mjs';

const base = join(homedir(),'Library','Application Support','CrossPointe Central Connect','home-https');
const file = join(base,'acme','certificates',homeName);
const check = process.argv[2] === '--check';
const multipleGuests = process.argv[2] === '--guests';
let board, server, poll, end, verifier;
function stop() {
  verifier?.close();
  clearTimeout(end);
  clearInterval(poll);
  for (const listener of [server,board]) {
    listener?.close();
    listener?.closeAllConnections();
  }
}
function reason(error) {
  if (/^HTTP_\d{3}$/.test(error?.code)) return 'Home console HTTP ' + error.code.slice(5) + '. Check the Network integration key and permissions.';
  if (['EADDRINUSE','EACCES','EADDRNOTAVAIL','ENOENT','ECONNREFUSED','ABORT_ERR','ENOTFOUND',
      'CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID'].includes(error?.code)) return error.code;
  return 'Check local settings, trusted certificates and permissions.';
}
async function login(ask,settings) {
  console.log(multipleGuests ? 'Hogwarts only. Any verified guest with the shared test code can receive a 60-minute pass.' :
    'Hogwarts only. The operator code permits one 60-minute pass for a verified guest.');
  for (let i=0;i<3;i++) {
    const key = (await ask('Home UniFi integration key (hidden): ',true)).trim();
    if (!key) throw Error();
    try {
      const site = await readSingleSite({...settings,key});
      return {...settings,site,key};
    } catch (error) {
      if (!['HTTP_401','HTTP_403'].includes(error?.code) || i===2) throw error;
      console.log(reason(error));
    }
  }
}
let step = 'wired address and DNS';
try {
  const {host,ap,ip,consoleCert,ethernet} = JSON.parse(readFileSync(join(base,'home.json'),'utf8'));
  if (!privateIP(host) || !host.startsWith('192.168.25.') || ip !== '192.168.25.1' || host === ip ||
      !networkInterfaces()[ethernet]?.some(row => !row.internal && row.address === host) ||
      (await lookup(homeName,{family:4})).address !== host) throw Error();
  let flow, code;
  if (!check) {
    step = 'Sorting Hat site lookup';
    const cert = new X509Certificate(readFileSync(consoleCert));
    const settings = await withTerminal(ask => login(ask,{ip,cert}));
    const expires = Date.now() + 600000;
    verifier = createHttpsGuestVerifier({site:settings.site,ap,multipleGuests,request:options => {
      if (options.method === 'POST' && Date.now() >= expires) throw Error();
      return consoleRequest(settings,options);
    }});
    code = String(randomInt(100000,1000000));
    flow = homeHttpsFlow({verifier,code,multipleGuests,dashboard:readFileSync(new URL('home-bundle.html',import.meta.url),'utf8')});
  }
  step = 'public certificate and wired HTTPS';
  const handle = check ? (req,res) => {
    res.setHeader('Cache-Control','no-store');
    if (req.method !== 'GET' || req.url !== '/check' || req.headers.host !== new URL(origin).host ||
        !req.socket.remoteAddress.startsWith('192.168.25.')) return res.writeHead(403).end();
    return res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'}).end('CrossPointe · HTTPS ready');
  } : flow.handleGuest;
  server = await startGuestTls({name:homeName,host,port:43880,fullchain:file+'.crt',privateKey:file+'.key',handle});
  console.log('Verified HTTPS at',origin+'/check');
  if (flow) {
    step = 'local dashboard';
    board = createServer(flow.handleOperator);
    await new Promise((resolve,reject) => {
      board.once('error',reject);
      board.listen(43727,'127.0.0.1',resolve);
    });
    console.log(multipleGuests ? 'Shared Mac test code (expires in 10 minutes):' :
      'Mac test code (one use, expires in 10 minutes):',code);
    console.log('Five incorrect entries close sign-in for everyone until restart.');
    console.log('Awaiting UniFi redirect. Fictional guests only. Restore Diagon Alley before stopping.');
    if (multipleGuests) console.log('Guest pass count and last submission at http://127.0.0.1:43727/reading');
    else console.log('Local Scoreboard http://127.0.0.1:43727/scoreboard');
    poll = setInterval(flow.tick,60000);
  }
  end = setTimeout(stop,check ? 600000 : 3600000);
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
} catch (error) {
  stop();
  console.error('Unable to start at',step + '.',reason(error),'Leave Diagon Alley in place.');
  process.exitCode=1;
}
