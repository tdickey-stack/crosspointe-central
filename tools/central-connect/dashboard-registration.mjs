import {createDashboardStore} from './registration-directory.mjs';
import {fictionalContact, sampleProfiles, samples} from './registration-samples.mjs';
import {earliest, latest, minimums} from './dashboard-model.mjs';

// These are explicit fixture identities. Never join people by submitted names.
const profileIds = new Map([['adult-1', 'p1'], ['adult-3', 'p2'], ['adult-5', 'p3']]);
const returningExamples = new Map([['adult-2', 'alex@example.com'], ['adult-4', 'riley.stone@example.com']]);
export const examples = [
  samples[0],
  {label: 'New guest', firstName: 'Emery', lastName: 'Walsh', email: 'emery@example.org', phone: '615-555-0142'},
  ...samples.slice(1).map(sample => sample.email === 'alex@example.com' ? {...sample, label: 'Returning guest'} : sample),
];

function directoryFor(people) {
  const profiles = sampleProfiles();
  for (const {id, name} of people) {
    if (profileIds.has(id)) continue;
    const [firstName, lastName] = name.split(' ');
    const example = returningExamples.has(id) && fictionalContact(samples.find(s => s.email === returningExamples.get(id)));
    profiles.push({id, firstName, lastName, status: 'active', child: false,
      emails: [example ? example.email : firstName.toLowerCase() + '.' + lastName.toLowerCase() + '@example.org'],
      phones: example ? [example.phone] : []});
  }
  return profiles;
}

export const fullName = person => person.firstName + ' ' + person.lastName;
export const needsMatch = row => row.status === 'review' || row.status === 'pending';
export const needsAction = row => needsMatch(row) || row.updates.length > 0;

const contactFields = ['firstName', 'lastName', 'email', 'phone'];
const channels = ['email', 'phone'];
const validDate = date => typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && date >= earliest &&
  date <= latest && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
const validStart = (start, minutes) => Number.isInteger(start) && start >= 0 && start % 5 === 0 && start + minutes < 1440;
const admission = id => typeof id === 'string' && /^R-\d{3}$/.test(id) ? Number(id.slice(2)) : 0;
const time = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 400 && !/[@\r\n]/.test(value);
const hasFields = (value, required, optional = []) => value !== null && typeof value === 'object' &&
  Object.getPrototypeOf(value) === Object.prototype && required.every(key => Object.hasOwn(value, key)) &&
  Reflect.ownKeys(value).every(key => required.includes(key) || optional.includes(key));

function canonicalContact(value) {
  const normalized = fictionalContact(value);
  return normalized && contactFields.every(key => normalized[key] === value[key]);
}

function validProfile(profile, expected) {
  if (!hasFields(profile, ['id', 'firstName', 'lastName', 'emails', 'phones', 'status', 'child'], ['givenName', 'nickname']) ||
      !Array.isArray(profile.emails) || !Array.isArray(profile.phones)) return false;
  const {emails, phones, firstName, lastName, status, child, id} = profile;
  const aliases = ['givenName', 'nickname'];
  if (!expected && (typeof id !== 'string' || !/^p[1-9]\d*$/.test(id) || child !== false || status !== 'active' ||
      !emails.length || !phones.length || aliases.some(key => Object.hasOwn(profile, key)))) return false;
  if (expected && (['id', 'firstName', 'lastName', 'child', ...aliases].some(key => profile[key] !== expected[key]) ||
      aliases.some(key => Object.hasOwn(profile, key) !== Object.hasOwn(expected, key)) ||
      (status !== expected.status && !(expected.status === 'inactive' && child === false && status === 'active')) ||
      expected.emails.some((email, i) => emails[i] !== email) || expected.phones.some((phone, i) => phones[i] !== phone))) return false;
  const email = 'guest@example.com', phone = '6155550100';
  return canonicalContact({firstName, lastName, email, phone}) &&
    new Set(emails).size === emails.length && new Set(phones).size === phones.length &&
    Array.from(emails).every(value => canonicalContact({firstName, lastName, email:value, phone})) &&
    Array.from(phones).every(value => canonicalContact({firstName, lastName, email, phone:value}));
}

function validRow(row, profiles) {
  if (!hasFields(row, ['id', 'createdAt', 'contact', 'email', 'sms', 'noticeVersion', 'status', 'personId', 'candidates',
    'updates', 'reason', 'minutes', 'qualified', 'visits', 'devices'], ['reactivated']) ||
    !time(row.createdAt) || !hasFields(row.contact, contactFields) || !canonicalContact(row.contact) ||
    typeof row.email !== 'boolean' || typeof row.sms !== 'boolean' || row.noticeVersion !== 2 ||
    !['pending', 'review', 'matched', 'new', 'dismissed'].includes(row.status) || !text(row.reason) ||
    !Array.isArray(row.updates) || !Array.isArray(row.candidates)) return false;
  const {status, personId, updates, candidates} = row;
  const linked = status === 'matched' || status === 'new';
  const devices = status === 'dismissed' ? 0 : 1;
  const person = profiles.get(personId);
  return (linked ? person?.child === false && person.status === 'active' : personId === null) &&
    (!Object.hasOwn(row, 'reactivated') || (typeof row.reactivated === 'boolean' && (!row.reactivated || status === 'matched'))) &&
    row.devices === devices && row.visits === devices && row.minutes === 0 && row.qualified === false &&
    new Set(updates).size === updates.length && Array.from(updates).every(field => status === 'matched' &&
      channels.includes(field) && !person[field + 's'].includes(row.contact[field])) &&
    (status !== 'new' || channels.every(field => person[field + 's'].includes(row.contact[field]))) &&
    (status !== 'dismissed' || !candidates.length) &&
    new Set(Array.from(candidates, candidate => candidate?.id)).size === candidates.length &&
    Array.from(candidates).every(candidate => hasFields(candidate, ['id', 'name', 'email', 'phone', 'hint']) &&
      profiles.has(candidate.id) && ['name', ...channels].every(key => typeof candidate[key] === 'boolean') && text(candidate.hint));
}

const withdrawn = 'Device withdrawn. Local visit data cleared.';

function restore(saved, initialProfiles) {
  const invalid = () => {throw Error('Invalid saved fictional registrations.');};
  if (!hasFields(saved, ['directory', 'sessions']) || !Array.isArray(saved.sessions)) invalid();
  const {directory, sessions} = saved;
  if (!hasFields(directory, ['profiles', 'rows', 'history', 'revision', 'online', 'sequence'])) invalid();
  const {profiles, rows, history, revision, online, sequence} = directory;
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 250 || !time(revision) || typeof online !== 'boolean' ||
      !Array.isArray(history) || history.length !== revision || !Array.isArray(profiles) || !Array.isArray(rows) ||
      profiles.length < initialProfiles.length || profiles.length > initialProfiles.length + sequence ||
      rows.length > sequence || sessions.length !== rows.length) invalid();

  const people = new Map();
  for (const [index, profile] of profiles.entries()) {
    if (!validProfile(profile, initialProfiles[index]) || people.has(profile.id)) invalid();
    people.set(profile.id, profile);
  }
  const rowsById = new Map();
  let previous = sequence + 1;
  for (const row of rows) {
    const number = admission(row?.id);
    if (!number || number >= previous || !validRow(row, people) || (online && row.status === 'pending')) invalid();
    previous = number;
    rowsById.set(row.id, row);
  }
  const restoredSessions = new Map();
  for (const session of sessions) {
    if (!hasFields(session, ['id', 'device', 'date', 'start', 'minutes']) || !rowsById.has(session.id) ||
      restoredSessions.has(session.id) || session.device !== 'registration-' + admission(session.id) || !validDate(session.date) ||
      !minimums.includes(session.minutes) || !validStart(session.start, session.minutes)) invalid();
    const {id, ...visit} = session;
    restoredSessions.set(id, visit);
  }

  // Walk activity forwards to verify all admissions and withdrawals, including
  // IDs whose contact and visit data were already cleared.
  let directoryOnline = true, latestAdmission = 0;
  const activity = new Map();
  for (let i = history.length - 1; i >= 0; i--) {
    const event = history[i];
    if (!hasFields(event, ['at', 'registrationId', 'action']) || !time(event.at) || !text(event.action)) invalid();
    const {registrationId:id, action} = event;
    if (id === null) {
      if (action !== (directoryOnline ? 'Fictional directory paused.' : 'Fictional directory restored.')) invalid();
      directoryOnline = !directoryOnline;
      continue;
    }
    const number = admission(id);
    if (!number || number > sequence || activity.get(id) === withdrawn) invalid();
    if (!activity.has(id) && (number !== ++latestAdmission || action === withdrawn)) invalid();
    activity.set(id, action);
  }
  if (latestAdmission !== sequence || directoryOnline !== online ||
      Array.from(activity).some(([id, action]) => (action !== withdrawn) !== rowsById.has(id))) invalid();
  return restoredSessions;
}

// Staff actions operate on the shared fictional directory. Simulated visits
// belong to registrations, so correcting a link never moves an older visit.
export function registrationPreview(base, saved) {
  const initialProfiles = directoryFor(base.people);
  const sessions = saved === undefined ? new Map() : restore(saved, initialProfiles);
  const devicesByRegistration = new Map(Array.from(sessions, ([id, visit]) => [id, visit.device]));
  const store = createDashboardStore({initialProfiles, savedDirectory:saved?.directory, devicesByRegistration});
  let serial = saved?.directory.sequence ?? 0;
  function register({contact, adult, choices, minutes}, date, start = 600) {
    if (adult !== true || !fictionalContact(contact) || choices?.visits !== true ||
        typeof choices.email !== 'boolean' || typeof choices.sms !== 'boolean') {
      throw Error('Use fictional contact details and confirm the device and attendance agreement.');
    }
    if (!minimums.includes(minutes) || !validDate(date) || !validStart(start, minutes)) {
      throw Error('Choose a simulated visit in the sample period.');
    }
    if (!store.available()) throw Error('Reset saved dashboard data to start another preview.');
    const device = 'registration-' + (serial + 1);
    const id = store.register({device, contact, choices});
    serial++;
    sessions.set(id, {device, date, start, minutes});
    return id;
  }

  // Additional fictional phones on already observed dates keep the original
  // dashboard totals intact. The other four visits start out unresolved.
  if (saved === undefined) for (const [email, date, start, minutes] of [
    ['alex@example.com', '2026-12-09', 1110, 60],
    ['sam@example.com', '2026-12-09', 735, 30],
    ['riley.stone@example.com', latest, 585, 30],
    ['jordan.new@example.com', latest, 500, 30],
    ['morgan@example.com', latest, 535, 15],
    ['devon.new@example.com', latest, 550, 30],
    ['jordan@example.com', latest, 575, 20],
    ['family@example.com', latest, 605, 45],
  ]) {
    const contact = samples.find(s => s.email === email && (email !== 'jordan@example.com' || s.firstName === 'Blair'));
    register({contact, minutes, adult: true, choices: {visits: true, email: false, sms: false}}, date, start);
  }

  function snapshot() {
    const state = store.snapshot();
    const people = new Map(base.people.map(person => {
      const id = profileIds.get(person.id) ?? person.id;
      return [id, {...person, id, devices: [...person.devices]}];
    }));
    const profiles = new Map(state.profiles.map(p => [p.id, p]));
    const visits = base.visits.map(visit => ({...visit}));
    const registrations = state.registrations.map(row => {
      const visit = sessions.get(row.id);
      const linked = row.personId && ['matched', 'new'].includes(row.status);
      if (linked) {
        if (!people.has(row.personId)) {
          people.set(row.personId, {id: row.personId, name: fullName(profiles.get(row.personId)), devices: []});
        }
        people.get(row.personId).devices.push(visit.device);
        visits.push({...visit});
      }
      const {minutes, qualified, ...registration} = row;
      return {...registration, visit: {...visit}};
    });
    return {...state, profiles, registrations, attendance: {people: [...people.values()], visits}};
  }

  function withdraw(id, revision) {
    if (revision !== store.snapshot().revision || !sessions.has(id)) return {error: 'Review the current registration first.'};
    store.withdraw(sessions.get(id).device);
    sessions.delete(id);
    return {};
  }
  function saveState() {
    return {directory:store.saveState(), sessions:Array.from(sessions, ([id, visit]) => ({id,...visit}))};
  }

  return {register, snapshot, change: store.change, withdraw, saveState};
}
