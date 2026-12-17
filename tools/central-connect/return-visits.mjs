import {createHash} from 'node:crypto';
import {fictionalContact,samples} from './registration-samples.mjs';

const calendar = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago'});
export const dayOf = time => calendar.format(time);
export const minimums = [10,20,30,45];
const minute = 1000; // Only the local fictional returns preview accelerates time.
const pass = 60 * minute;
const maxGap = 5 * minute;
const examples = samples.map(fictionalContact);

export function knownExample(input) {
  const values = fictionalContact(input);
  return values && examples.some(example => Object.keys(example).every(key=>values[key]===example[key]));
}

// Use a fresh random browser secret per simulated private address. The raw
// value stays out of SQLite, dashboard JSON, activity logs and guest HTML.
export function deviceKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw Error('Invalid simulated phone');
  return createHash('sha256').update('fictional-returns-v1\0').update(value).digest('hex');
}

export function newPhone(digest,at) {
  return {digest,started:at,lastSeen:at,passUntil:at+pass,returns:0,longest:{}};
}

export function statusOf(phone,at) {
  if (!phone.digest) return 'forgotten';
  if (phone.passUntil<=at) return 'expired';
  return phone.started===null ? 'away' : 'connected';
}

// A minute requires a running simulator. A long gap, clock jump or restart
// ends the stretch at the last observation. Never credit unseen time.
export function observePhone(phone,at,unit=minute,gap=maxGap) {
  if (phone.started===null || at===phone.lastSeen) return false;
  if (at<phone.lastSeen || at-phone.lastSeen>gap) {
    phone.started=null;
    return true;
  }
  const end=Math.min(at,phone.passUntil);
  const today=dayOf(end);
  const previous=dayOf(phone.lastSeen);
  function observe(day,to) {
    const duration=Math.floor((to-phone.started)/unit);
    phone.longest[day]=Math.max(phone.longest[day]??0,duration);
  }
  if (today!==previous) {
    // Split at Chicago midnight, including dates on either side of DST.
    let low=phone.lastSeen, high=end;
    while(high-low>1) {
      const mid=Math.floor((low+high)/2);
      if (dayOf(mid)===previous) low=mid;
      else high=mid;
    }
    observe(previous,high);
    phone.started=high;
  }
  observe(today,end);
  phone.lastSeen=end;
  if (end===phone.passUntil) phone.started=null;
  return true;
}

export function movePhone(phone,action,at) {
  const status=statusOf(phone,at);
  if (status==='forgotten') return;
  if (action==='reconnect' && (status==='expired' || status==='away')) {
    if (at<phone.lastSeen) return;
    if (status==='expired') phone.passUntil=at+pass;
    phone.started=phone.lastSeen=at;
    phone.returns++;
    return status==='expired' ? 'Recognized the returning phone and started another simulated pass.' :
      'Recognized the returning phone within its simulated pass.';
  }
  if (action==='forget') {
    phone.started=null;
    phone.digest=null;
    return 'Forgot the simulated phone. A future visit requires registration.';
  }
  if (action==='expire' && status!=='expired') {
    phone.started=null;
    phone.passUntil=at;
    return 'Ended the simulated pass. The phone can still be recognized.';
  }
  if (action==='disconnect' && status==='connected') {
    phone.started=null;
    return 'Disconnected the simulated phone.';
  }
}

export function describePhone(phone,at,minimum,unit=minute,status=statusOf(phone,at),passUnit=unit) {
  const day=dayOf(at);
  const minutes=phone.longest[day]??0;
  return {minutes,qualified:minutes>=minimum,visits:phone.returns+1,devices:phone.digest?1:0,
    connection:{status,lastSeen:phone.lastSeen,returns:phone.returns,
      currentMinutes:status==='connected'?Math.floor((phone.lastSeen-phone.started)/unit):0,
      passRemaining:phone.digest?Math.max(0,Math.ceil((phone.passUntil-at)/passUnit)):0,
      previousDays:Object.entries(phone.longest).filter(([key,length])=>key<day && length>=minimum).length}};
}

export function validateSavedPreview(data) {
  if (data===null) return;
  const fail=()=>{throw Error('Invalid fictional return data');};
  if (data?.schema!==1 || !minimums.includes(data.minimumMinutes) || typeof data.online!=='boolean' ||
      !Number.isSafeInteger(data.sequence) || data.sequence<0 || data.sequence>250 ||
      !Number.isSafeInteger(data.revision) || data.revision<0 ||
      !Array.isArray(data.history) || !Array.isArray(data.profiles) ||
      !Array.isArray(data.rows) || data.rows.length>data.sequence) fail();
  const people=new Set(), phones=new Set(), ids=new Set();
  for (const p of data.profiles) {
    if (!/^p\d+$/.test(p.id) || people.has(p.id) || !['active','inactive'].includes(p.status) ||
        typeof p.child!=='boolean' || !Array.isArray(p.emails) || !Array.isArray(p.phones)) fail();
    people.add(p.id);
  }
  for (const row of data.rows) {
    if (!knownExample(row.contact) || !/^R-\d{3}$/.test(row.id) || ids.has(row.id) ||
        !['pending','review','matched','new','dismissed'].includes(row.status) ||
        !Array.isArray(row.updates) || !Array.isArray(row.candidates) ||
        (row.personId!==null && !people.has(row.personId))) fail();
    ids.add(row.id);
    const phone=row.phoneState;
    if (!phone || !Number.isSafeInteger(phone.passUntil) || !Number.isSafeInteger(phone.lastSeen) ||
        !(phone.started===null || Number.isSafeInteger(phone.started) && phone.started<=phone.lastSeen) ||
        !Number.isSafeInteger(phone.returns) || phone.returns<0 || !phone.longest ||
        typeof phone.longest!=='object' || Array.isArray(phone.longest) ||
        Object.values(phone.longest).some(value=>!Number.isInteger(value) || value<0 || value>60)) fail();
    if (phone.digest===null) continue;
    if (row.status==='dismissed' || !/^[a-f0-9]{64}$/.test(phone.digest) || phones.has(phone.digest)) fail();
    phones.add(phone.digest);
  }
}
