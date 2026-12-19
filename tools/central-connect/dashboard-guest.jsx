import React, {useId, useState} from 'react';
import {Dialog, dateText} from './dashboard-charts.jsx';
import {fictionalContact} from './registration-samples.mjs';
import {minimums} from './dashboard-model.mjs';
import {DashboardSaveError} from './dashboard-storage.mjs';
import './dashboard-guest.css';

const blank = {firstName: '', lastName: '', email: '', phone: ''};
const validExample = {firstName: 'Alex', lastName: 'Rivera', email: 'alex@example.com', phone: '615-555-0103'};
const fields = [
  {name: 'firstName', label: 'First name', type: 'text', limit: 100, error: 'Enter a fictional first name.'},
  {name: 'lastName', label: 'Last name', type: 'text', limit: 100, error: 'Enter a fictional last name.'},
  {name: 'email', label: 'Email address', type: 'email', limit: 254, hint: 'Use example.com, example.org or example.net.', error: 'Enter a reserved example email.'},
  {name: 'phone', label: 'Mobile number (US)', type: 'tel', limit: 35, hint: 'Use a 555-01xx number with a US area code.', error: 'Enter a reserved 555-01xx number.'},
];

function RegistrationFields({examples, onRegister, onConnected, minimum, date}) {
  const id = useId();
  const [example, setExample] = useState('');
  const [contact, setContact] = useState(blank);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  function fill(value) {
    setExample(value);
    setContact(value === '' ? blank : Object.fromEntries(fields.map(({name}) => [name, examples[Number(value)][name]])));
    setErrors({});
  }

  function edit(event) {
    const {name, value} = event.target;
    setContact(previous => ({...previous, [name]: value}));
    setErrors(previous => ({...previous, [name]: undefined, submit: undefined}));
  }

  function clearError(event) {
    const {name} = event.target;
    setErrors(previous => ({...previous, [name]: undefined, submit: undefined}));
  }

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const next = {};
    const normalized = fictionalContact(contact);
    if (!normalized) {
      for (const {name, error} of fields) {
        if (!fictionalContact({...validExample, [name]: contact[name]})) next[name] = error;
      }
    }
    if (!data.has('adult')) next.adult = 'Confirm that you’re at least 18 and this is your own device.';
    if (!data.has('visits')) next.visits = 'Agree to matching and visit tracking to continue.';
    setErrors(next);
    if (Object.keys(next).length) {
      form.elements.namedItem(Object.keys(next)[0])?.focus();
      return;
    }
    try {
      setSaving(true);
      await onRegister({
        contact: normalized,
        choices: {visits: true, email: data.has('emailUpdates'), sms: data.has('sms')},
        adult: true,
        minutes: Number(data.get('minutes')),
      });
      onConnected();
    } catch (error) {
      setSaving(false);
      setErrors({submit: error instanceof DashboardSaveError ? error.message : 'We couldn’t complete this simulation. Please try again.'});
    }
  }

  return <form className="guest-registration" autoComplete="off" noValidate onSubmit={submit}>
    <p className="guest-intro">Use fictional details only. This offline demo saves registrations in this browser and sends no messages.</p>
    <label className="guest-field">Sample guest
      <select value={example} onChange={event => fill(event.target.value)}>
        <option value="">Enter fictional details</option>
        {examples.map((guest, index) => <option key={guest.label} value={index}>
          {guest.firstName} {guest.lastName} · {guest.label}
        </option>)}
      </select>
    </label>
    <div className="guest-grid">
      {fields.map(({name, label, type, limit, hint}) => <div className="guest-field" key={name}>
        <label htmlFor={id + name}>{label}</label>
        <input id={id + name} name={name} value={contact[name]} type={type} maxLength={limit} required
          onChange={edit} aria-invalid={errors[name] ? true : undefined}
          aria-describedby={errors[name] || hint ? id + name + '-message' : undefined}/>
        {(errors[name] || hint) && <small id={id + name + '-message'} role={errors[name] ? 'alert' : undefined}
          className={errors[name] ? 'guest-error' : undefined}>{errors[name] || hint}</small>}
      </div>)}
    </div>
    <div className="guest-grid">
      <div className="guest-field">
        <label htmlFor={id + 'minutes'}>Simulated visit</label>
        <select id={id + 'minutes'} name="minutes" defaultValue={20}>
          {minimums.map(minutes => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
        </select>
        <small>Attendance minimum is {minimum} minutes.</small>
      </div>
      <div className="guest-field">
        <span>Visit date</span>
        <time className="guest-date" dateTime={date}>{dateText(date, true)}</time>
      </div>
    </div>
    <fieldset key={'consent-' + example} className="guest-options">
      <legend>Required to connect</legend>
      <label className="guest-check">
        <input name="adult" type="checkbox" required onChange={clearError}
          aria-invalid={errors.adult ? true : undefined} aria-describedby={errors.adult ? id + 'adult-error' : undefined}/>
        <span>I’m 18 or older and this is my own device.</span>
      </label>
      {errors.adult && <small id={id + 'adult-error'} className="guest-error" role="alert">{errors.adult}</small>}
      <label className="guest-check">
        <input name="visits" type="checkbox" required onChange={clearError}
          aria-invalid={errors.visits ? true : undefined} aria-describedby={errors.visits ? id + 'visits-error' : undefined}/>
        <span>I agree to use my details to find or create a sample profile, link my simulated device to it, and count Wi-Fi connections and return visits as attendance.</span>
      </label>
      {errors.visits && <small id={id + 'visits-error'} className="guest-error" role="alert">{errors.visits}</small>}
    </fieldset>
    <fieldset key={'updates-' + example} className="guest-options">
      <legend>Optional updates</legend>
      <label className="guest-check"><input name="emailUpdates" type="checkbox"/><span>Email me occasional CrossPointe news.</span></label>
      <label className="guest-check"><input name="sms" type="checkbox"/><span>Text me occasional church updates.</span></label>
    </fieldset>
    {errors.submit && <div className="guest-error" role="alert">{errors.submit}</div>}
    <div className="guest-actions"><button className="control primary" type="submit" disabled={saving}>
      {saving ? 'Saving…' : 'Agree and connect'}</button></div>
  </form>;
}

export function GuestForm({examples, onRegister, close, minimum, date}) {
  const [connected, setConnected] = useState(false);
  return <Dialog title="Guest registration" close={close}>
    {connected ? <section className="guest-connected">
      <span className="guest-connected-icon" aria-hidden="true">✓</span>
      <h3>You’re connected</h3>
      <p>Your simulated Wi-Fi connection is complete.</p>
      <div className="guest-actions">
        <button type="button" className="control" onClick={() => setConnected(false)}>Try another guest</button>
        <button type="button" className="control primary" autoFocus onClick={close}>Done</button>
      </div>
    </section> : <RegistrationFields examples={examples} onRegister={onRegister} minimum={minimum} date={date}
      onConnected={() => setConnected(true)}/>}
  </Dialog>;
}
