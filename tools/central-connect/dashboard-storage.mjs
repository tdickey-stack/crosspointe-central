// Only the standalone fictional dashboard uses this browser storage. Store the
// directory, registration visits and preferences together. The fixed historical
// visits are regenerated from the same fixture on every launch.
import {registrationPreview} from './dashboard-registration.mjs';
import {earliest, latest, minimums, trailing, weekday} from './dashboard-model.mjs';

const schema = 1;
const defaults = () => ({minimum: 20, range: trailing(12), unit: 'week', cutoff: latest, forgotten: []});
const isDate = value => typeof value === 'string' && value >= earliest && value <= latest &&
  /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

export const issues = {
  invalid: 'The saved dashboard could not be read. You’re seeing the starter data. The existing save has been left untouched.',
  unavailable: 'This browser can’t access local storage. Allow site data and reopen this file to use saving.',
  failed: 'The last change could not be saved and was not applied. Check browser storage space and try again.',
  conflict: 'This dashboard changed in another window. Reload to see the latest saved data before making changes.',
};

export class DashboardSaveError extends Error {}

// Serialize the entire read/check/write, including the first seed, across tabs.
// Browsers without Web Locks still check for stale data before each write.
export async function openBrowserDashboard(base, {locks, ...options}) {
  const exclusive = operation => locks ? locks.request(options.key, operation) : operation();
  const app = await exclusive(() => openDashboard(base, options));
  const writer = method => (...args) => exclusive(() => method(...args));
  return {...app, register: writer(app.register), change: writer(app.change), withdraw: writer(app.withdraw),
    configure: writer(app.configure), reset: writer(app.reset)};
}

function validateSettings(settings, devices) {
  const {minimum, range, unit, cutoff, forgotten} = settings;
  if (!minimums.includes(minimum) || !isDate(range.start) || !isDate(range.end) || range.start > range.end ||
      !['day', 'week', 'month'].includes(unit) || !isDate(cutoff) || weekday(cutoff) !== 6 ||
      !Array.isArray(forgotten) || new Set(forgotten).size !== forgotten.length ||
      !forgotten.every(token => devices.has(token))) throw Error('Invalid dashboard settings');
}

// A synchronous single-key write completes before the UI can report success,
// even if the next action is to close the tab. An unsuccessful write leaves
// both the previous saved value and the rendered directory unchanged.
export function openDashboard(base, {getStorage, key, now = Date.now}) {
  let model;
  let previous;
  let state = {settings: defaults(), savedAt: null, issue: null};
  const listeners = new Set();
  const historical = base.people.flatMap(person => person.devices);
  const knownDevices = saved => new Set([...historical, ...saved.sessions.map(visit => visit.device)]);
  function update(next) {
    state = next;
    for (const listener of listeners) listener();
  }
  function problem(issue) {
    if (state.issue !== issue) update({...state, issue});
    return {error: issues[issue]};
  }
  function checkStorage() {
    if (state.issue === 'unavailable' || state.issue === 'conflict') return problem(state.issue);
    try {
      if (getStorage().getItem(key) !== previous) return problem('conflict');
    } catch {
      return problem('unavailable');
    }
  }

  function commit(candidate, settings, reset = false) {
    if (state.issue === 'invalid' && !reset) return problem('invalid');
    const saved = candidate.saveState();
    const devices = knownDevices(saved);
    // Withdrawal can remove the last reference to a forgotten device.
    settings = {...settings, forgotten: settings.forgotten.filter(device => devices.has(device))};
    validateSettings(settings, devices);
    const savedAt = now();
    const encoded = JSON.stringify({schema, savedAt, settings, saved});
    const conflict = checkStorage();
    if (conflict) return conflict;
    try {
      getStorage().setItem(key, encoded);
    } catch {
      return problem(state.issue === 'invalid' ? 'invalid' : 'failed');
    }
    previous = encoded;
    model = candidate;
    update({settings, savedAt, issue: null});
    return {};
  }

  try {
    previous = getStorage().getItem(key);
  } catch {
    problem('unavailable');
  }
  if (previous != null) {
    try {
      const {schema: version, savedAt, settings, saved} = JSON.parse(previous);
      if (version !== schema || !Number.isSafeInteger(savedAt) || savedAt < 0 ||
          !Number.isFinite(new Date(savedAt).getTime()) || !saved) throw Error('Unsupported dashboard data');
      validateSettings(settings, knownDevices(saved));
      model = registrationPreview(base, saved);
      state = {settings, savedAt, issue: null};
    } catch {
      problem('invalid');
    }
  }
  if (!model) model = registrationPreview(base);
  if (previous === null) commit(model, state.settings);

  function act(operation) {
    if (state.issue && state.issue !== 'failed') return problem(state.issue);
    const draft = registrationPreview(base, model.saveState());
    const result = operation(draft);
    if (result.error) return result;
    const outcome = commit(draft, state.settings);
    return outcome.error ? outcome : result;
  }
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    checkStorage,
    snapshot: () => model.snapshot(),
    register(input, date) {
      const result = act(draft => draft.register(input, date));
      if (result.error) throw new DashboardSaveError(result.error);
      return result;
    },
    change: input => act(draft => draft.change(input)),
    withdraw: (id, revision) => act(draft => draft.withdraw(id, revision)),
    configure: changes => commit(model, {...state.settings, ...changes}),
    reset: () => commit(registrationPreview(base), defaults(), true),
  };
}
