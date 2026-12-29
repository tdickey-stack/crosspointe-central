import { nameVersion, readVersion, saveDraft } from '../../functions/domino/versions.js';
import { createAnnualStore } from '../annual-planner/persistence.js';
import { createDemoEvents } from '../annual-planner/seed-data.js';

const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
export const preview = local && new URLSearchParams(location.search).get('preview') === '1';
const key = 'central-domino-preview-v1';

function previewApi(body) {
  const years = JSON.parse(localStorage.getItem(key) || '[]');
  if (!body)
    return { years: years.filter((r) => r.published).map(({ year, published }) => ({ year, published })) };
  if (body.action === 'workspace')
    return { years: years.map(({ archive, pins, ...record }) => record), canPublish: true };
  const { year, action, calendar, revision } = body;
  const current = years.find((y) => y.year === year);
  if ((current?.revision || 0) !== revision)
    throw Object.assign(Error('This calendar changed. Refresh and try again.'), { status: 409 });
  const { archive: steps = [], pins = {}, ...previous } = current || { year, revision: 0 };
  const pinned = pins[body.targetRevision];
  if (action === 'version') return { calendar: readVersion(previous, steps, body, pinned) };
  let record;
  let archive;
  if (action === 'nameVersion') {
    const named = nameVersion(previous, steps, body);
    record = previous;
    archive = steps;
    if (named.namedVersions.length) record.namedVersions = named.namedVersions;
    else delete record.namedVersions;
    if (named.calendar) pins[body.targetRevision] = named.calendar;
    else if (body.name === null) delete pins[body.targetRevision];
  } else if (action === 'save' || action === 'restore') {
    ({ record, archive } = saveDraft(previous, steps, body, 'Local preview', pinned));
  } else {
    record = {
      year,
      revision: revision + 1,
      published: action === 'publish' ? calendar : previous.published,
      draft: null,
    };
  }
  localStorage.setItem(
    key,
    JSON.stringify([
      ...years.filter((y) => y.year !== year),
      { ...record, archive, pins: record.namedVersions ? pins : undefined },
    ]),
  );
  return { record };
}

export async function request(user, body) {
  if (preview) return previewApi(body);
  const options = body
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await user.getIdToken()) },
        body: JSON.stringify(body),
      }
    : {};
  const response = await fetch('/api/domino', { ...options, cache: 'no-store' });
  if (response.status === 403 && body?.action === 'workspace') return null;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw Object.assign(Error(result?.error || 'Could not connect to the calendar. Reload to try again.'), {
      status: response.status,
    });
  return result;
}

function script(src) {
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = src;
    tag.onload = resolve;
    tag.onerror = () => reject(Error('Central sign-in is unavailable. Reload to try again.'));
    document.head.append(tag);
  });
}

export async function connect(changeUser) {
  if (preview) return changeUser({ uid: 'preview' });
  await script('/__/firebase/11.10.0/firebase-app-compat.js');
  await script('/__/firebase/11.10.0/firebase-auth-compat.js');
  await script('/__/firebase/init.js');
  const auth = window.firebase.auth();
  if (local) auth.useEmulator('http://' + location.hostname + ':9099');
  auth.onAuthStateChanged(changeUser);
}

export function signIn() {
  return window.firebase.auth().signInWithPopup(new window.firebase.auth.GoogleAuthProvider());
}

let db;
export async function annualEvents(user, year) {
  if (!preview && !db) {
    await script('/__/firebase/11.10.0/firebase-firestore-compat.js');
    db = window.firebase.firestore();
    if (local) db.useEmulator(location.hostname, 8080);
  }
  const store = createAnnualStore({ firestore: db, user, preview });
  let stop;
  try {
    const { events } = await new Promise((resolve, reject) => {
      stop = store.subscribe(resolve, reject);
    });
    return preview && !events.length ? createDemoEvents(year) : events;
  } finally {
    stop?.();
  }
}
