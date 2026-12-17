import {describePhone,observePhone} from './return-visits.mjs';

const minute=60000, hour=60*minute;
const timing=accelerated=>accelerated ? {unit:6000,gap:10000,duration:5*minute} :
  {unit:minute,gap:90000,duration:hour};
const validDigest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);

// Only confirmed controller reads move the clock. A fresh process has no
// evidence for the time between its first reading and the last one on disk.
export function describeHogwarts(phone,entry,now,minimum,accelerated) {
  const {unit,gap}=timing(accelerated);
  const status=!phone.digest?'forgotten':now>=phone.passUntil?'expired':
    entry?.observed===undefined || now<entry.observed || now-entry.observed>gap?'unknown':entry.status;
  return describePhone(phone,now,minimum,unit,status,minute);
}

export function hogwartsVisits({storage,initial,devices,now,check,available,register,withdraw,record,persist,accelerated}) {
  const {unit,gap,duration}=timing(accelerated);
  if (initial && (initial.accelerated??false)!==accelerated) throw Error('Different attendance clock');
  if (initial && (!initial.online || initial.rows.some(row=>row.noticeVersion!==3) ||
    !Array.isArray(initial.attempts) || initial.attempts.some(item=>
    !validDigest(item?.digest) || !Number.isSafeInteger(item.until)))) throw Error('Invalid home data');
  const attempts=new Map(initial?.attempts.map(item=>[item.digest,item.until]));
  let generation=0;

  function prune() {
    let changed=false;
    for (const [digest,until] of attempts) if (now()>=until) changed=attempts.delete(digest) || changed;
    for (const {row} of devices.values()) {
      const phone=row.phoneState;
      if (phone.client && phone.passUntil<=now()) {
        delete phone.client;
        phone.started=null;
        changed=true;
      }
    }
    return changed;
  }
  for (const {row} of devices.values()) {
    const p=row.phoneState;
    if (p.passUntil>now()) storage.openClient(p.client,p.digest,p.passUntil);
  }

  // Capture the actual map entry. A stale form may neither restore a staff
  // deletion nor remove a new registration with the same fictional ID.
  function prepare({digest,clientId,watch}) {
    check();
    if (!validDigest(digest) || typeof watch!=='function') throw Error('Invalid home admission');
    const epoch=generation;
    const prior=devices.get(digest);
    let reservedAt, linked;
    const valid=()=>epoch===generation && devices.get(digest)===prior && (Boolean(prior) || available());
    function reserve() {
      check();
      prune();
      if (!valid() || attempts.has(digest) || prior?.row.phoneState.passUntil>now()) return false;
      reservedAt=now();
      // Survive a crash or ambiguous write. The hold has no profile or grant
      // authority. Even resetting the directory cannot repeat a pending POST.
      attempts.set(digest,reservedAt+hour);
      persist();
      return true;
    }
    function confirm(contact,choices) {
      check();
      const at=now(),passUntil=reservedAt+duration;
      if (linked || !valid() || attempts.get(digest)!==reservedAt+hour || at<reservedAt || at>=passUntil) return false;
      const phone={digest,started:at,lastSeen:at,passUntil,
        client:storage.sealClient(clientId,digest,passUntil),returns:0,longest:{}};
      attempts.delete(digest);
      if (prior) {
        const old=prior.row.phoneState;
        phone.longest=old.longest;
        phone.returns=old.returns+1;
        prior.row.phoneState=phone;
        record(prior.row,'Recognized this phone after its previous Hogwarts pass.');
        persist();
      } else register({device:digest,contact,choices},phone);
      linked=devices.get(digest);
      Object.assign(linked,{watch,clientId,observed:at,status:'connected'});
      return true;
    }
    function remove() {
      if (!linked || devices.get(digest)!==linked || linked.watch!==watch) return false;
      withdraw(digest);
      return true;
    }
    return {returning:Boolean(prior),reserve,confirm,remove};
  }

  async function poll(resume,running) {
    check();
    if (prune()) persist();
    for (const [digest,entry] of [...devices]) {
      const phone=entry.row.phoneState;
      if (!running() || devices.get(digest)!==entry || !phone.client || now()>=phone.passUntil) continue;
      if (!entry.watch) {
        entry.clientId=storage.openClient(phone.client,digest,phone.passUntil);
        entry.watch=resume(digest,entry.clientId);
      }
      const reading=await entry.watch();
      const at=now();
      if (!running() || devices.get(digest)!==entry || entry.row.phoneState!==phone || at>=phone.passUntil) continue;
      const {status,rejoined,clientId}=reading;
      if (status==='connected' && at>=phone.lastSeen) {
        if (clientId!==entry.clientId) {
          phone.client=storage.sealClient(clientId,digest,phone.passUntil);
          entry.clientId=clientId;
        }
        const gapExceeded=at-phone.lastSeen>gap;
        if (rejoined || entry.status==='away') {
          phone.returns++;
          record(entry.row,'Recognized this phone again on its existing Hogwarts pass.');
        }
        if (rejoined || gapExceeded || phone.started===null) phone.started=phone.lastSeen=at;
        else observePhone(phone,at,unit,gap);
        entry.status='connected';
      } else {
        phone.started=null;
        entry.status=status==='away'?'away':'unknown';
        if (status==='expired') {
          phone.passUntil=at;
          delete phone.client;
        }
      }
      entry.observed=at;
      persist();
    }
  }
  return {prepare,poll,reset:()=>{generation++;},prune,
    attempts:()=>Array.from(attempts,([digest,until])=>({digest,until}))};
}
