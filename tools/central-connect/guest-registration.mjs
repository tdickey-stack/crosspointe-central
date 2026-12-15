import {matchContact, normalizeContact} from './guest-match.mjs';

// Enrollment runs behind the guest page. Verification and reservation are server
// dependencies, never parameters from the guest form. No automated retries.
export function createRegistration({directory, verify, reserve, record, hold}) {
  if (![directory?.lookup, directory?.create, verify, reserve, record, hold].every(fn => typeof fn === 'function')) {
    throw Error('A complete guest registration service is required');
  }
  return async function register({contact, choices, submittedAt, active}) {
    const normalized = normalizeContact(contact);
    const review = {kind:'review'};
    if (!normalized || !active()) return review;
    const requests = ['email','sms','visits'].filter(key => choices[key] === true);
    const holdForReview = async (reason, personId) => {
      if (active()) {
        try { await hold({contact:normalized, submittedAt, requests, reason, personId}); }
        catch { /* A failed review queue must not grant a link or repeat creation. */ }
      }
      return review;
    };
    let personId;
    try {
      // Unverified contacts may use Wi-Fi but cannot identify a profile.
      if (await verify(normalized) !== true || !active()) return review;
      const candidates = await directory.lookup(normalized);
      const decision = matchContact(normalized, candidates);
      if (decision.kind === 'review' || !active()) return holdForReview('ambiguous');
      personId = decision.personId;
      if (decision.kind === 'new') {
        // A live store must reserve both contact channels durably before any POST.
        if (await reserve(normalized) !== true || !active()) return holdForReview('reserved');
        const created = await directory.create(normalized);
        personId = created?.id;
      }
      if (!active() || typeof personId !== 'string' || !personId.trim()) return holdForReview('unconfirmed');
      // These are explicit requests only. An empty selection never unsubscribes
      // a member or re-enables a previously stopped channel.
      const saved = await record({personId, requests, submittedAt, source:'guest-wifi', version:2, kind:decision.kind});
      if (saved !== true || !active()) return holdForReview('receipt',personId);
      return {kind:decision.kind, personId};
    } catch (error) {
      if (error?.code === 'PCO_CREATE_UNCERTAIN') return holdForReview('unconfirmed-'+error.step,error.personId);
      return holdForReview('unavailable',personId);
    }
  };
}

// Local directory for the one-hour pilot and its fixed-profile phone test. Never mixed
// with PCO data or used to register real guests.
export function createPreviewRegistration() {
  const people = [
    {id:'sample-1',firstName:'Jordan',lastName:'Taylor',emails:['jordan@example.com'],phones:['6155550101'],status:'active',child:false},
    {id:'sample-2',firstName:'Casey',lastName:'Lee',emails:['casey@example.com'],phones:['6155550102'],status:'inactive',child:false},
  ];
  const reservations = new Set();
  const receipts = [];
  const register = createRegistration({
    directory: {
      lookup:async () => people,
      create:async ({firstName,lastName,email,phone}) => {
        const id = 'sample-' + (people.length+1);
        people.push({id,firstName,lastName,emails:[email],phones:[phone],status:'active',child:false});
        return {id};
      },
    },
    hold:async () => {}, // Only the local operator sees the preview decision.
    verify:async () => true, // Simulated ownership for fictional profiles only.
    reserve:async ({email,phone}) => {
      if (reservations.has(email) || reservations.has(phone) || people.length >= 100) return false;
      reservations.add(email);
      reservations.add(phone);
      return true;
    },
    record:async receipt => {
      if (receipts.length >= 100) return false;
      receipts.push(receipt);
      return true;
    },
  });
  return register;
}
