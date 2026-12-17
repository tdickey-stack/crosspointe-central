'use strict';

const $ = selector => document.querySelector(selector);
const modal = $('#confirm');
const stamp = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const attendanceDay = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
});
const statusLabels = {
  matched: 'Matched', new: 'Profile created', review: 'Needs review',
  pending: 'Pending processing', dismissed: 'Dismissed',
};
const contactLabels = {email: 'Email', phone: 'Phone'};
const phoneText = value => value?.replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');
const offlineActions = new Set(['directory', 'minimum', 'reset', 'disconnect', 'expire', 'forget']);
const simulatedActions = new Set(['directory', 'disconnect', 'expire']);
const connectionStatuses = {
  connected: {
    label: 'Connected', tone: 'good',
    preview: 'Disconnect the phone to test a return. A pass lasts 60 simulated minutes.',
    home: 'The Wi-Fi controller confirmed this phone is connected.',
  },
  away: {
    label: 'Away',
    preview: 'In the same browser, choose Reconnect in the guest preview. A new private address requires registration.',
    home: 'Rejoin the test Wi-Fi on the same phone to check for a return.',
  },
  expired: {
    label: 'Pass expired', tone: 'warn',
    preview: 'In the same browser, choose Reconnect in the guest preview for a fresh pass. A new private address requires registration.',
    home: 'Rejoin the test Wi-Fi on the same phone to check recognition for a fresh pass.',
  },
  forgotten: {
    label: 'Forgotten',
    preview: 'This phone must register again to connect.',
    home: 'This phone needs a fresh fictional registration for future recognition.',
  },
  unknown: {
    label: 'Connection unconfirmed', tone: 'warn',
    preview: 'Refresh to check this phone’s status.',
    home: 'Attendance is paused until the Wi-Fi controller confirms the connection.',
  },
};

let session, expiryTimer, state, pending;
let refreshController;
let changing = false;
let signingOut = false;
let view = 'review';
let selectedId;
let comparedId;
let profiles = new Map();
const rendered = new WeakMap();
const isHomeReturns = () => state?.saved === true && state.homeReturns === true;
const isAccelerated = () => isHomeReturns() && state.accelerated === true;
const attendanceUnit = () => isAccelerated() ? 'test minutes' : isHomeReturns() ? 'minutes' : 'simulated minutes';

function element(tag, className = '', value) {
  const node = document.createElement(tag);
  node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function group(tag, className, ...children) {
  const node = element(tag, className);
  node.append(...children);
  return node;
}

function button(label, onClick, {variant = 'text', key, disabled = false} = {}) {
  const node = element('button', variant, label);
  node.type = 'button';
  node.disabled = disabled;
  if (key) node.dataset.focus = key;
  node.addEventListener('click', onClick);
  return node;
}

function update(selector, data, render) {
  const node = $(selector);
  const key = JSON.stringify(data);
  if (rendered.get(node) === key) return;
  rendered.set(node, key);
  node.replaceChildren(...render());
}

function field(label, value) {
  return group('div', '', element('dt', '', label), element('dd', '', value || '—'));
}

const name = profile => [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'Unnamed guest';
const badge = (value, tone = '') => element('span', ('badge ' + tone).trim(), value);
const needsReview = entry => entry.status === 'review' || entry.status === 'pending';
const hasUpdates = entry => entry.updates.length > 0;
const linkable = profile => profile.status === 'active' && !profile.child;
const matchingProfiles = entry => entry.candidates.map(candidate => ({candidate, profile: profiles.get(candidate.id)}))
  .filter(entry => entry.profile);
const statusTone = status => ({matched: 'good', new: 'good', review: 'warn', pending: 'warn'})[status];
const registrationBadge = entry => badge(entry.reactivated ? 'Reactivated' : statusLabels[entry.status], statusTone(entry.status));

function notice(message = '', error = false) {
  const node = $('#feedback');
  node.classList.toggle('error', error);
  node.hidden = !message;
  node.textContent = message;
}

function lock(message = '') {
  clearTimeout(expiryTimer);
  cancelRefresh();
  session = state = pending = selectedId = comparedId = undefined;
  profiles.clear();
  changing = signingOut = false;
  view = 'review';
  modal.close();
  $('#preview-tag').textContent = 'Fictional preview';
  $('#login').hidden = false;
  $('#workspace').hidden = $('#logout').hidden = true;
  $('#logout').disabled = $('#apply').disabled = $('#cancel').disabled = $('#refresh').disabled = false;
  $('#login-error').textContent = message;
  $('#code').value = '';
  $('#profile-query').value = '';
  delete $('#attendance-minimum').dataset.applied;
  for (const selector of ['#queue', '#registration-summary', '#visit-stats', '#connection-stats',
    '#connection-actions', '#registration-fields', '#profile-results', '#registration-actions', '#history']) {
    const node = $(selector);
    rendered.delete(node);
    node.replaceChildren();
  }
  notice();
  $('#code').focus();
}

async function request(path, body, authorization = session, signal) {
  const headers = {};
  if (authorization) headers.Authorization = 'Bearer ' + authorization;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/admin/' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const error = new Error(data.error || 'The preview server could not complete that request.');
  error.status = response.status;
  throw error;
}

function setState(next) {
  state = next;
  profiles = new Map(next.profiles.map(profile => [profile.id, profile]));
  render();
}

$('#sign-in').addEventListener('submit', async event => {
  event.preventDefault();
  const submit = $('#sign-in button');
  submit.disabled = true;
  $('#login-error').textContent = '';
  try {
    const result = await request('login', {code: $('#code').value});
    session = result.session;
    $('#code').value = '';
    const next = await request('state');
    expiryTimer = setTimeout(() => lock('Session expired. Sign in again.'), Math.max(0, result.expires - Date.now()));
    $('#login').hidden = true;
    $('#workspace').hidden = $('#logout').hidden = false;
    setState(next);
    $('#workspace-title').tabIndex = -1;
    $('#workspace-title').focus();
  } catch (error) {
    lock(error.message);
  } finally {
    submit.disabled = false;
  }
});

$('#logout').addEventListener('click', async () => {
  const sid = session;
  cancelRefresh();
  signingOut = $('#logout').disabled = true;
  try {
    await request('logout', {});
    if (session === sid) lock();
  } catch (error) {
    if (session === sid) lock(error.status === 401 ? '' : 'Signed out here. The server could not confirm sign-out.');
  }
});

function cancelRefresh() {
  refreshController?.abort();
  refreshController = undefined;
}

async function refresh({manual = false, conflict = false} = {}) {
  if (!session || !state || (changing && !conflict) || signingOut || modal.open || (refreshController && !manual)) return;
  cancelRefresh();
  const sid = session;
  const controller = new AbortController();
  refreshController = controller;
  try {
    const next = await request('state', undefined, sid, controller.signal);
    if (sid !== session || controller.signal.aborted) return;
    if (next.revision >= state.revision) setState(next);
    if (manual) notice('Registrations refreshed.');
  } catch (error) {
    if (sid !== session || controller.signal.aborted) return;
    if (error.status === 401) lock('Session expired. Sign in again.');
    else if (manual) notice(error.message, true);
  } finally {
    if (refreshController === controller) refreshController = undefined;
  }
}

$('#refresh').addEventListener('click', () => refresh({manual: true}));
setInterval(() => {
  if (!document.hidden) refresh();
}, 5000);

function confirmChange(change, title, impact, label, success) {
  if (changing || modal.open || (!state.online && !offlineActions.has(change.action))) return;
  if (isHomeReturns() && simulatedActions.has(change.action)) return;
  cancelRefresh();
  pending = {change: {...change, revision: state.revision}, success};
  $('#confirm-title').textContent = title;
  $('#confirm-impact').textContent = impact;
  $('#apply').textContent = label;
  modal.showModal();
}

$('#cancel').addEventListener('click', () => modal.close());
modal.addEventListener('cancel', event => {
  if (changing) event.preventDefault();
});
$('#apply').addEventListener('click', async () => {
  if (!pending || changing) return;
  const {change, success} = pending;
  const sid = session;
  changing = $('#apply').disabled = $('#cancel').disabled = true;
  try {
    const next = await request('change', change);
    if (sid !== session) return;
    modal.close();
    if (change.action === 'reset') delete $('#attendance-minimum').dataset.applied;
    setState(next);
    notice(success);
    if (change.action === 'minimum') $('#attendance-minimum').focus({preventScroll: true});
    else if (document.activeElement === document.body) ($('#selected-title') || $('#queue-title')).focus({preventScroll: true});
  } catch (error) {
    if (sid !== session) return;
    modal.close();
    if (error.status === 401) lock('Session expired. Sign in again.');
    else if (error.status === 409 || /stale|preview changed|changed since|revision/i.test(error.message)) {
      notice('The preview changed while you were reviewing it. Check the refreshed details before trying again.', true);
      await refresh({conflict: true});
    } else {
      notice(error.message, true);
    }
  } finally {
    if (sid === session) {
      changing = $('#apply').disabled = $('#cancel').disabled = false;
      pending = undefined;
    }
  }
});

$('#directory-toggle').addEventListener('click', () => {
  const online = !state.online;
  const label = online ? 'Resume directory' : 'Simulate outage';
  confirmChange({action: 'directory', online}, label + '?',
    online ? 'Pending registrations will automatically retry against the fictional directory.' :
      'New registrations will wait for processing. Profile links, creation, and contact updates will pause.',
    label, online ? 'Directory resumed. Pending registrations were retried.' : 'Directory outage simulated.');
});

$('#attendance-minimum').addEventListener('change', event => {
  $('#apply-minimum').disabled = event.target.value === event.target.dataset.applied;
});

$('#attendance-settings').addEventListener('submit', event => {
  event.preventDefault();
  const minutes = Number($('#attendance-minimum').value);
  if (state?.saved !== true || minutes === state.minimumMinutes) return;
  const unit = attendanceUnit();
  confirmChange({action: 'minimum', minutes}, 'Change the attendance minimum?',
    'Recalculate attendance using ' + minutes + ' uninterrupted ' + unit + '.',
    'Change minimum', 'Attendance minimum updated to ' + minutes + ' ' + unit + '.');
});

$('#reset-preview').addEventListener('click', () => {
  if (state?.saved !== true) return;
  if (isHomeReturns()) {
    confirmChange({action: 'reset'}, 'Reset the supervised home test?',
      'Permanently clear this test’s fictional registrations, phone recognition, and attendance history. Existing Wi-Fi passes continue until they expire.',
      'Reset home test', 'Saved home test data cleared.');
    return;
  }
  confirmChange({action: 'reset'}, 'Reset saved preview?',
    'Permanently clear saved fictional registrations, device links, visit history, and directory changes.',
    'Reset saved preview', 'Saved preview reset.');
});

function setView(next, id) {
  view = next;
  select(id, false);
}

for (const item of document.querySelectorAll('[data-view]')) {
  item.addEventListener('click', () => {
    if (view !== item.dataset.view) setView(item.dataset.view);
  });
}

function select(id, moveFocus = true) {
  selectedId = id;
  comparedId = undefined;
  $('#profile-query').value = '';
  notice();
  render();
  if (moveFocus && matchMedia('(max-width: 780px)').matches) $('#selected-title')?.focus();
}

function renderDirectory() {
  const home = isHomeReturns();
  $('#confirmed').textContent = state.totals.confirmed;
  $('#unresolved').textContent = state.totals.unresolved;
  $('#directory-status').className = state.online ? 'badge good' : 'badge warn';
  $('#directory-status').textContent = state.online ? 'Online' : 'Offline';
  $('#directory-toggle').hidden = home;
  $('#directory-toggle').textContent = state.online ? 'Simulate outage' : 'Resume directory';
  $('#directory-note').textContent = state.online ? 'Matching and profile changes are available.' :
    home ? 'Fictional profile processing is unavailable.' : 'Processing retries when the directory resumes.';
  $('.guest-link').hidden = home || state.guestUrl === null;
  $('#attendance-note').textContent = state.saved === true ?
    state.minimumMinutes + ' uninterrupted ' + attendanceUnit() +
      (home ? ' confirmed by the controller' : '') + ' qualify for attendance.' :
    state.guestUrl === null ? '20 minutes qualify for attendance.' :
      '20 simulated minutes qualify for attendance. Each second represents one minute.';
}

function renderSavedPreview() {
  const saved = state.saved === true;
  const home = isHomeReturns();
  const accelerated = isAccelerated();
  $('#preview-tag').textContent = home ? 'Home test' : 'Fictional preview';
  $('#saved-preview').hidden = !saved;
  $('#confirmed-caption').textContent = saved ? 'Unique profiles qualified today' : 'Unique profiles with a qualifying visit';
  $('#unresolved-caption').textContent = saved ? 'Today’s qualifying registrations awaiting a profile' : 'Qualifying registrations awaiting a profile';
  if (!saved) return;
  $('#saved-title').textContent = accelerated ? 'Accelerated Hogwarts test' : home ? 'Hogwarts home test' : 'Saved preview';
  $('#saved-description').textContent = accelerated ?
    'Central Connect checks UniFi every 6 seconds. Wi-Fi passes last 5 real minutes. Attendance runs at 10× speed.' :
    home ? 'Central Connect checks UniFi every minute. A restart or missed check resets the current connection timer.' :
      'Fictional visits are saved locally. Each second represents one simulated minute.';
  $('#reset-preview').textContent = home ? 'Reset home test' : 'Reset saved preview';
  const day = $('#preview-day');
  day.dateTime = state.day;
  day.textContent = attendanceDay.format(new Date(state.day));
  const minimum = $('#attendance-minimum');
  for (const option of minimum.options) {
    const label = option.value + (accelerated ? ' test minutes' : ' minutes');
    if (option.textContent !== label) option.textContent = label;
  }
  const applied = String(state.minimumMinutes);
  if (minimum.dataset.applied !== applied) {
    minimum.value = applied;
    minimum.dataset.applied = applied;
  }
  $('#apply-minimum').disabled = minimum.value === applied;
}

function render() {
  const focusKey = document.activeElement?.dataset.focus;
  const needs = state.registrations.filter(needsReview);
  const updates = state.registrations.filter(hasUpdates);
  $('#review-count').textContent = needs.length;
  $('#updates-count').textContent = updates.length;
  renderDirectory();
  renderSavedPreview();
  for (const item of document.querySelectorAll('[data-view]')) {
    if (item.dataset.view === view) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  $('#registration-view').hidden = view === 'history';
  $('#history-view').hidden = view !== 'history';
  if (view === 'history') {
    renderHistory();
  } else {
    const entries = view === 'review' ? needs : view === 'updates' ? updates : state.registrations;
    const selected = entries.find(entry => entry.id === selectedId) || entries[0];
    if (selected?.id !== selectedId) {
      selectedId = selected?.id;
      comparedId = undefined;
      $('#profile-query').value = '';
    }
    renderQueue(entries);
    renderRecord(selected);
  }
  if (focusKey && document.activeElement === document.body) {
    const target = [...document.querySelectorAll('[data-focus]')].find(node => node.dataset.focus === focusKey);
    (target?.disabled ? $('#selected-title') : target || $('#queue-title'))?.focus({preventScroll: true});
  }
}

function renderQueue(entries) {
  const [title, subtitle] = {
    review: ['Review queue', 'Ambiguous matches and pending processing'],
    updates: ['Suggested changes', 'New contact details awaiting approval'],
    all: ['Registrations', 'Newest submissions first'],
  }[view];
  $('#queue-title').textContent = title;
  $('#queue-subtitle').textContent = subtitle;
  const rows = entries.map(({id, contact, status, reactivated, createdAt, updates}) =>
    ({id, guest: name(contact), status, reactivated, createdAt, updates, selected: selectedId === id}));
  const scroll = $('#queue .queue-list')?.scrollTop;
  update('#queue', {view, rows, hasRegistrations: state.registrations.length > 0, hasGuest: state.guestUrl !== null}, () => {
    if (!rows.length) {
      const empty = view === 'updates' ? 'No contact updates to review.' :
        view === 'review' ? 'No registrations need review.' : 'No registrations yet.';
      const content = group('div', 'queue-empty', element('p', '', empty));
      if (view !== 'all' && state.registrations.length) content.append(button('See all registrations', () => setView('all')));
      else if (!state.registrations.length) {
        content.append(element('p', 'small queue-hint', state.guestUrl === null ?
          'Submit a fictional registration to get started.' : 'Open the guest preview to submit a fictional registration.'));
      }
      return [content];
    }
    const list = element('ul', 'queue-list');
    for (const row of rows) {
      const item = button('', () => select(row.id), {variant: 'queue-item', key: 'queue:' + row.id});
      if (row.selected) item.setAttribute('aria-current', 'true');
      const detail = view === 'updates' ? row.updates.map(key => contactLabels[key]).join(' and ') : stamp.format(row.createdAt);
      item.append(group('span', '', element('span', 'queue-item-name', row.guest), element('span', 'small', detail)),
        registrationBadge(row));
      list.append(group('li', '', item));
    }
    return [list];
  });
  if (scroll !== undefined && $('#queue .queue-list')) $('#queue .queue-list').scrollTop = scroll;
}

function comparison(entry, profile) {
  const submitted = entry.contact;
  const cards = [group('div', '', element('h4', '', 'Guest submission'), group('dl', 'profile-grid',
    field('Name', name(submitted)), field('Email', submitted.email), field('Phone', phoneText(submitted.phone))))];
  if (profile) {
    const details = group('dl', 'profile-grid', field('Name', name(profile)),
      field('Email', profile.emails.join(' · ')), field('Phone', profile.phones.map(phoneText).join(' · ')));
    if (profile.givenName) details.append(field('Given name', profile.givenName));
    if (profile.nickname) details.append(field('Nickname', profile.nickname));
    if (!linkable(profile) || entry.reactivated)
      details.append(field('Profile status', profile.child ? 'Child profile' : profile.status === 'inactive' ? 'Inactive' : 'Active'));
    cards.push(group('div', '', element('h4', '', entry.personId ? 'Linked profile' : 'Directory profile'), details));
  }
  const heading = element('h3', '', profile ? 'Compare contact details' : 'Submitted contact details');
  heading.id = 'compare-title';
  heading.tabIndex = -1;
  const section = group('section', 'detail-section', heading, group('div', 'comparison', ...cards));
  if (profile && entry.status === 'review') {
    const guest = name(submitted);
    const match = name(profile);
    const restore = profile.status === 'inactive' && profile.child === false;
    const introduction = restore ? 'Make ' + match + ' active in the fictional directory and link this visit from ' + guest :
      'Connect ' + guest + '’s visit to ' + match;
    const link = button(restore ? 'Reactivate and link ' + match : 'Link to ' + match, () => confirmChange(
      {action: restore ? 'reactivate' : 'link', id: entry.id, personId: profile.id},
      restore ? 'Reactivate this profile?' : 'Link this registration?',
      introduction + '. Any new email or phone will be queued for separate approval.',
      restore ? 'Reactivate and link' : 'Link registration',
      restore ? match + ' reactivated and linked.' : 'Registration linked to ' + match + '.'),
    {variant: 'primary link-profile', key: 'link:' + profile.id, disabled: !state.online || (!restore && !linkable(profile))});
    section.append(group('div', 'actions review-actions', link));
  }
  return section;
}

function compare(id) {
  comparedId = id;
  render();
  $('#compare-title')?.focus();
}

function candidateRow(profile, detail, key, current) {
  const heading = group('div', '', element('strong', '', name(profile)));
  if (detail) heading.append(element('p', 'small', detail));
  const selected = current === profile.id;
  const action = button(selected ? 'Comparing' : 'Compare', () => compare(profile.id),
    {variant: 'outline', key: key + profile.id, disabled: selected});
  if (!selected) action.setAttribute('aria-label', 'Compare with ' + name(profile));
  return group('li', 'candidate', heading, action);
}

function rankedCandidates(matched, current) {
  const section = group('section', 'detail-section', element('h3', '', 'Suggested matches'));
  const list = element('ul', 'candidate-list');
  for (const {candidate, profile} of matched) {
    const evidence = ['name', 'email', 'phone'].filter(field => candidate[field]);
    const detail = candidate.hint || (evidence.length ? 'Matches ' + evidence.join(', ') : '');
    list.append(candidateRow(profile, detail, 'candidate:', current));
  }
  if (matched.length) section.append(list);
  else section.append(element('p', '', 'The directory found no suggested matches.'));
  return section;
}

function contactUpdates(entry) {
  const section = group('section', 'detail-section', element('h3', '', 'Suggested contact updates'),
    element('p', '', 'Approve each new contact detail to add it to the linked profile.'));
  const rows = element('div', 'update-list');
  for (const field of entry.updates) {
    const label = contactLabels[field];
    const lower = label.toLowerCase();
    const current = field === 'phone' ? phoneText(entry.contact.phone) : entry.contact.email;
    const owners = state.profiles.filter(person => person.id !== entry.personId &&
      person[field + 's'].includes(entry.contact[field])).map(name);
    const warning = owners.length ? 'Already listed on ' + owners.join(', ') + '.' : '';
    const approve = button('Approve', () => confirmChange({action: 'approve', id: entry.id, field},
      'Approve this ' + lower + '?', 'Add ' + current + ' to the linked profile and keep its existing contact details. ' + warning,
      'Approve ' + lower, label + ' approved.'),
    {variant: 'primary', key: 'approve:' + field, disabled: !state.online});
    const decline = button('Decline', () => confirmChange({action: 'decline', id: entry.id, field},
      'Decline this ' + lower + '?', 'Remove ' + current + ' from the contact update queue.',
      'Decline ' + lower, label + ' declined.'),
    {variant: 'outline', key: 'decline:' + field, disabled: !state.online});
    approve.setAttribute('aria-label', 'Approve ' + lower);
    decline.setAttribute('aria-label', 'Decline ' + lower);
    const details = group('div', '', element('strong', '', label), element('p', 'small', current));
    if (warning) details.append(element('p', 'small', warning));
    rows.append(group('div', 'update-row', details,
      group('div', 'actions', decline, approve)));
  }
  section.append(rows);
  return section;
}

function renderConnection(id, connection) {
  $('#device-connection').hidden = !connection;
  if (!connection) return;
  const home = isHomeReturns();
  const accelerated = isAccelerated();
  const {status, currentMinutes, passRemaining, previousDays, returns, lastSeen} = connection;
  const {label, tone = '', preview, home: homeNote} = connectionStatuses[status] ?? connectionStatuses.unknown;
  $('#connection-title').textContent = home ? 'Test phone' : 'Simulated phone';
  $('#connection-status').className = ('badge ' + tone).trim();
  $('#connection-status').textContent = label;
  $('#reconnect-note').textContent = home ? homeNote : preview;
  $('#connection-actions').hidden = status === 'forgotten';
  update('#connection-stats', {currentMinutes, passRemaining, previousDays, returns, lastSeen, home, accelerated}, () => [
    field(home ? 'Current confirmed time' : 'Current connection',
      Number.isFinite(currentMinutes) ? currentMinutes + (accelerated ? ' test min' : ' min') : ''),
    field(home ? 'Estimated pass time left' : 'Pass remaining',
      Number.isFinite(passRemaining) ? passRemaining + (accelerated ? ' real min' : ' min') : ''),
    field('Prior qualifying days', String(previousDays)),
    field('Reconnects', String(returns)),
    field(home ? 'Last seen by controller' : 'Last seen', Number.isFinite(lastSeen) ? stamp.format(lastSeen) : ''),
  ]);
  update('#connection-actions', {id, status, home}, () => {
    const controls = [];
    if (!home && status === 'connected') controls.push(button('Disconnect phone', () => confirmChange(
      {action: 'disconnect', id}, 'Disconnect this simulated phone?',
      'End the current visit. The guest can reconnect in the same browser.',
      'Disconnect phone', 'Simulated phone disconnected.'),
    {variant: 'outline', key: 'connection:disconnect:' + id}));
    if (!home && (status === 'connected' || status === 'away')) controls.push(button('Expire pass', () => confirmChange(
      {action: 'expire', id}, 'Expire this simulated pass?',
      'End the current pass. The guest can reconnect in the same browser for a fresh 60-minute pass.',
      'Expire pass', 'Simulated pass expired.'),
    {variant: 'outline', key: 'connection:expire:' + id}));
    if (status !== 'forgotten') controls.push(button('Forget phone', () => confirmChange(
      {action: 'forget', id}, home ? 'Forget this test phone?' : 'Forget this simulated phone?',
      home ? 'Clear saved recognition for future sign-ins. The existing Wi-Fi pass and recorded visits remain.' :
        'End the pass and remove saved recognition for this phone. Previous visits stay in the preview.',
      'Forget phone', home ? 'Saved phone recognition cleared.' : 'Simulated phone forgotten.'),
    {key: 'connection:forget:' + id}));
    return controls;
  });
}

function renderRecord(entry) {
  $('#record').hidden = !entry;
  $('#no-selection').hidden = Boolean(entry);
  if (!entry) return;
  const {id, createdAt, contact, status, personId, reason, minutes, qualified, visits, devices, email, sms, updates} = entry;
  const matched = matchingProfiles(entry);
  const profile = profiles.get(personId || (status === 'review' ? comparedId || matched[0]?.profile.id : undefined));
  update('#registration-summary', {id, createdAt, contact, status, reason, reactivated: entry.reactivated}, () => {
    const heading = element('h2', '', name(contact));
    heading.id = 'selected-title';
    heading.tabIndex = -1;
    const submitted = element('p', 'small', 'Submitted ' + stamp.format(createdAt));
    return [
      group('div', 'record-heading', group('div', '', heading, submitted), registrationBadge(entry)),
      element('p', '', reason),
    ];
  });
  const saved = state.saved === true;
  const home = isHomeReturns();
  const accelerated = isAccelerated();
  const simulated = state.guestUrl !== null;
  update('#visit-stats', {minutes, qualified, visits, devices, email, sms, saved, home, simulated, accelerated}, () => {
    const contacts = [email && 'Email', sms && 'Text message'].filter(Boolean);
    const duration = simulated && !saved ? minutes + ' / 20 min' : minutes + (accelerated ? ' test min' : ' min');
    const attendance = duration + (qualified ? ' · Qualifies' : '');
    const longest = home ? 'Longest confirmed visit today' : saved ? 'Longest visit today' : 'Longest visit';
    return [field(longest, attendance), field(saved ? 'Connections' : 'Visits', String(visits)),
      field('Devices', String(devices)), field('Contact preferences', contacts.join(', ') || 'None selected')];
  });
  renderConnection(id, saved ? entry.connection : undefined);
  update('#registration-fields', {id, contact, status, personId, profile, matched, updates, revision: state.revision}, () => {
    const fields = [comparison(entry, profile)];
    if (status === 'review') fields.push(rankedCandidates(matched, profile?.id));
    if (updates.length) fields.push(contactUpdates(entry));
    return fields;
  });
  $('#directory-search').hidden = status !== 'review';
  if (status === 'review') renderSearch(profile?.id);
  const creationBlocked = entry.creationBlocked;
  update('#registration-actions', {id, status, contact, creationBlocked, online: state.online}, () => {
    if (personId && ['matched','new'].includes(status)) {
      const reopen = button('Return to review', () => confirmChange({action:'reopen',id},
        'Review this link again?', 'Remove this profile link and its pending suggestions. Keep the visit for review. Profiles, reactivations and approved edits stay in place.',
        'Return to review', 'Profile link removed. The registration is in Needs review.'),
      {variant:'outline',key:'reopen',disabled:!state.online});
      return [group('section','detail-section',reopen)];
    }
    if (status !== 'review') return [];
    const guest = name(contact);
    const create = button('Create new profile', () => confirmChange({action: 'create', id},
      'Create a profile for ' + guest + '?', 'Use the submitted details to create a fictional directory profile and link this visit.',
      'Create profile', 'Fictional profile created for ' + guest + '.'),
    {variant: 'outline', key: 'create', disabled: !state.online || creationBlocked});
    const dismiss = button('Dismiss invalid submission', () => confirmChange({action: 'dismiss', id},
      'Dismiss this registration?', 'Remove this invalid submission from the queue and attendance totals.',
      'Dismiss registration', 'Registration dismissed.'),
    {variant: 'text', key: 'dismiss', disabled: !state.online});
    const instructions = !state.online ? 'Resume the directory to resolve this registration.' :
      creationBlocked ? 'New profile creation is blocked because a profile already matches the name and a contact detail. Review the suggested matches.' :
      'Leave this registration in the queue if you need more information.';
    return [group('section', 'detail-section', element('h3', '', 'Resolve registration'),
      element('p', '', instructions),
      group('div', 'actions review-actions', create, dismiss))];
  });
}

function renderSearch(current) {
  const query = $('#profile-query').value.trim().toLowerCase();
  const terms = query.split(/\s+/);
  const numbers = query.replace(/\D/g, '');
  const phoneQuery = /^[+\d\s().-]+$/.test(query) && numbers.length > 0;
  const hits = query ? state.profiles.filter(profile => {
    const searchable = [name(profile), profile.givenName, profile.nickname, ...profile.emails, ...profile.phones]
      .filter(Boolean).join(' ').toLowerCase();
    return terms.every(term => searchable.includes(term)) ||
      (phoneQuery && profile.phones.some(phone => phone.replace(/\D/g, '').includes(numbers)));
  }) : [];
  const visible = hits.slice(0, 15);
  update('#profile-results', {query, total: hits.length, visible, current, online: state.online}, () => {
    if (!query) return [];
    if (!hits.length) return [element('p', 'small', 'No fictional profiles match this search.')];
    const list = element('ul', 'candidate-list');
    for (const profile of visible) {
      const detail = [profile.emails[0], phoneText(profile.phones[0]),
        profile.child ? 'Child profile' : profile.status === 'inactive' ? 'Inactive profile' : '']
        .filter(Boolean).join(' · ');
      list.append(candidateRow(profile, detail, 'search:', current));
    }
    if (hits.length > visible.length) return [list, element('p', 'small', 'Refine your search to see more profiles.')];
    return [list];
  });
}

$('#profile-query').addEventListener('input', () => {
  const entry = state?.registrations.find(item => item.id === selectedId);
  if (entry?.status === 'review') renderSearch(comparedId || matchingProfiles(entry)[0]?.profile.id);
});

function renderHistory() {
  const registrations = state.registrations;
  const entries = state.history.map(entry => {
    const registration = registrations.find(registration => registration.id === entry.registrationId);
    return {...entry, guest: registration && name(registration.contact)};
  });
  update('#history', entries, () => {
    if (!entries.length) return [element('p', 'empty', 'No activity yet.')];
    const list = element('ol', 'activity-list');
    for (const entry of entries) {
      const summary = group('div', '', element('p', '', entry.action));
      if (entry.guest) {
        summary.append(button(entry.guest, () => {
          setView('all', entry.registrationId);
          $('#selected-title')?.focus();
        }, {key: 'history:' + entry.at + ':' + entry.registrationId}));
      }
      const time = element('time', 'small', stamp.format(entry.at));
      time.dateTime = new Date(entry.at).toISOString();
      list.append(group('li', 'activity-row', summary, time));
    }
    return [list];
  });
}
