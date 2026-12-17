import {accessCode} from './truenas/admin-api.mjs';
import {createRegistrationStore} from './registration-store.mjs';
import {registrationAdmin,registrationGuests,listenLocal,adminPort,guestPort} from './registration-server.mjs';

const store = createRegistrationStore();
const code = accessCode();
const admin = registrationAdmin({store,code});
const guest = registrationGuests({store});
let end;
function stop() {
  clearTimeout(end);
  for (const listener of [guest,admin]) {
    listener.close();
    listener.closeAllConnections();
  }
}
try {
  if (process.argv.length !== 2 || !process.stdout.isTTY) throw Error();
  await listenLocal(admin,adminPort);
  await listenLocal(guest,guestPort);
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  end = setTimeout(stop,3600000);
  console.log('Central Connect · Fictional guest registration');
  console.log('Wi-Fi and People are simulated. Only enter fictional information.');
  console.log('Guest form     http://127.0.0.1:'+guestPort+'/');
  console.log('Staff review   http://127.0.0.1:'+adminPort+'/admin');
  console.log('Private staff code for this run    '+code);
  console.log('One second represents one minute. Stop with Control+C to clear this one-hour preview.');
} catch {
  stop();
  console.error('Start the preview in Terminal. Check the local ports and preview files.');
  process.exitCode=1;
}
