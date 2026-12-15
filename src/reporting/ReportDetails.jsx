import React, { useState } from 'react';
import { canMarkSpecial, NOTE_LIMIT } from '../../functions/reporting/report-details.js';
import { formatReportValue } from './history.mjs';
import { reportingSunday, timestamp } from './comparisons.mjs';
import { FIRST_REPORTING_DATE, LAST_REPORTING_DATE } from './weeks.mjs';

export function ReadingNote({ row }) {
  if (!row?.note && !row?.special) return null;
  return (
    <span className="rp-reading-note">
      {row.special && <span className="rp-special-tag">Special service</span>}
      {row.note && <span>{row.note}</span>}
    </span>
  );
}

export function EntryDetails({ metric, row, draft, onChange, busy }) {
  const [open, setOpen] = useState(false);
  if (!onChange) return <ReadingNote row={row} />;
  const note = draft?.note ?? row?.note ?? '';
  const special = draft?.special ?? !!row?.special;
  return (
    <div className="rp-entry-details">
      <div className="rp-detail-actions">
        <button type="button" className="rp-history-action" aria-expanded={open}
          aria-label={`${open ? 'Close note' : note ? 'Edit note' : 'Add note'} for ${metric.name}`}
          onClick={() => setOpen(!open)}>
          {open ? 'Close note' : note ? 'Edit note' : '+ Add note'}
        </button>
        {canMarkSpecial(metric.id) && (
          <label className="rp-check">
            <input type="checkbox" disabled={busy} checked={special} aria-label={`Special service for ${metric.name}`}
              onChange={(event) => onChange({ special: event.target.checked })} />
            Special service
          </label>
        )}
      </div>
      {open ? (
        <label className="rp-note-field">
          Note for {metric.name}
          <textarea autoFocus rows="2" maxLength={NOTE_LIMIT} value={note} disabled={busy}
            placeholder="What would help someone understand this figure?"
            onChange={(event) => onChange({ note: event.target.value })} />
          <small>{!row && !draft?.raw ? 'Enter a value to save this note. Use 0 for a canceled service.' :
            'Visible to staff who can view this figure.'}</small>
        </label>
      ) : <ReadingNote row={{ note }} />}
    </div>
  );
}

const serviceDate = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const serviceTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

export function ServiceList({ services, onEdit, disabled, label = 'Additional special services' }) {
  if (!services.length) return null;
  const sorted = [...services].sort((a, b) => b.date.localeCompare(a.date) || a.time.localeCompare(b.time));
  return (
    <ul className="rp-services" aria-label={label}>
      {sorted.map((service) => (
        <li key={service.id}>
          <div>
            <time dateTime={service.date}>{serviceDate.format(timestamp(service.date))}
              {service.time && ' · ' + serviceTime.format(Date.parse('2000-01-01T' + service.time + ':00Z'))}
            </time>
            <strong>{service.name}</strong>
            <ReadingNote row={service} />
          </div>
          <div className="rp-service-count">
            <span>Attendance</span>
            <strong>{formatReportValue(service.attendance, 'count')}</strong>
          </div>
          {onEdit && service.editable !== false && <button type="button" className="rp-history-action" disabled={disabled}
            onClick={() => onEdit(service)} aria-label={`Edit ${service.name} on ${service.date} ${service.time}`}>Edit</button>}
        </li>
      ))}
    </ul>
  );
}

export function SpecialServices({
  services = [], selectedDate, access, onWrite, ready, onDateChange, markedSundays = [], onEditSunday,
}) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const start = reportingSunday(selectedDate);
  const year = selectedDate.slice(0, 4);
  const thisWeek = services.filter(({ date }) => date >= start && date <= selectedDate);
  const earlier = services.filter(({ date }) => date < start && date.startsWith(year));
  const disabled = !ready || busy;
  function edit(service) {
    setError('');
    setNotice('');
    setConfirm(false);
    setDraft(service && { ...service, expectedRevision: service.revision });
  }
  function field(key) {
    return { value: draft[key], onChange: (event) => setDraft({ ...draft, [key]: event.target.value }) };
  }
  async function save(removed) {
    if (disabled) return;
    const { id, expectedRevision, name, date, time, attendance, note } = draft;
    const service = removed ? { id, expectedRevision, removed } :
      { id, expectedRevision, name, date, time, attendance: Number(attendance), note };
    setBusy(true);
    setError('');
    try {
      await onWrite({ action: 'service', service });
      edit(null);
      setNotice(removed ? 'Service removed.' : 'Service saved.');
      if (!removed && (date > selectedDate || date < start)) onDateChange(date);
    } catch (err) {
      if (err.status === 409) edit(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const actions = { onEdit: access.edit ? edit : undefined, disabled: disabled || !!draft };
  return (
    <section className="rp-panel rp-special-services">
      <div className="rp-panel-head">
        <h2>Special services</h2>
        {access.edit && !draft && <button type="button" className="reporting-primary" disabled={disabled}
          onClick={() => edit({ id: crypto.randomUUID(), revision: 0, name: '', date: selectedDate, time: '', attendance: '', note: '' })}>
          + Add service
        </button>}
      </div>
      <p>Record extra gatherings here. Their attendance stays separate from Sunday totals and averages.
        For a special first or second service, use the checkbox in Sunday attendance.</p>
      {draft && access.edit && (
        <form className="rp-service-editor" onSubmit={(event) => { event.preventDefault(); if (!confirm) save(false); }}>
          <fieldset disabled={disabled}>
            <legend>{draft.expectedRevision ? 'Edit service' : 'New service'}</legend>
            <div className="rp-service-fields">
              <label>Service name<input required autoFocus maxLength="80" placeholder="Night of Worship" {...field('name')} /></label>
              <label>Date<input required type="date" min={FIRST_REPORTING_DATE} max={LAST_REPORTING_DATE} {...field('date')} /></label>
              <label>Time (optional)<input type="time" {...field('time')} /></label>
              <label>Attendance<input required type="number" min="0" step="1" {...field('attendance')} /></label>
            </div>
            <label>Service notes (optional)<textarea rows="2" maxLength={NOTE_LIMIT} {...field('note')} /></label>
            <small>Service notes are visible to all Reporting and Scoreboard viewers.</small>
            <div className="rp-detail-actions">
              {confirm ? <>
                <strong>Remove this service from reports?</strong>
                <button type="button" className="rp-history-action" onClick={() => setConfirm(false)}>Keep service</button>
                <button type="button" className="reporting-primary" onClick={() => save(true)}>Confirm removal</button>
              </> : <>
                {draft.expectedRevision > 0 && <button type="button" className="rp-history-action"
                  onClick={() => setConfirm(true)}>Remove service</button>}
                <button type="button" className="rp-history-action" onClick={() => edit(null)}>Cancel</button>
                <button className="reporting-primary" type="submit" disabled={!draft.name.trim()}>{busy ? 'Saving…' : 'Save service'}</button>
              </>}
            </div>
          </fieldset>
        </form>
      )}
      {error && <p className="rp-error" role="alert">{error}</p>}
      {notice && <p className="rp-success" role="status">{notice}</p>}
      <h3>Additional services this week</h3>
      {ready && !thisWeek.length && <p>No additional services reported through {serviceDate.format(timestamp(selectedDate))}.</p>}
      <ServiceList services={thisWeek} {...actions} />
      {earlier.length > 0 && <>
        <h3>Earlier in {year}</h3>
        <ServiceList services={earlier} {...actions} />
      </>}
      {markedSundays.length > 0 && <>
        <h3>Sunday services marked special</h3>
        <p>These services count toward regular Sunday attendance.</p>
        <ServiceList services={markedSundays} label="Sunday services marked special"
          onEdit={access.edit ? onEditSunday : undefined} disabled={actions.disabled} />
      </>}
    </section>
  );
}
