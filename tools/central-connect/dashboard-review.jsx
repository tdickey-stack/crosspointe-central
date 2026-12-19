import React, {useRef, useState} from 'react';
import {Dialog, Icon, dateText} from './dashboard-charts.jsx';
import {GuestForm} from './dashboard-guest.jsx';
import {examples, fullName, needsMatch} from './dashboard-registration.mjs';
import './dashboard-review.css';

const labels = {review: 'Needs review', updates: 'Contact updates', all: 'All registrations', log: 'Activity'};
const statusText = {review: 'Needs review', pending: 'Pending', matched: 'Matched', new: 'Created', dismissed: 'Dismissed'};
const phone = value => value.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3');
const format = (key, value) => key === 'phone' ? phone(value) : value;
const nameOf = row => fullName(row.contact);
const initials = person => (person.firstName[0] + person.lastName[0]).toUpperCase();
const searchText = p => [fullName(p), p.givenName, p.nickname, p.id, ...p.emails, ...p.phones].join(' ').toLowerCase();
const searchKey = text => /^[\d ()-]+$/.test(text) ? text.replace(/\D/g, '') : text.trim().toLowerCase();

function Status({row}) {
  const code = row.updates.length ? 'updates' : row.status;
  return <span className={'reg-status ' + code}>{code === 'updates' ? 'Contact update' :
    row.reactivated ? 'Reactivated' : statusText[code]}</span>;
}

function Comparison({row, person}) {
  const {contact} = row;
  const evidence = row.candidates.find(c => c.id === person?.id);
  const fields = [
    ['Name', nameOf(row), person && [fullName(person)], evidence?.name],
    ['Email', contact.email, person?.emails, person?.emails.includes(contact.email)],
    ['Phone', phone(contact.phone), person?.phones.map(phone), person?.phones.includes(contact.phone)],
  ];
  return <table className="compare">
    <thead><tr><th>Field</th><th>Guest submitted</th><th>PCO profile</th></tr></thead>
    <tbody>{fields.map(([label, value, values, same]) =>
      <tr key={label}>
        <th scope="row">{label}</th>
        <td>{value}</td>
        <td>{values?.length ? values.map(v => <span key={v}>{v}</span>) : person ? 'Missing' : '—'}
          {person && (same || values?.includes(value)) && <b className="reg-match">✓ Match</b>}
        </td>
      </tr>)}</tbody>
  </table>;
}

function ProfileFinder({profiles, row, selected, choose}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState(false);
  const key = searchKey(query);
  const results = key && Array.from(profiles.values()).filter(p => searchText(p).includes(key)).slice(0, 10);
  return <>
    <div className="line reg-section">
      <h3>{row.candidates.length ? 'Suggested PCO profiles' : 'Find a PCO profile'}</h3>
      <button className="link" onClick={() => setSearch(!search)}><Icon name="search" size={16}/>
        {search ? 'Close search' : 'Search directory'}</button>
    </div>
    {search && <div className="reg-lookup">
      <input className="control" type="search" autoFocus aria-label="Search fictional PCO profiles"
        placeholder="Name, email or phone" value={query} onChange={e => setQuery(e.target.value)}/>
      {key && !results.length && <p>No matching profiles.</p>}
      {key && results.map(p => <button key={p.id} onClick={() => {choose(p.id); setSearch(false); setQuery('');}}>
        <strong>{fullName(p)}</strong> {p.emails[0] || phone(p.phones[0] || '')} · {p.child ? 'Child' : p.status}
      </button>)}
    </div>}
    <div className="candidates">
      {row.candidates.map(c => profiles.get(c.id)).concat(selected && !row.candidates.some(c => c.id === selected.id) ? [selected] : [])
        .map(p => <button key={p.id} aria-pressed={selected?.id === p.id} onClick={() => choose(p.id)}>
          <span>{initials(p)}</span><span><b>{fullName(p)}</b><small>{p.child ? 'Child' : p.status === 'inactive' ? 'Inactive adult' : 'Active adult'}</small></span>
        </button>)}
    </div>
  </>;
}

function ContactDecision({field, row, person, profiles, ask}) {
  const value = row.contact[field];
  const shared = Array.from(profiles.values()).filter(p => p.id !== person.id && p[field + 's'].includes(value));
  const warning = shared.length ? 'Also listed on ' + shared.map(fullName).join(', ') + '.' : '';
  const proposed = format(field, value);
  return <div className="reg-change">
    <div><strong>Proposed {field}</strong><span>{proposed}</span>
      {warning && <p className="reg-warning">{warning}</p>}</div>
    <div className="actions">
      <button className="control" onClick={() => ask({action: 'decline', field}, 'Decline ' + field,
        'Leave ' + fullName(person) + '’s profile unchanged. This visit stays linked.')}>Decline {field}</button>
      <button className="control primary" onClick={() => ask({action: 'approve', field}, 'Approve ' + field,
        'Add ' + proposed + ' to ' + fullName(person) + '’s fictional PCO profile. Existing contact details stay in place. ' + warning)}>
        Approve {field}</button>
    </div>
  </div>;
}

function Detail({row, data, minimum, ask, showPerson, forgotten, back}) {
  const [chosen, choose] = useState(null);
  const reviewing = row.status === 'review' && data.online;
  const person = data.profiles.get(row.personId || (reviewing && (chosen || row.candidates[0]?.id)));
  const candidate = row.candidates.find(c => c.id === person?.id);
  const restore = person?.status === 'inactive';
  const link = restore ? 'Reactivate and link' : 'Link profile';
  const dismissed = row.status === 'dismissed';
  const qualified = row.visit.minutes >= minimum;
  const linked = !!row.personId;
  const name = nameOf(row);
  const attendance = dismissed ? 'Excluded' : !qualified ? 'Below minimum' : linked ? 'Counted' : 'Unresolved';
  const shared = row.candidates.filter(c => c.email || c.phone).map(c => fullName(data.profiles.get(c.id)));
  return <section className="panel reg-detail" aria-label="Registration details">
    <button className="link reg-back" onClick={back}><Icon name="left" size={16}/>Back to list</button>
    <div className="line">
      <div><small>{row.id} · {dateText(row.visit.date, true)}</small><h2>{name}</h2></div>
      <Status row={row}/>
    </div>
    <p className="reg-reason">{row.reason}</p>
    <div className="reg-facts">
      <div><small>Attendance</small><b>{attendance} · {dismissed ? 0 : row.visit.minutes} min</b></div>
      <div><small>Device</small><b>{dismissed ? 'Removed' : forgotten ? 'Forgotten' : linked ? 'Linked' : 'Awaiting match'}</b></div>
      <div><small>Optional updates</small><b>Email {row.email ? 'on' : 'off'} · SMS {row.sms ? 'on' : 'off'}</b></div>
    </div>
    {reviewing && <ProfileFinder profiles={data.profiles} row={row} selected={person} choose={choose}/>}
    {linked && <div className="line reg-section">
      <h3>Linked to {fullName(person)}</h3>
      {qualified && <button className="link" onClick={() => showPerson(person.id)}>View attendance <Icon name="arrow" size={16}/></button>}
    </div>}
    {reviewing && candidate && <p className="reg-hint">{candidate.hint}</p>}
    <Comparison row={row} person={person}/>
    {reviewing && <>
      {person?.child && <p className="reg-warning">Child records cannot be linked or reactivated.</p>}
      {row.creationBlocked && <p className="reg-hint">A matching name and contact prevent duplicate profile creation.</p>}
      <div className="actions reg-resolve">
        {person && !person.child && <button className="control primary" onClick={() => ask({
          action: restore ? 'reactivate' : 'link', personId: person.id,
        }, link, (restore ? 'Reactivate ' + fullName(person) + ' and link' : 'Link') +
          ' this registration and its visit to ' + fullName(person) + '. Review contact changes separately.')}>{link}</button>}
        <button className="control" disabled={row.creationBlocked} onClick={() => ask({action: 'create'}, 'Create profile',
          'Create a distinct fictional PCO adult for ' + name + ' with the submitted contact details and link this visit.' +
          (shared.length ? ' Contact details are shared with ' + shared.join(', ') + '.' : ' Check the suggested records first.'))}>
          Create profile</button>
        <button className="link" onClick={() => ask({action: 'dismiss'}, 'Dismiss registration',
          'Exclude this registration and device from attendance and review. This decision is saved and cannot be undone individually.')}>Dismiss</button>
      </div>
    </>}
    {linked && data.online && row.updates.map(field =>
      <ContactDecision key={field} {...{field, row, person, ask}} profiles={data.profiles}/>)}
    {!dismissed && <div className="reg-more">
      {linked && data.online && <button className="link" onClick={() => ask({action: 'reopen'}, 'Return to review',
        'Unlink this visit and clear its pending contact suggestions. Approved changes and existing profiles stay intact.')}>Return to review</button>}
      <button className="link" onClick={() => ask({action: 'withdraw'}, 'Stop visit counting',
        'Remove this fictional registration, its device and visit. Directory records and past activity stay intact.')}>Stop visit counting</button>
    </div>}
  </section>;
}

function Activity({data, select}) {
  return <section className="panel reg-log">
    <h2>Registration activity</h2>
    <p className="caption">Latest decisions first · Saved in this browser</p>
    {data.history.map(({registrationId, action}, i) => {
      const row = data.registrations.find(r => r.id === registrationId);
      return <div key={data.history.length - i}>
        {row ? <button className="link" onClick={() => select(row.id)}>{row.id} · {nameOf(row)}</button> :
          <b>{registrationId || 'Directory'}</b>}
        <span>{action}</span>
      </div>;
    })}
  </section>;
}

export function Registrations({preview, data, refresh, date, minimum, forgotten, showPerson, initialId, registering, closeForm}) {
  const [view, setView] = useState(initialId ? 'all' : 'review');
  const [selected, setSelected] = useState(initialId);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const created = useRef(null);
  const {registrations, online} = data;
  const groups = {
    review: registrations.filter(needsMatch),
    updates: registrations.filter(r => r.updates.length),
    all: registrations,
  };
  const search = searchKey(query);
  const rows = (groups[view] || []).filter(r => !search || [nameOf(r), r.id, r.contact.email, r.contact.phone,
    r.personId && fullName(data.profiles.get(r.personId))].join(' ').toLowerCase().includes(search));
  const row = rows.find(r => r.id === selected) || rows[0];
  const unresolved = groups.review.filter(r => r.visit.minutes >= minimum).length;
  const counted = new Set(registrations.filter(r => r.personId && r.visit.minutes >= minimum).map(r => r.personId));
  function navigate(tab, id = null) {
    setView(tab);
    setSelected(id);
    setQuery('');
    setNotice('');
    setError('');
    if (window.matchMedia('(max-width: 760px)').matches) window.scrollTo(0, 0);
  }
  function ask(input, title, message) {
    const change = {revision: data.revision, ...input};
    if (input.action !== 'directory') change.id = row.id;
    setPending({change, title, message});
  }
  async function confirm() {
    const {change, title} = pending;
    setPending({...pending, saving: true});
    const result = await (change.action === 'withdraw' ? preview.withdraw(change.id, change.revision) : preview.change(change));
    const next = refresh();
    setPending(null);
    if (result.error) {
      setNotice('');
      return setError(result.error);
    }
    const updated = next.registrations.find(r => r.id === change.id);
    if (change.action === 'directory') {
      navigate(next.online ? 'all' : 'review');
      setNotice(next.online ? 'Directory resumed. Pending registrations have been checked in order.' : 'Directory paused.');
    } else if (!updated) {
      navigate(view);
      setNotice('Registration removed and visit counting stopped.');
    } else {
      navigate(needsMatch(updated) ? 'review' : updated.updates.length ? 'updates' : 'all', updated.id);
      setNotice(title + ' · Saved for ' + nameOf(updated) + '.');
    }
  }
  function finish() {
    closeForm();
    if (created.current) {
      navigate('all', created.current);
      created.current = null;
    }
  }
  const outage = online ? 'Simulate outage' : 'Resume directory';
  return <>
    <div className="reg-tools">
      <div role="group" aria-label="Registration views">
        {Object.entries(labels).map(([key, label]) =>
          <button key={key} onClick={() => navigate(key)} aria-pressed={view === key}>{label}
            {groups[key] && <b>{groups[key].length}</b>}</button>)}
      </div>
      <button className="link" onClick={() => ask({action: 'directory', online: !online}, outage, online ?
        'New registrations will wait for matching. Directory decisions pause until you resume.' :
        'Retry all pending registrations against the fictional PCO directory, oldest first.')}>
        <i className={online ? 'online' : ''}/>{outage}</button>
    </div>
    {!online && <p className="reg-warning">Fictional directory paused. Guests can register now. Matching and staff decisions resume when the directory is available.</p>}
    {notice && <p className="reg-notice" role="status">{notice}</p>}
    {error && <p className="reg-warning" role="alert">{error}</p>}
    {view === 'log' ? <Activity data={data} select={id => navigate('all', id)}/> :
      <div className={'reg-layout' + (selected && row ? ' has-selection' : '')}>
        <section className="panel reg-list" aria-label={labels[view]}>
          <label className="search control"><Icon name="search"/>
            <input type="search" aria-label="Search registrations" placeholder="Search registrations" value={query}
              onChange={e => {setQuery(e.target.value); setSelected(null);}}/></label>
          <div className="reg-items">
            {rows.map(r => <button key={r.id} aria-pressed={row?.id === r.id} onClick={() => {setSelected(r.id); setNotice(''); setError('');}}>
              <span className="reg-initials">{initials(r.contact)}</span>
              <span><b>{nameOf(r)}</b><small>{r.id} · {dateText(r.visit.date)} · {r.status === 'dismissed' ?
                'Dismissed' : r.updates.length ? r.updates.join(' + ') : statusText[r.status]}</small></span>
              <Icon name="right" size={15}/>
            </button>)}
            {!rows.length && <p>{query ? 'No registrations match your search.' : 'You’re caught up.'}</p>}
          </div>
          <div className="reg-summary">
            <strong>Registration attendance</strong>
            <span>Confirmed adults <b>{counted.size}</b></span>
            <span>Unresolved visits <b>{unresolved}</b></span>
            <small>All registration dates · {minimum} min minimum</small>
          </div>
        </section>
        {row ? <Detail key={row.id + '-' + data.revision} {...{row, data, ask, minimum, showPerson}}
          forgotten={forgotten.has(row.visit.device)} back={() => setSelected(null)}/> :
          <section className="panel reg-empty"><h2>{query ? 'No results' : 'Nothing waiting for review'}</h2>
            <p>{query ? 'Try a different name or contact detail.' : 'Check all registrations or try a new fictional guest.'}</p>
            <button className="control" onClick={() => navigate('all')}>All registrations</button></section>}
      </div>}
    {pending && <Dialog title={pending.title + '?'} close={() => setPending(null)}>
      <p>{pending.message}</p>
      <div className="actions"><button className="control" onClick={() => setPending(null)}>Cancel</button>
        <button className="control primary" disabled={pending.saving} onClick={confirm}>{pending.title}</button></div>
    </Dialog>}
    {registering && <GuestForm examples={examples} minimum={minimum} date={date} close={finish}
      onRegister={async input => {
        created.current = await preview.register(input, date);
        refresh();
        return created.current;
      }}/>}
  </>;
}
