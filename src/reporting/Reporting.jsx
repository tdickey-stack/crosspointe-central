import React, { useEffect, useState } from 'react';
import {
  isFinanceMetric,
  isMetricDate,
  isMetricValue,
  isYearEndSnapshotDate,
} from '../../functions/reporting/model.js';
import { precedingSunday } from './client.mjs';
import { canEditReportMetric, canViewReportMetric, formatReportValue, reportGroup } from './history.mjs';
import ImportPanel from './ImportPanel.jsx';
import WeeklyHistory from './WeeklyHistory.jsx';

const attendance = new Set(['first-service', 'second-service', 'children']);
const money = new Set(['offering', 'offering-ytd', 'budget-ytd']);
const cadenceLabels = { annual: 'Annual', monthly: 'Monthly', weekly: 'Weekly' };
const unique = (values) =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b));
const metricDate = (metric, date) =>
  attendance.has(metric.id) ||
  metric.ministry === 'Historical attendance' ||
  (money.has(metric.id) && !isYearEndSnapshotDate(metric, date))
    ? precedingSunday(date)
    : date;
const boardsFor = (text) => [
  ...new Set(
    text
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];

function GroupPicker({ groups, selected, onChange, disabled }) {
  return (
    <label>
      Report group
      <select value={selected} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {groups.map((group) => <option key={group}>{group}</option>)}
      </select>
    </label>
  );
}

function EntryForm({
  metrics,
  observations,
  historyObservations,
  selectedDate,
  selectedGroup,
  groupPicker,
  correction,
  onOpenEntry,
  onCloseEntry,
  onSave,
  access,
  loadedYear,
  ready,
  loadError,
}) {
  const entryMetrics = metrics.filter((m) => !m.derived);
  const [changes, setChanges] = useState({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = entryMetrics.filter((metric) => correction
    ? metric.id === correction.metricId
    : reportGroup(metric) === selectedGroup);
  const entryDate = (metric) => correction?.date ?? metricDate(metric, selectedDate);
  const isEditable = (metric, date) => canEditReportMetric(metric, access) && isMetricDate(metric, date);
  const entries = rows
    .filter((m) => Object.hasOwn(changes, m.id) && changes[m.id].raw !== '' &&
      isEditable(m, entryDate(m)) && entryDate(m).startsWith(loadedYear + '-'))
    .map((m) => {
      const { raw, expectedRevision } = changes[m.id];
      return {
        metricId: m.id,
        date: entryDate(m),
        value: Number(raw),
        source: 'manual',
        expectedRevision,
      };
    });
  async function submit(event) {
    event.preventDefault();
    if (!ready || busy || !entries.length) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const invalid = entries.find(
        (e) =>
          !isMetricValue(
            metrics.find((m) => m.id === e.metricId),
            e.value,
          ),
      );
      if (invalid)
        throw Error(
          'Enter a valid value for ' +
            metrics.find((m) => m.id === invalid.metricId).name +
            '.',
        );
      const result = await onSave(entries);
      setChanges((old) =>
        Object.fromEntries(
          Object.entries(old).filter(
            ([id]) => !entries.some((e) => e.metricId === id),
          ),
        ),
      );
      setNotice(
        result.added +
          ' new · ' +
          result.changed +
          ' corrected · ' +
          result.skipped +
          ' unchanged',
      );
    } catch (e) {
      if (e.status === 409) {
        setChanges({});
        setError(
          e.message + ' Review the saved values and re-enter your correction.',
        );
      } else setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rp-panel">
      <div className="rp-panel-head">
        <h2>{correction ? 'Report measure' : 'Report measures'}</h2>
        {correction ? (
          <button className="rp-history-action" type="button" onClick={onCloseEntry} disabled={busy}>
            View report group
          </button>
        ) : (
          <GroupPicker {...groupPicker} disabled={busy} onChange={(group) => {
            groupPicker.onChange(group);
            setError('');
            setNotice('');
          }} />
        )}
      </div>
      {!ready && !loadError && <p role="status">Loading figures…</p>}
      <form onSubmit={submit}>
        {rows.map((m) => {
          const date = entryDate(m);
          const yearEnd = isYearEndSnapshotDate(m, date);
          const period = yearEnd ? 'Year-end snapshot' :
            m.id === 'baptisms' ? 'Year to date' : cadenceLabels[m.cadence];
          const inLoadedYear = date.startsWith(loadedYear + '-');
          const row = (inLoadedYear ? observations : historyObservations).find(
            (r) => r.metricId === m.id && r.date === date,
          );
          const edit = isEditable(m, date);
          return (
            <div className="rp-entry" key={m.id}>
              <div>
                <label htmlFor={'v-' + m.id}>{m.name}</label>
                <small>{date} · {period}</small>
                {m.description && <small>{m.description}</small>}
              </div>
              <div className="rp-entry-value">
                {row ? (
                  <>
                    <strong>{formatReportValue(row.value, m.unit)}</strong>
                    <small>{row.source}</small>
                  </>
                ) : ready && <small>Awaiting report</small>}
              </div>
              {edit && ready && !inLoadedYear && onOpenEntry && (
                <button
                  className="rp-history-action"
                  type="button"
                  aria-label={`Go to entry date for ${m.name}, ${date}`}
                  onClick={() => onOpenEntry(m, date)}
                >
                  Go to entry date
                </button>
              )}
              {edit && inLoadedYear && (
                <input
                  id={'v-' + m.id}
                  aria-label={m.name}
                  type="number"
                  autoFocus={!!correction && ready}
                  disabled={!ready || busy}
                  step={
                    m.unit === 'count'
                      ? 1
                      : m.unit === 'currency'
                        ? '0.01'
                        : 'any'
                  }
                  min={m.unit === 'currency' ? undefined : 0}
                  max={m.unit === 'percent' ? 100 : undefined}
                  value={changes[m.id]?.raw ?? ''}
                  placeholder={row ? 'Correction' : 'Enter value'}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setChanges((old) => ({
                      ...old,
                      [m.id]: {
                        raw,
                        expectedRevision:
                          old[m.id]?.expectedRevision ?? row?.revision ?? 0,
                      },
                    }));
                    setNotice('');
                  }}
                />
              )}
            </div>
          );
        })}
        {access.edit && (
          <div className="rp-form-actions">
            <button
              className="reporting-primary"
              disabled={!ready || busy || !entries.length}
            >
              {busy ? 'Saving…' : 'Save entries'}
            </button>
          </div>
        )}
        {notice && (
          <p role="status" className="rp-success">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="rp-error">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

function MetricManager({ metrics, onWrite, access }) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [ministry, setMinistry] = useState('');
  const [unit, setUnit] = useState('count');
  const [cadence, setCadence] = useState('weekly');
  const [boards, setBoards] = useState('Whole Church');
  const [featured, setFeatured] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  function select(id) {
    const m = metrics.find((m) => m.id === id);
    setId(id);
    setRevision(m?.revision ?? 0);
    setBoards(m ? m.boards.join(', ') : 'Whole Church');
    setFeatured(m?.featured ?? true);
    setNotice('');
    setError('');
  }
  async function submit(e) {
    e.preventDefault();
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const list = boardsFor(boards);
      const payload = id
        ? {
            action: 'placement',
            metricId: id,
            expectedRevision: revision,
            boards: list,
            featured,
          }
        : {
            action: 'metric',
            metric: {
              name: name.trim(),
              ministry: ministry.trim(),
              unit,
              cadence,
              featured,
              boards: list,
            },
          };
      const result = await onWrite(payload);
      if (id) setRevision(result.metric.revision);
      else {
        setName('');
        setMinistry('');
      }
      setNotice(
        id
          ? 'Scoreboard placement saved.'
          : 'Measure created and ready for reporting.',
      );
    } catch (err) {
      if (id && err.status === 409) {
        select('');
        setError(
          err.message +
            ' Select the measure again to review its latest placement.',
        );
      } else setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rp-panel">
      <h2>Manage measures</h2>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>
            Measure
            <select value={id} onChange={(e) => select(e.target.value)}>
              <option value="">Create a new measure</option>
              {metrics
                .filter((m) => !isFinanceMetric(m) || access.financeEdit)
                .map((m) => (
                  <option value={m.id} key={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          {id && (
            <small>
              Metric ID <code>{id}</code>
            </small>
          )}
          {!id && (
            <div className="rp-fields">
              <label>
                Measure name
                <input
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                Ministry
                <input
                  required
                  list="rp-ministries"
                  maxLength={60}
                  value={ministry}
                  onChange={(e) => setMinistry(e.target.value)}
                />
              </label>
              <datalist id="rp-ministries">
                {unique(metrics.map((m) => m.ministry)).map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </datalist>
              <label>
                Report frequency
                <select
                  value={cadence}
                  onChange={(e) => setCadence(e.target.value)}
                >
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </label>
              <label>
                Unit
                <select value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="count">Count</option>
                  <option value="percent">Percentage</option>
                  {access.financeEdit && (
                    <option value="currency">Dollars</option>
                  )}
                </select>
              </label>
            </div>
          )}
          <label>
            Scoreboard tabs
            <input
              value={boards}
              onChange={(e) => setBoards(e.target.value)}
              aria-describedby="board-hint"
            />
          </label>
          <small id="board-hint">
            Separate tab names with commas. A new name creates a tab.
          </small>
          <label className="rp-check">
            <input
              type="checkbox"
              checked={featured}
              onChange={(e) => setFeatured(e.target.checked)}
            />
            Feature on the staff scoreboard
          </label>
          <button className="reporting-primary">
            {busy ? 'Saving…' : id ? 'Save placement' : 'Create measure'}
          </button>
        </fieldset>
      </form>
      {notice && (
        <p role="status" className="rp-success">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rp-error">
          {error}
        </p>
      )}
    </section>
  );
}

export default function Reporting(props) {
  const [tab, setTab] = useState('Enter figures');
  const [group, setGroup] = useState('');
  const [correction, setCorrection] = useState(null);
  const {
    access,
    selectedDate,
    loadedYear,
    metrics,
    observations,
    historyObservations = observations,
    onSave,
    onWrite,
    onDateChange,
    onOpenScoreboard,
  } = props;
  const viewAccess = tab !== 'Weekly history' && access.finance === undefined && access.financeEdit === true
    ? { ...access, finance: true }
    : access;
  const visibleMetrics = metrics.filter((metric) => canViewReportMetric(metric, viewAccess));
  const groups = [...new Set(visibleMetrics.map(reportGroup))];
  const selectedGroup = groups.includes(group) ? group : groups[0] || '';
  const groupPicker = { groups, selected: selectedGroup, onChange: setGroup };
  const scopedEntry = correction?.date === selectedDate ? correction : null;
  useEffect(() => {
    setCorrection((entry) => entry?.date === selectedDate ? entry : null);
  }, [selectedDate]);
  function openEntry(metric, date) {
    setGroup(reportGroup(metric));
    setCorrection({ metricId: metric.id, date });
    setTab('Enter figures');
    if (selectedDate !== date) onDateChange(date);
  }
  const tabs = [
    'Enter figures',
    'Weekly history',
    ...(access.edit ? ['Import Excel'] : []),
    ...(access.manage ? ['Manage measures'] : []),
  ];
  return (
    <div className="rp-report">
      <nav className="rp-modes" aria-label="Reporting tools">
        {tabs.map((t) => (
          <button key={t} aria-pressed={t === tab} onClick={() => {
            setCorrection(null);
            setTab(t);
          }}>
            {t}
          </button>
        ))}
      </nav>
      {tab === 'Enter figures' && (
        <EntryForm
          key={scopedEntry ? `${selectedDate}/${scopedEntry.metricId}` : selectedDate}
          {...props}
          metrics={visibleMetrics}
          historyObservations={historyObservations}
          groupPicker={groupPicker}
          selectedGroup={selectedGroup}
          correction={scopedEntry}
          onOpenEntry={onDateChange && openEntry}
          onCloseEntry={() => setCorrection(null)}
        />
      )}
      {tab === 'Weekly history' && (
        <WeeklyHistory
          {...{ access, selectedDate, selectedGroup, onOpenScoreboard }}
          metrics={visibleMetrics}
          observations={historyObservations}
          groupPicker={<GroupPicker {...groupPicker} />}
          ready={props.ready}
          loadError={props.loadError}
          onCorrect={onDateChange && openEntry}
        />
      )}
      {tab === 'Import Excel' && access.edit && (
        <div className="rp-panel">
          <ImportPanel
            {...{
              access,
              observations,
              selectedDate,
              onDateChange,
              onSave,
            }}
            metrics={visibleMetrics}
            observationsYear={loadedYear}
            observationsReady={props.ready}
          />
        </div>
      )}
      {tab === 'Manage measures' && access.manage && (
        <MetricManager {...{ onWrite, access }} metrics={visibleMetrics} />
      )}
    </div>
  );
}
