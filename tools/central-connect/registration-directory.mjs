import {decideRegistration} from './registration-match.mjs';
import {fictionalContact, sampleProfiles} from './registration-samples.mjs';

const channels = ['email','phone'];
const hasContact = (person,field,value) => person[field+'s'].includes(value);
const eligible = person => person?.status === 'active' && person.child === false;
const canReactivate = person => person?.status === 'inactive' && person.child === false;
const creationBlocked = decision => decision.status === 'pending' ||
  decision.candidates.some(c=>c.name && (c.email || c.phone));
export const sameShape = (input,...keys) => Object.keys(input).sort().join(',') ===
  ['revision','action',...keys].sort().join(',');

function pendingReview(entry,row) {
  if (entry === row) return false;
  const shares = key => entry.contact[key].toLowerCase() === row.contact[key].toLowerCase();
  return entry.updates.some(shares) || (entry.status === 'review' &&
    (channels.some(shares) || (shares('firstName') && shares('lastName'))));
}

// A visit can restore an adult profile. The caller must still record a
// separate decision for each proposed contact edit.
function reactivate(row,person,byStaff) {
  if (!canReactivate(person)) throw Error('Expected an inactive adult.');
  person.status = 'active';
  row.reactivated = true;
  row.reason = 'Reactivated '+person.firstName+' '+person.lastName+
    (byStaff?' and linked this visit by staff request.':' automatically and linked this visit.')+
    (row.updates.length?' Review the proposed contact changes separately.':'');
}

// Directory operations are synchronous in one process, so concurrent
// submissions cannot both finish checking before either inserts a profile.
export function createRegistrationDirectory({now,initial,devices=new Map(),allowPause=true,registrationKey=device=>device}) {
  const profiles = initial?.profiles ?? sampleProfiles();
  const rows = initial?.rows ?? [];
  const history = initial?.history ?? [];
  let revision = initial?.revision ?? 0, online = initial?.online ?? true, sequence = initial?.sequence ?? 0;
  const getProfile = id => profiles.find(person=>person.id === id);
  const available = () => sequence < 250;
  const record = (row,action) => {
    revision++;
    history.unshift({at:now(),registrationId:row?.id ?? null,action});
  };

  function create(row) {
    const {firstName,lastName,email,phone} = row.contact;
    let next = profiles.length + 1;
    while (getProfile('p'+next)) next++;
    const personId = 'p'+next;
    profiles.push({id:personId,firstName,lastName,emails:[email],phones:[phone],status:'active',child:false});
    Object.assign(row,{personId,status:'new',reason:'Created a new fictional profile.',updates:[],candidates:[]});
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

  function register({device,contact,choices},attach=row=>({row})) {
    const normalized = fictionalContact(contact);
    if (!normalized || typeof device !== 'string' || !device || choices?.visits !== true ||
        typeof choices.email !== 'boolean' || typeof choices.sms !== 'boolean') throw Error('Invalid fictional registration');
    const key = registrationKey(device,normalized);
    // Replaying the same admission cannot change the original choices.
    if (devices.has(key)) return {id:devices.get(key).row.id,created:false};
    if (!available()) throw Error('Restart the preview');
    const row = {
      id:'R-'+String(++sequence).padStart(3,'0'),createdAt:now(),contact:normalized,
      email:choices.email,sms:choices.sms,noticeVersion:2,
      status:'pending',personId:null,candidates:[],updates:[],
      reason:'Waiting for the fictional directory.',minutes:0,qualified:false,visits:1,devices:1,
    };
    const entry = attach(row,key);
    processRegistration(row);
    rows.unshift(row);
    devices.set(key,entry);
    record(row,row.reason);
    return {id:row.id,created:true};
  }

  function withdraw(key) {
    const entry = devices.get(key);
    if (!entry) return false;
    devices.delete(key);
    rows.splice(rows.indexOf(entry.row),1);
    record(entry.row,'Device withdrawn. Local visit data cleared.');
    return true;
  }

  function reset() {
    devices.clear();
    profiles.splice(0,profiles.length,...sampleProfiles());
    rows.length=history.length=sequence=0;
    online=true;
    revision++;
  }

  function change(input,{decideExtra,dismiss}={}) {
    const reject = error => ({error});
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reject('Invalid action.');
    if (input.revision !== revision) return {error:'The preview changed. Refresh before deciding.',stale:true};
    const {action,id,personId,field} = input;
    const extra = decideExtra?.(input);
    if (extra) return extra;
    if (allowPause && action === 'directory' && sameShape(input,'online') && typeof input.online === 'boolean') {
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
        dismiss?.(row);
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

  function snapshot(describe=row=>({...row})) {
    const registrations = rows.map(row=>{
      const result = describe(row);
      if (result.status === 'review' && online) {
        const current = decideRegistration(row.contact,profiles);
        result.candidates = current.candidates;
        result.creationBlocked = creationBlocked(current);
      }
      return result;
    });
    return structuredClone({revision,online,profiles,registrations,history});
  }

  const state = () => ({profiles,rows,history,revision,online,sequence});
  return {rows,register,withdraw,reset,change,snapshot,available,record,state};
}

export function createDashboardStore({now=Date.now,initialProfiles=sampleProfiles(),savedDirectory,devicesByRegistration}={}) {
  const initial = structuredClone(savedDirectory ?? {profiles:initialProfiles});
  const devices = new Map(initial.rows?.map(row=>[devicesByRegistration.get(row.id),{row}]));
  const directory = createRegistrationDirectory({now,initial,devices});
  return {
    register:input=>directory.register(input).id,
    withdraw:device=>{directory.withdraw(device);},
    change:input=>directory.change(input),
    available:directory.available,
    snapshot:()=>directory.snapshot(),
    saveState:()=>structuredClone(directory.state()),
  };
}
