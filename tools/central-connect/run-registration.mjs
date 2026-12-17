import {accessCode} from './truenas/admin-api.mjs';
import {createRegistrationStore} from './registration-store.mjs';
import {registrationAdmin,registrationGuests,listenLocal,adminPort,guestPort} from './registration-server.mjs';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';

const saved = process.argv[2]==='--returns';
let guest,admin,end,poll,storage,store,stopped=false;
function stop() {
  if (stopped) return;
  stopped=true;
  clearTimeout(end);
  clearInterval(poll);
  for (const listener of [guest,admin]) {
    listener?.close();
    listener?.closeAllConnections();
  }
  storage?.close();
}
try {
  if (process.argv.length !== (saved?3:2) || !process.stdout.isTTY) throw Error();
  if (saved) {
    const {openReturnsStorage}=await import('./returns-storage.mjs');
    const folder=join(homedir(),'Library','Application Support','CrossPointe Central Connect','fictional-returns');
    mkdirSync(folder,{recursive:true,mode:0o700});
    storage=openReturnsStorage(folder);
  }
  store = createRegistrationStore({storage});
  const code = accessCode();
  admin = registrationAdmin({store,code});
  guest = registrationGuests({store});
  await listenLocal(admin,adminPort);
  await listenLocal(guest,guestPort);
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  end = setTimeout(stop,3600000);
  if (saved) poll=setInterval(()=>{
    try { store.tick(); }
    catch {
      console.error('Saved preview stopped. Check the local preview database before restarting.');
      process.exitCode=1;
      stop();
    }
  },1000);
  console.log(saved?'Central Connect · Saved fictional visits':'Central Connect · Fictional guest registration');
  console.log('Wi-Fi and People are simulated. Only enter fictional information.');
  console.log('Guest form     http://127.0.0.1:'+guestPort+'/');
  console.log('Staff review   http://127.0.0.1:'+adminPort+'/admin');
  console.log('Private staff code for this run    '+code);
  console.log('One second represents one minute. This preview stops after one hour.');
  console.log(saved?'Control+C stops the preview. Saved data remains on this Mac until reset in staff review.':
    'Stop with Control+C to clear this preview.');
} catch {
  stop();
  console.error('Start one preview in Terminal. Check both local ports and the preview files.'+
    (saved?' Check the private fictional-returns storage folder too.':''));
  process.exitCode=1;
}
