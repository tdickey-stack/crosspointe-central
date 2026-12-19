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

// Staff actions operate on the shared fictional directory. Simulated visits
// belong to registrations, so correcting a link never moves an older visit.
export function registrationPreview(base) {
  const store = createDashboardStore({initialProfiles: directoryFor(base.people)});
  const sessions = new Map();
  let serial = 0;
  function register({contact, adult, choices, minutes}, date, start = 600) {
    if (adult !== true || !fictionalContact(contact) || choices?.visits !== true ||
        typeof choices.email !== 'boolean' || typeof choices.sms !== 'boolean') {
      throw Error('Use fictional contact details and confirm the device and attendance agreement.');
    }
    if (!minimums.includes(minutes) || !/^\d{4}-\d\d-\d\d$/.test(date) || date < earliest || date > latest ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      throw Error('Choose a simulated visit in the sample period.');
    }
    if (!store.available()) throw Error('Reload the dashboard to start another preview.');
    const device = 'registration-' + ++serial;
    const id = store.register({device, contact, choices});
    sessions.set(id, {device, date, start, minutes});
    return id;
  }

  // Additional fictional phones on already observed dates keep the original
  // dashboard totals intact. The other four visits start out unresolved.
  for (const [email, date, start, minutes] of [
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
  return {register, snapshot, change: store.change, withdraw};
}
