import React, { useEffect, useState } from 'react';
import {
  creativeMetricChannel, isCreativeEngagementMetric, isCreativeMetricId, isCreativeNetMetric,
} from '../../functions/reporting/creative-model.js';
import {
  boardKey,
  WHOLE_CHURCH_BOARD,
  isFinanceMetric,
  isMetricDate,
  isMetricValue,
  isReportingDate,
  isYearEndSnapshotDate,
} from '../../functions/reporting/model.js';
import { precedingSunday } from './client.mjs';
import { lastClosedMonthEnd, monthLabel } from './comparisons.mjs';
import { canEditReportMetric, canViewReportMetric, formatReportValue, reportGroup } from './history.mjs';
import { choicesFor, FeatureChoices } from './ScoreboardPlacement.jsx';
import ImportPanel from './ImportPanel.jsx';
import WeeklyHistory from './WeeklyHistory.jsx';

const attendance = new Set(['first-service', 'second-service', 'children']);
const money = new Set(['offering', 'offering-ytd', 'budget-ytd']);
const cadenceLabels = { annual: 'Annual', monthly: 'Monthly', weekly: 'Weekly' };
const unique = (values) =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b));
function metricDate(metric, date, closedMonth) {
  if (isCreativeMetricId(metric.id)) return closedMonth;
  if (attendance.has(metric.id) || metric.ministry === 'Historical attendance' ||
      (money.has(metric.id) && !isYearEndSnapshotDate(metric, date))) return precedingSunday(date);
  return date;
}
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
  closedMonth,
  selectedGroup,
  groupPicker,
  channel,
  onChannelChange,
  correction,
  onOpenEntry,
  onCloseEntry,
  onDateChange,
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
  const showChannels = !correction && rows.some(({ id }) => isCreativeMetricId(id));
  const channelFor = (metric) => creativeMetricChannel(metric.id) || 'Other measures';
  const channels = showChannels ? [...new Set(rows.map(channelFor))] : [];
  const selectedChannel = channels.includes(channel) ? channel : channels[0];
  const displayedRows = showChannels ? rows.filter((metric) => channelFor(metric) === selectedChannel) : rows;
  const showMonth = showChannels && displayedRows.some(({ id }) => isCreativeMetricId(id));
  const priorYearMonth = isReportingDate(closedMonth) && ready && !closedMonth.startsWith(loadedYear + '-');
  const entryDate = (metric) => correction?.date ?? metricDate(metric, selectedDate, closedMonth);
  const isEditable = (metric, date) => canEditReportMetric(metric, access) && isMetricDate(metric, date) &&
    (!isCreativeMetricId(metric.id) || date <= closedMonth);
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
      for (const entry of entries) {
        const metric = metrics.find((m) => m.id === entry.metricId);
        if (!isMetricValue(metric, entry.value)) {
          if (showChannels) onChannelChange(channelFor(metric));
          throw Error(`Enter a valid value for ${metric.name}.`);
        }
      }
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
      {showChannels && (
        <div className="rp-creative-entry-controls">
          {showMonth && <div>
            <small>Latest completed month</small>
            <strong><time dateTime={closedMonth}>{monthLabel(closedMonth)}</time></strong>
            {priorYearMonth && access.edit && onDateChange && (
              <button className="rp-history-action" type="button" disabled={busy}
                onClick={() => onDateChange(closedMonth)}>Enter {monthLabel(closedMonth)} figures</button>
            )}
          </div>}
          <label>
            Channel
            <select value={selectedChannel} disabled={busy} onChange={(event) => onChannelChange(event.target.value)}>
              {channels.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
        </div>
      )}
      {!ready && !loadError && <p role="status">Loading figures…</p>}
      <form onSubmit={submit}>
        {displayedRows.map((m) => {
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
              {edit && ready && !inLoadedYear && onOpenEntry && !(showChannels && isCreativeMetricId(m.id)) && (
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
                  min={m.unit === 'currency' || isCreativeNetMetric(m.id) ? undefined : 0}
                  max={m.unit === 'percent' && !isCreativeEngagementMetric(m.id) ? 100 : undefined}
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
              {busy ? 'Saving…' : showChannels && entries.length
                ? `Save ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}` : 'Save entries'}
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
  const [boards, setBoards] = useState('');
  const [featured, setFeatured] = useState(false);
  const [choices, setChoices] = useState({ ministry: false, church: false });
  const owner = metrics.find((m) => m.id === id)?.ministry ?? ministry.trim();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  function select(id) {
    const m = metrics.find((m) => m.id === id);
    setId(id);
    setRevision(m?.revision ?? 0);
    setBoards(m ? m.boards.filter((board) => ![boardKey(m.ministry), boardKey(WHOLE_CHURCH_BOARD)].includes(boardKey(board))).join(', ') : '');
    setFeatured(m?.featured ?? false);
    setChoices(m ? choicesFor(m) : { ministry: false, church: false });
    setNotice('');
    setError('');
  }
  async function submit(e) {
    e.preventDefault();
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const list = boardsFor(boards).filter((board) => ![boardKey(owner), boardKey(WHOLE_CHURCH_BOARD)].includes(boardKey(board)));
      const placement = {
        boards: [...list, ...(choices.ministry && owner ? [owner] : []), ...(choices.church ? [WHOLE_CHURCH_BOARD] : [])],
        featured: list.length ? featured : choices.ministry || choices.church,
        scoreboardFeatures: choices,
      };
      const payload = id
        ? {
            action: 'placement',
            metricId: id,
            expectedRevision: revision,
            ...placement,
          }
        : {
            action: 'metric',
            metric: {
              name: name.trim(),
              ministry: ministry.trim(),
              unit,
              cadence,
              ...placement,
            },
          };
      const result = await onWrite(payload);
      if (id) setRevision(result.metric.revision);
      else {
        setName('');
        setMinistry('');
        select('');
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
          <FeatureChoices ministry={owner} choices={choices} onChange={setChoices} />
          <small>Every measure is available in Coach Mode.</small>
          <details className="rp-other-tabs">
            <summary>Additional scoreboard tabs</summary>
            <label>Other tab names<input value={boards} onChange={(e) => setBoards(e.target.value)} /></label>
            <small>Separate tab names with commas. A new name creates a tab.</small>
            <label className="rp-check"><input type="checkbox" checked={featured}
              onChange={(e) => setFeatured(e.target.checked)} />Feature on these additional tabs</label>
          </details>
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
  const [channel, setChannel] = useState('');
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
  const closedMonth = lastClosedMonthEnd(selectedDate, props.today ?? selectedDate);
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
          closedMonth={closedMonth}
          groupPicker={groupPicker}
          channel={channel}
          onChannelChange={setChannel}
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
          observations={historyObservations.filter((row) => !isCreativeMetricId(row.metricId) || row.date <= closedMonth)}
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
