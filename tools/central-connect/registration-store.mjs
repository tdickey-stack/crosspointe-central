import {createRegistrationDirectory,sameShape} from './registration-directory.mjs';
import {homeSession} from './home-session.mjs';
import {describeHogwarts,hogwartsVisits} from './hogwarts-visits.mjs';
import {dayOf,describePhone,deviceKey,knownExample,minimums,movePhone,newPhone,observePhone,statusOf,validateSavedPreview} from './return-visits.mjs';

export function createRegistrationStore({now=Date.now,simulated=true,storage,homeStorage,accelerated=false}={}) {
  const homeReturns=homeStorage!==undefined;
  if (typeof accelerated!=='boolean' || (accelerated && !homeReturns)) throw Error('Invalid test clock');
  if (homeReturns && (simulated!==false || storage!==undefined || typeof homeStorage?.identify!=='function'))
    throw Error('Invalid Hogwarts storage');
  const saved = storage!==undefined;
  if (saved && (simulated!==true || storage?.identify)) throw Error('Saved previews require simulated Wi-Fi');
  const durable=saved || homeReturns;
  const db=homeReturns?homeStorage:storage;
  const initial = durable ? db.read() : null;
  validateSavedPreview(initial);
  const devices = new Map();
  const directory = createRegistrationDirectory({now,initial,devices,allowPause:!homeReturns,
    registrationKey(device,contact) {
      if (durable && !knownExample(contact)) throw Error('Select a listed example');
      return saved ? deviceKey(device) : device;
    },
  });
  const {rows,record,available} = directory;
  let minimumMinutes = initial?.minimumMinutes ?? 20, failed = false;
  for (const row of rows) {
    const phone = row.phoneState;
    phone.started = null; // A stopped or crashed process observes no visits.
    if (phone.digest) devices.set(phone.digest,{row});
  }
  function check() {
    if (failed) throw Error('Restart the saved preview');
  }
  function persist() {
    if (!durable) return;
    check();
    try {
      db.write({schema:1,...directory.state(),minimumMinutes,
        ...(homeReturns && {attempts:home.attempts(),accelerated})});
    } catch (error) {
      // Never show an uncommitted decision or retry a stale snapshot.
      failed = true;
      throw error;
    }
  }
  function tick(at=now()) {
    check();
    if (!saved) return;
    let changed=false;
    for (const {row} of devices.values()) {
      if (observePhone(row.phoneState,at)) changed=true;
    }
    if (changed) persist();
  }
  function register(input,homePhone) {
    check();
    const {id,created} = directory.register(input,(row,key)=>{
      if (saved) row.phoneState = newPhone(key,row.createdAt);
      if (homeReturns) {
        row.phoneState = homePhone;
        row.noticeVersion = 3;
      }
      return durable ? {row} : {row,observe:homeSession()};
    });
    if (created) persist();
    return id;
  }
  function withdraw(device) {
    check();
    if (directory.withdraw(saved ? deviceKey(device) : device)) persist();
  }
  // Keep the visit on the registration even while the profile is unresolved.
  // Resolution changes just the attribution, never the start time.
  function observe(device,status,at=now()) {
    const entry = devices.get(device);
    if (simulated || !entry || entry.row.status === 'dismissed' ||
        !Number.isSafeInteger(at) || at <= (entry.lastAt ?? -1)) return;
    const {observations} = entry.observe(status,at);
    entry.lastAt = at;
    for (const {metricId,value} of observations) {
      if (metricId === 'connect-home-minutes') entry.row.minutes = Math.max(entry.row.minutes,value);
      if (metricId === 'connect-home-qualified' && value) entry.row.qualified = true;
      if (metricId === 'connect-home-returns') entry.row.visits = Math.max(entry.row.visits,value+1);
    }
  }

  function transition(row,action,at) {
    const key=row.phoneState.digest;
    const message=movePhone(row.phoneState,action,at);
    if (!message) return {error:'The simulated phone changed. Refresh the preview.'};
    if (action==='forget') {
      devices.delete(key);
      delete row.phoneState.client;
    }
    record(row,homeReturns?'Forgot this phone. Its existing Hogwarts pass is unchanged.':message);
    return {};
  }
  function connection(device) {
    check();
    const entry=devices.get(deviceKey(device));
    return entry ? statusOf(entry.row.phoneState,now()) : null;
  }
  function phoneAction(device,action) {
    const at=now();
    tick(at);
    const entry=devices.get(deviceKey(device));
    if (!entry || !['reconnect','disconnect','expire','forget'].includes(action)) return false;
    if (transition(entry.row,action,at).error) return false;
    persist();
    return true;
  }
  function change(input) {
    const at=now();
    tick(at);
    const result=directory.change(input,{
      decideExtra: decision=>decideDurable(decision,at),
      dismiss(row) {
        if (!durable) return;
        devices.delete(row.phoneState.digest);
        movePhone(row.phoneState,'forget',at);
        delete row.phoneState.client;
      },
    });
    if (!result.error) persist();
    return result;
  }
  function decideDurable(input,at) {
    const {action,id} = input;
    if (durable && action==='minimum' && sameShape(input,'minutes') && minimums.includes(input.minutes)) {
      minimumMinutes=input.minutes;
      record(null,'Set the minimum visit to '+minimumMinutes+(accelerated?' test minutes.':homeReturns?' minutes.':' simulated minutes.'));
      return {};
    }
    if (durable && action==='reset' && sameShape(input)) {
      home?.reset();
      directory.reset();
      minimumMinutes=20;
      return {};
    }
    if (((saved && ['disconnect','expire','forget'].includes(action)) ||
        (homeReturns && action==='forget')) && sameShape(input,'id')) {
      const entry=rows.find(row=>row.id===id && row.status!=='dismissed');
      return entry ? transition(entry,action,at) : {error:'Registration unavailable.'};
    }
  }

  function snapshot() {
    const at=now();
    if (durable) tick(at);
    const result = directory.snapshot(row=>{
      const registration = {...row};
      // Local preview only: every submitted fictional device stays for a
      // simulated 20 minutes. This clock is never used for a real guest pass.
      if (durable) {
        delete registration.phoneState;
        if (row.status!=='dismissed') Object.assign(registration,homeReturns ?
          describeHogwarts(row.phoneState,devices.get(row.phoneState.digest),at,minimumMinutes,accelerated) :
          describePhone(row.phoneState,at,minimumMinutes));
      } else if (simulated && row.status !== 'dismissed') {
        registration.minutes = Math.max(0,Math.min(20,Math.floor((now()-row.createdAt)/1000)));
        registration.qualified = registration.minutes >= 20;
      }
      return registration;
    });
    const confirmed = new Set();
    let unresolved = 0;
    for (const row of result.registrations) {
      if (!row.qualified) continue;
      if (row.personId) confirmed.add(row.personId);
      else unresolved++;
    }
    return {...result,totals:{confirmed:confirmed.size,unresolved},
      ...(durable && {saved:true,day:dayOf(at),minimumMinutes}),...(homeReturns && {homeReturns,accelerated})};
  }
  const home=homeReturns ? hogwartsVisits({initial,storage:db,devices,now,check,available,register,withdraw,record,persist,accelerated}) : null;
  if (homeReturns) {
    if (home.prune()) persist();
    return {homeReturns,accelerated,saved:true,simulated,change,snapshot,available,prepare:home.prepare,poll:home.poll};
  }
  return {register,withdraw,observe,change,snapshot,simulated,available,
    ...(saved && {saved,connection,phoneAction,tick})};
}
