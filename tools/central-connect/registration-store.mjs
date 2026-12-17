import {decideRegistration} from './registration-match.mjs';
import {fictionalContact, sampleProfiles} from './registration-samples.mjs';
import {homeSession} from './home-session.mjs';
import {describeHogwarts,hogwartsVisits} from './hogwarts-visits.mjs';
import {dayOf,describePhone,deviceKey,knownExample,minimums,movePhone,newPhone,observePhone,statusOf,validateSavedPreview} from './return-visits.mjs';

const channels = ['email','phone'];
const hasContact = (person,field,value) => person[field+'s'].includes(value);
const eligible = person => person?.status === 'active' && person.child === false;
const canReactivate = person => person?.status === 'inactive' && person.child === false;
const creationBlocked = decision => decision.status === 'pending' ||
  decision.candidates.some(c=>c.name && (c.email || c.phone));
const sameShape = (input,...keys) => Object.keys(input).sort().join(',') ===
  ['revision','action',...keys].sort().join(',');

// All decisions, inserts and staff actions are synchronous in a single process.
// There is no await between checking for an existing person and inserting one.
// A real directory will need a separate durable reservation and retry strategy.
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
  const profiles = initial?.profiles ?? sampleProfiles();
  const rows = initial?.rows ?? [];
  const devices = new Map();
  const history = initial?.history ?? [];
  let revision = initial?.revision ?? 0, online = initial?.online ?? true, sequence = initial?.sequence ?? 0;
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
      db.write({schema:1,profiles,rows,history,revision,online,sequence,minimumMinutes,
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
  const record = (row,action) => {
    revision++;
    history.unshift({at:now(),registrationId:row?.id ?? null,action});
  };
  const getProfile = id => profiles.find(person => person.id === id);
  function pendingReview(entry,row) {
    if (entry === row) return false;
    const shares = key => entry.contact[key].toLowerCase() === row.contact[key].toLowerCase();
    return entry.updates.some(shares) || (entry.status === 'review' &&
      (channels.some(shares) || (shares('firstName') && shares('lastName'))));
  }

  function create(row) {
    const {firstName,lastName,email,phone} = row.contact;
    const personId = 'p' + (profiles.length + 1);
    profiles.push({id:personId,firstName,lastName,emails:[email],phones:[phone],status:'active',child:false});
    Object.assign(row,{personId,status:'new',reason:'Created a new fictional profile.',updates:[],candidates:[]});
  }
  // This changes only the in-memory directory. A visit cannot authorize a
  // contact edit. The caller records the outcome with the registration.
  function reactivate(row,person,byStaff) {
    if (!canReactivate(person)) throw Error('Expected an inactive adult.');
    person.status = 'active';
    row.reactivated = true;
    row.reason = 'Reactivated '+person.firstName+' '+person.lastName+
      (byStaff?' and linked this visit by staff request.':' automatically and linked this visit.')+
      (row.updates.length?' Review the proposed contact changes separately.':'');
  }
  function processRegistration(row) {
    if (!online) return;
    const decision = decideRegistration(row.contact,profiles);
    if (decision.status === 'new') {
      if (rows.some(other=>pendingReview(other,row))) {
        row.status = 'review';
        row.reason = 'Another unresolved registration shares these details.';
      } else create(row);
    } else {
      const {reactivate:restore,...result} = decision;
      Object.assign(row,result);
      if (restore) reactivate(row,getProfile(row.personId),false);
    }
  }
  function register({device,contact,choices},homePhone) {
    check();
    const normalized = fictionalContact(contact);
    if (!normalized || typeof device !== 'string' || !device || choices?.visits !== true ||
        typeof choices.email !== 'boolean' || typeof choices.sms !== 'boolean') throw Error('Invalid fictional registration');
    // A server-issued device token identifies a single admission, never a
    // submitted person ID. A duplicate delivery cannot change the first choice.
    if (durable && !knownExample(normalized)) throw Error('Select a listed example');
    const key=saved ? deviceKey(device) : device;
    if (devices.has(key)) return devices.get(key).row.id;
    if (sequence >= 250) throw Error('Restart the preview');
    const row = {
      id:'R-'+String(++sequence).padStart(3,'0'),createdAt:now(),contact:normalized,
      email:choices.email,sms:choices.sms,noticeVersion:homeReturns?3:2,
      status:'pending',personId:null,candidates:[],updates:[],
      reason:'Waiting for the fictional directory.',minutes:0,qualified:false,visits:1,devices:1,
    };
    if (saved) row.phoneState=newPhone(key,row.createdAt);
    if (homeReturns) row.phoneState=homePhone;
    processRegistration(row);
    rows.unshift(row);
    devices.set(key,durable ? {row} : {row,observe:homeSession()});
    record(row, row.reason);
    persist();
    return row.id;
  }
  function withdraw(device) {
    check();
    const key=saved ? deviceKey(device) : device;
    const entry = devices.get(key);
    if (!entry) return;
    devices.delete(key);
    rows.splice(rows.indexOf(entry.row),1);
    record(entry.row,'Device withdrawn. Local visit data cleared.');
    persist();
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
    const result=decide(input,at);
    if (!result.error) persist();
    return result;
  }
  function decide(input,at) {
    const reject = error => ({error});
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reject('Invalid action.');
    if (input.revision !== revision) return {error:'The preview changed. Refresh before deciding.',stale:true};
    const {action,id,personId,field} = input;
    if (durable && action==='minimum' && sameShape(input,'minutes') && minimums.includes(input.minutes)) {
      minimumMinutes=input.minutes;
      record(null,'Set the minimum visit to '+minimumMinutes+(accelerated?' test minutes.':homeReturns?' minutes.':' simulated minutes.'));
      return {};
    }
    if (durable && action==='reset' && sameShape(input)) {
      home?.reset();
      devices.clear();
      profiles.splice(0,profiles.length,...sampleProfiles());
      rows.length=history.length=sequence=0;
      online=true;
      minimumMinutes=20;
      revision++;
      return {};
    }
    if (((saved && ['disconnect','expire','forget'].includes(action)) ||
        (homeReturns && action==='forget')) && sameShape(input,'id')) {
      const entry=rows.find(row=>row.id===id && row.status!=='dismissed');
      return entry ? transition(entry,action,at) : reject('Registration unavailable.');
    }
    if (!homeReturns && action === 'directory' && sameShape(input,'online') && typeof input.online === 'boolean') {
      if (input.online === online) return reject('The directory is already in that state.');
      online = input.online;
      record(null,online?'Fictional directory restored.':'Fictional directory paused.');
      if (online) {
        // FIFO prevents two identical registrations from both creating a record.
        for (const row of [...rows].reverse()) if (row.status === 'pending') {
          processRegistration(row);
          record(row,row.reason);
        }
      }
      return {};
    }
    if (!online) return reject('Restore the fictional directory before reviewing.');
    const row = rows.find(entry=>entry.id === id);
    if (!row) return reject('Registration unavailable.');
    if (action === 'reopen' && sameShape(input,'id') && ['matched','new'].includes(row.status)) {
      const previous = row.personId;
      Object.assign(row,{status:'review',personId:null,reactivated:false,reason:'Staff requested another review of the profile link.',updates:[]});
      record(row,'Removed the link to '+previous+' and returned the visit to review.');
      return {};
    }
    if (row.status === 'review') {
      if (action === 'dismiss' && sameShape(input,'id')) {
        if (durable) {
          devices.delete(row.phoneState.digest);
          movePhone(row.phoneState,'forget',at);
          delete row.phoneState.client;
        }
        Object.assign(row,{status:'dismissed',reason:'Dismissed by staff.',devices:0,visits:0,minutes:0,qualified:false,candidates:[]});
        record(row,row.reason);
        return {};
      }
      if (['link','reactivate'].includes(action) && sameShape(input,'id','personId')) {
        const person = getProfile(personId);
        const restore = action === 'reactivate';
        if (restore ? !canReactivate(person) : !eligible(person))
          return reject(restore?'Choose an inactive adult profile.':'Choose an active adult profile.');
        // A plain link cannot change status. Neither action changes contacts.
        Object.assign(row,{status:'matched',personId,reason:'Linked by staff.',
          updates:channels.filter(key=>!hasContact(person,key,row.contact[key]))});
        if (restore) reactivate(row,person,true);
        record(row,restore ? row.reason : 'Linked to '+person.firstName+' '+person.lastName+' ('+personId+').');
        return {};
      }
      if (action === 'create' && sameShape(input,'id')) {
        const current = decideRegistration(row.contact,profiles);
        if (creationBlocked(current))
          return reject('This person may already exist. Review the matching profile before creating another.');
        create(row);
        record(row,'Staff created a new fictional profile ('+row.personId+').');
        return {};
      }
    }
    if (['approve','decline'].includes(action) && sameShape(input,'id','field') &&
        row.status === 'matched' && channels.includes(field) && row.updates.includes(field)) {
      const person = getProfile(row.personId);
      if (!eligible(person)) return reject('Profile unavailable.');
      const value = row.contact[field];
      if (action === 'approve') {
        // Preserve the primary and every secondary contact. One explicit
        // decision covers only this value for this person and channel.
        if (!hasContact(person,field,value)) person[field+'s'].push(value);
      }
      for (const entry of rows) {
        if (action === 'decline' && entry !== row) continue;
        if (entry.personId !== row.personId || entry.contact[field] !== value || !entry.updates.includes(field)) continue;
        entry.updates = entry.updates.filter(key=>key !== field);
        if (!entry.updates.length) entry.reason = 'Profile linked. Contact review complete.';
        record(entry,(action === 'approve'?'Approved additional ':'Declined proposed ')+field+' for '+person.firstName+' '+person.lastName+'.');
      }
      return {};
    }
    return reject('That action is unavailable for this registration.');
  }

  function snapshot() {
    const at=now();
    if (durable) tick(at);
    const confirmed = new Set();
    let unresolved = 0;
    const registrations = rows.map(row=>{
      const result = {...row};
      // Local preview only: every submitted fictional device stays for a
      // simulated 20 minutes. This clock is never used for a real guest pass.
      if (durable) {
        delete result.phoneState;
        if (row.status!=='dismissed') Object.assign(result,homeReturns ?
          describeHogwarts(row.phoneState,devices.get(row.phoneState.digest),at,minimumMinutes,accelerated) :
          describePhone(row.phoneState,at,minimumMinutes));
      } else if (simulated && row.status !== 'dismissed') {
        result.minutes = Math.max(0,Math.min(20,Math.floor((now()-row.createdAt)/1000)));
        result.qualified = result.minutes >= 20;
      }
      if (result.status === 'review' && online) {
        const current = decideRegistration(row.contact,profiles);
        result.candidates = current.candidates;
        result.creationBlocked = creationBlocked(current);
      }
      if (result.qualified) {
        if (result.personId) confirmed.add(result.personId);
        else unresolved++;
      }
      return result;
    });
    return structuredClone({revision,online,profiles,registrations,history,totals:{confirmed:confirmed.size,unresolved},
      ...(durable && {saved:true,day:dayOf(at),minimumMinutes}),...(homeReturns && {homeReturns,accelerated})});
  }
  const available=()=>sequence<250;
  const home=homeReturns ? hogwartsVisits({initial,storage:db,devices,now,check,available,register,withdraw,record,persist,accelerated}) : null;
  if (homeReturns) {
    if (home.prune()) persist();
    return {homeReturns,accelerated,saved:true,simulated,change,snapshot,available,prepare:home.prepare,poll:home.poll};
  }
  return {register,withdraw,observe,change,snapshot,simulated,available,
    ...(saved && {saved,connection,phoneAction,tick})};
}
