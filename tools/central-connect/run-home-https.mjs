import {createServer} from 'node:http';
import {mkdirSync,readFileSync} from 'node:fs';
import {homedir,networkInterfaces} from 'node:os';
import {lookup} from 'node:dns/promises';
import {join} from 'node:path';
import {randomInt,X509Certificate} from 'node:crypto';
import {consoleRequest,readSingleSite,privateIP} from './home-reader.mjs';
import {withTerminal} from './start-home.mjs';
import {homeHttpsFlow,origin,homeName} from './home-https.mjs';
import {createHttpsGuestVerifier} from './https-guest.mjs';
import {canonicalMac} from './unifi-guest.mjs';
import {startGuestTls} from './guest-tls.mjs';
import {createSelfMatch} from './pco-self.mjs';
import {createRegistrationStore} from './registration-store.mjs';
import {registrationAdmin,listenLocal,adminPort} from './registration-server.mjs';
import {accessCode} from './truenas/admin-api.mjs';

const base = join(homedir(),'Library','Application Support','CrossPointe Central Connect','home-https');
const file = join(base,'acme','certificates',homeName);
const check = process.argv[2] === '--check';
const accelerated = process.argv[2] === '--fast-returns';
const returns = process.argv[2] === '--returns' || accelerated;
const registrationPilot = process.argv[2] === '--registration' || returns;
const multipleGuests = process.argv[2] === '--guests' || registrationPilot;
const selfPilot = process.argv[2] === '--self';
let board, server, poll, end, verifier, flow, storage, stopped=false;
function stop() {
  if (stopped) return;
  stopped=true;
  flow?.close();
  verifier?.close();
  clearTimeout(end);
  clearInterval(poll);
  for (const listener of [server,board]) {
    listener?.close();
    listener?.closeAllConnections();
  }
  storage?.close();
}
function reason(error) {
  if (error?.code === 'auth') return 'Check the Planning Center personal token and People permissions.';
  if (error?.code === 'org') return 'Use a token for CrossPointe Church.';
  if (error?.code === 'profile') return 'Could not confirm an active adult profile for this token.';
  if (error?.code === 'unavailable') return 'Check your internet connection and People read access.';
  if (/^HTTP_\d{3}$/.test(error?.code)) return 'Home console HTTP ' + error.code.slice(5) + '. Check the Network integration key and permissions.';
  if (['EADDRINUSE','EACCES','EADDRNOTAVAIL','ENOENT','ECONNREFUSED','ABORT_ERR','ENOTFOUND',
      'CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID'].includes(error?.code)) return error.code;
  return 'Check local settings, trusted certificates and permissions.';
}
async function login(ask,settings) {
  console.log(accelerated ? 'Hogwarts only. One 5-minute pass per launch. Attendance runs at 10× speed. Fictional profiles only.' :
    multipleGuests ? 'Hogwarts only. Any verified guest with the shared test code can receive a 60-minute pass.' :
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
let step = 'launcher selection';
try {
  if (process.argv.length > 3 || (process.argv.length === 3 && !check && !multipleGuests && !selfPilot)) throw Error();
  step = 'wired address and DNS';
  const {host,ap,ip,consoleCert,ethernet} = JSON.parse(readFileSync(join(base,'home.json'),'utf8'));
  if (!privateIP(host) || !host.startsWith('192.168.25.') || ip !== '192.168.25.1' || host === ip ||
      !networkInterfaces()[ethernet]?.some(row => !row.internal && row.address === host) ||
      (await lookup(homeName,{family:4})).address !== host) throw Error();
  let code, preview;
  if (!check) {
    step = 'Sorting Hat site lookup';
    const cert = new X509Certificate(readFileSync(consoleCert));
    const {settings,selfMatch} = await withTerminal(async ask => {
      const settings = await login(ask,{ip,cert,accelerated});
      if (!selfPilot) return {settings};
      step = 'Planning Center self-test';
      console.log('Use your own CrossPointe personal access token. This test only reads People.');
      console.log('Duplicate checks cover only the profiles this account can see.');
      const appId = (await ask('PCO token Application ID (hidden): ',true)).trim();
      const secret = (await ask('PCO token Secret (hidden): ',true)).trim();
      const selfMatch = await createSelfMatch({appId,secret});
      return {settings,selfMatch};
    });
    if (returns) {
      step = 'private Hogwarts test storage';
      const {openHogwartsStorage}=await import('./hogwarts-identity.mjs');
      const folder=join(base,accelerated?'accelerated-hogwarts':'fictional-hogwarts');
      mkdirSync(folder,{mode:0o700,recursive:true});
      storage=openHogwartsStorage(folder,{site:settings.site,ap:canonicalMac(ap)});
    }
    if (registrationPilot) preview = createRegistrationStore({simulated:false,homeStorage:storage,accelerated});
    step = 'home guest session';
    const expires = Date.now() + 600000;
    verifier = createHttpsGuestVerifier({site:settings.site,ap,multipleGuests,accelerated,identify:storage?.identify,request:options => {
      if (options.method === 'POST' && Date.now() >= expires) throw Error();
      return consoleRequest(settings,options);
    }});
    code = String(randomInt(100000,1000000));
    flow = homeHttpsFlow({verifier,code,multipleGuests,selfMatch,preview,
      dashboard:preview?undefined:readFileSync(new URL('home-bundle.html',import.meta.url),'utf8')});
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
    const staffCode = preview && accessCode();
    board = preview ? registrationAdmin({store:preview,code:staffCode}) : createServer(flow.handleOperator);
    await listenLocal(board,preview ? adminPort : 43727);
    console.log(multipleGuests && !accelerated ? 'Shared Mac test code (expires in 10 minutes):' :
      'Mac test code (one use, expires in 10 minutes):',code);
    console.log('Five incorrect entries close sign-in for everyone until restart.');
    if (selfPilot) {
      console.log('Self-test ready. Keep the code private. Enter it on your own phone, then submit your details within ten minutes.');
      console.log('A valid submission can grant Wi-Fi even if no profile is linked. Check the result on this Mac.');
    } else console.log('Awaiting UniFi redirect. Fictional guests only.');
    console.log('Restore Diagon Alley before stopping.');
    if (preview) {
      if (accelerated) console.log('Accelerated Hogwarts test. Six seconds per test minute. Test data stays separate on this Mac until reset.');
      else if (returns) console.log('Hogwarts recognition is on. Fictional profiles and visits stay on this Mac until reset. Time is real.');
      console.log('Local review   http://127.0.0.1:'+adminPort+'/admin');
      console.log('Private staff code (Mac only)    '+staffCode);
    } else if (multipleGuests) console.log('Guest pass count and last submission at http://127.0.0.1:43727/reading');
    else console.log('Local Scoreboard http://127.0.0.1:43727/scoreboard');
    const observe=()=>flow.tick().catch(()=>{
      if (stopped) return;
      console.error('Attendance checks stopped. Restore Diagon Alley and check the Mac test data and UniFi before retrying.');
      process.exitCode=1;
      stop();
    });
    poll = setInterval(observe,accelerated?6000:60000);
    if (returns) observe();
  }
  end = setTimeout(stop,check ? 600000 : 3600000);
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
} catch (error) {
  stop();
  console.error('Unable to start at',step + '.',reason(error),'Leave Diagon Alley in place.');
  process.exitCode=1;
}
