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
  planningCenterSource,
  studentDays,
} from '../../functions/reporting/model.js';
import { canMarkSpecial } from '../../functions/reporting/report-details.js';
import { shiftReportingDays } from './weeks.mjs';
import { precedingSunday } from './client.mjs';
import { lastClosedMonthEnd, monthLabel, reportingPeriodKey } from './comparisons.mjs';
import { canEditReportMetric, canViewReportMetric, formatReportValue, reportCadenceLabel, reportGroup } from './history.mjs';
import { choicesFor, FeatureChoices } from './ScoreboardPlacement.jsx';
import { EntryDetails, SpecialServices } from './ReportDetails.jsx';
import { EngagementReports } from './Engagement.jsx';
import ImportPanel from './ImportPanel.jsx';
import WeeklyHistory from './WeeklyHistory.jsx';
import KeywordPerformance from './KeywordPerformance.jsx';

const attendance = new Set(['first-service', 'second-service', 'children', 'children-check-ins', 'children-volunteers']);
const money = new Set(['offering', 'offering-ytd', 'budget-ytd']);
const unique = (values) =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b));
function metricDate(metric, date, closedMonth) {
  if (isCreativeMetricId(metric.id)) return closedMonth;
  if (studentDays.has(metric.id)) return shiftReportingDays(precedingSunday(date), studentDays.get(metric.id));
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

function otherBoards(metric) {
  const owner = boardKey(metric.ministry);
  const church = boardKey(WHOLE_CHURCH_BOARD);
  return metric.boards.filter((board) => ![owner, church].includes(boardKey(board)));
}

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
  loadKeywords,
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
  const automaticDates = new Map();
  if (!correction) {
    const automaticMetrics = new Map(rows.filter(planningCenterSource).map((metric) => [metric.id, metric]));
    for (const { metricId, date } of historyObservations) {
      const metric = automaticMetrics.get(metricId);
      if (metric && date <= selectedDate && isMetricDate(metric, date) &&
          reportingPeriodKey(metric, date) === reportingPeriodKey(metric, selectedDate) &&
          date > (automaticDates.get(metricId) ?? '')) automaticDates.set(metricId, date);
    }
  }
  const entryDate = (metric) => correction?.date ?? automaticDates.get(metric.id) ?? metricDate(metric, selectedDate, closedMonth);
  const inLoadedYear = (date) => date.startsWith(loadedYear + '-');
  const observationFor = (metric, date) => (inLoadedYear(date) ? observations : historyObservations)
    .find((row) => row.metricId === metric.id && row.date === date);
  const canEditDate = (metric, date) => canEditReportMetric(metric, access) && isMetricDate(metric, date) &&
    (!isCreativeMetricId(metric.id) || date <= closedMonth);
  const canEnter = (metric, date) => canEditDate(metric, date) &&
    (!planningCenterSource(metric) || (!!correction && !!observationFor(metric, date)));
  function update(metric, row, patch) {
    setChanges((old) => ({
      ...old,
      [metric.id]: {
        expectedRevision: row?.revision ?? 0,
        ...old[metric.id],
        ...patch,
      },
    }));
    setNotice('');
    setError('');
  }
  const entries = rows.flatMap((metric) => {
    const draft = changes[metric.id];
    const date = entryDate(metric);
    if (!draft || !canEnter(metric, date) || !inLoadedYear(date)) return [];
    const row = observationFor(metric, date);
    const { raw, ...details } = draft;
    const changedNote = draft.note !== undefined && draft.note.trim() !== (row?.note ?? '');
    const changedFlag = draft.special !== undefined && draft.special !== !!row?.special;
    if (!raw && !changedNote && !changedFlag) return [];
    return [{ metricId: metric.id, date, value: raw ? Number(raw) : row?.value, source: 'manual', ...details }];
  });
  const missingValue = entries.find((entry) => entry.value === undefined);
  async function submit(event) {
    event.preventDefault();
    if (!ready || busy || !entries.length || missingValue) return;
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
        const conflict = entries.find((entry) =>
          entry.metricId === e.details?.metricId && entry.date === e.details?.date);
        const outdated = new Set((conflict ? [conflict] : entries).map((entry) => entry.metricId));
        setChanges((old) => Object.fromEntries(Object.entries(old).filter(([id]) => !outdated.has(id))));
        const metric = conflict && metrics.find((m) => m.id === conflict.metricId);
        if (metric && showChannels) onChannelChange(channelFor(metric));
        setError(metric
          ? `${metric.name} changed. Review its saved value and re-enter your correction.`
          : 'The saved values changed. Review them and re-enter your corrections for this group.');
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
      {showMonth && loadKeywords && <KeywordPerformance key={closedMonth} end={closedMonth} loadKeywords={loadKeywords} />}
      {!ready && !loadError && <p role="status">Loading figures…</p>}
      <form onSubmit={submit}>
        {displayedRows.map((m) => {
          const date = entryDate(m);
          const yearEnd = isYearEndSnapshotDate(m, date);
          const period = yearEnd ? 'Year-end snapshot' :
            m.id === 'baptisms' ? 'Year to date' : reportCadenceLabel(m);
          const row = studentDays.has(m.id) && date > selectedDate ? undefined : observationFor(m, date);
          const automaticSource = planningCenterSource(m);
          const edit = canEnter(m, date);
          const showInput = edit && inLoadedYear(date);
          const showCorrection = automaticSource && row && !correction &&
            canEditDate(m, date) && ready && onOpenEntry;
          return (
            <div className="rp-entry" key={m.id}>
              <div>
                {showInput ? <label htmlFor={'v-' + m.id}>{m.name}</label> : <span className="rp-entry-name">{m.name}</span>}
                <small>{date} · {period}</small>
                {automaticSource && <small>Automatic · {automaticSource}</small>}
                {m.description && <small>{m.description}</small>}
              </div>
              <div className="rp-entry-value">
                {row ? (
                  <>
                    <strong>{formatReportValue(row.value, m.unit)}</strong>
                    {row.source !== automaticSource && <small>{row.source}</small>}
                  </>
                ) : ready && <small>{automaticSource ? 'Awaiting collection' : 'Awaiting report'}</small>}
              </div>
              {showCorrection && (
                <button className="rp-history-action" type="button" disabled={busy}
                  aria-label={`Correct ${m.name}, ${date}`} onClick={() => onOpenEntry(m, date)}>
                  Correct
                </button>
              )}
              {edit && ready && !inLoadedYear(date) && onOpenEntry && !(showChannels && isCreativeMetricId(m.id)) && (
                <button
                  className="rp-history-action"
                  type="button"
                  aria-label={`Go to entry date for ${m.name}, ${date}`}
                  onClick={() => onOpenEntry(m, date)}
                >
                  Go to entry date
                </button>
              )}
              {showInput && (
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
                  onChange={(e) => update(m, row, { raw: e.target.value })}
                />
              )}
              <EntryDetails metric={m} row={row} draft={changes[m.id]} busy={!ready || busy}
                onChange={showInput ? (patch) => update(m, row, patch) : null} />
            </div>
          );
        })}
        {rows.some((m) => canEnter(m, entryDate(m))) && (
          <div className="rp-form-actions">
            {missingValue && <small role="status">
              Enter a value for {metrics.find((m) => m.id === missingValue.metricId).name} to save its details.
            </small>}
            <button
              className="reporting-primary"
              disabled={!ready || busy || !entries.length || !!missingValue}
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

function MetricManager({ metrics, onWrite, access, ready, boardConfigs = [] }) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [ministry, setMinistry] = useState('');
  const [unit, setUnit] = useState('count');
  const [cadence, setCadence] = useState('weekly');
  const [boards, setBoards] = useState('');
  const [featured, setFeatured] = useState(false);
  const [choices, setChoices] = useState({ ministry: false, church: false });
  const selectedMetric = metrics.find((m) => m.id === id);
  const owner = selectedMetric?.ministry ?? ministry.trim();
  const savedChoices = selectedMetric && choicesFor(selectedMetric);
  const savedBoards = selectedMetric ? otherBoards(selectedMetric).join(', ') : '';
  const changed = selectedMetric && (choices.church !== savedChoices.church ||
    choices.ministry !== savedChoices.ministry || boards !== savedBoards ||
    (!!boards.trim() && featured !== selectedMetric.featured));
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  function select(m) {
    setId(m?.id ?? '');
    setRevision(m?.revision ?? 0);
    setBoards(m ? otherBoards(m).join(', ') : '');
    setFeatured(m?.featured ?? false);
    setChoices(m ? choicesFor(m) : { ministry: false, church: false });
    setNotice('');
    setError('');
  }
  async function submit(e) {
    e.preventDefault();
    if (!ready || busy || (id && !changed)) return;
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const list = otherBoards({ ministry: owner, boards: boardsFor(boards) });
      const allBoards = new Set(list);
      if (choices.ministry && owner && boardKey(owner) !== boardKey(WHOLE_CHURCH_BOARD)) allBoards.add(owner);
      if (choices.church) allBoards.add(WHOLE_CHURCH_BOARD);
      const placement = {
        boards: [...allBoards],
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
      select(result.metric);
      if (!id) {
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
        select(null);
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
      <form onSubmit={submit} onChangeCapture={() => { setNotice(''); setError(''); }}>
        <fieldset disabled={busy || !ready}>
          <label>
            Measure
            <select value={id} onChange={(e) => select(metrics.find((m) => m.id === e.target.value))}>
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
                {unique([...metrics.map((m) => m.ministry), ...boardConfigs.map((b) => b.label)]).map((m) => (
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
          <button className="reporting-primary" disabled={!!id && !changed}>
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
  const markedSundays = tab === 'Special services' ? historyObservations.flatMap((row) => {
    if (!row.special || !canMarkSpecial(row.metricId) || row.date > selectedDate ||
      (row.date < precedingSunday(selectedDate) && !row.date.startsWith(loadedYear + '-'))) return [];
    const metric = visibleMetrics.find((item) => item.id === row.metricId);
    if (!metric) return [];
    return [{ id: row.metricId + row.date, metric, editable: canEditReportMetric(metric, access),
      name: metric.name, attendance: row.value,
      date: row.date, time: '', note: row.note }];
  }) : [];
  const tabs = [
    'Enter figures',
    'Weekly history',
    'Special services',
    'Guest retention',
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
      {tab === 'Guest retention' && <EngagementReports reports={props.engagement ?? []} cutoff={selectedDate} />}
      {tab === 'Special services' && (
        <SpecialServices key={selectedDate} {...props} markedSundays={markedSundays}
          onEditSunday={onDateChange && (({ metric, date }) => openEntry(metric, date))} />
      )}
      {tab === 'Weekly history' && (
        <WeeklyHistory
          {...{ access, selectedDate, selectedGroup, onOpenScoreboard }}
          metrics={visibleMetrics}
          services={props.services}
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
            today={props.today}
            observationsYear={loadedYear}
            observationsReady={props.ready}
          />
        </div>
      )}
      {tab === 'Manage measures' && access.manage && (
        <MetricManager {...{ onWrite, access }} metrics={visibleMetrics} ready={props.ready} boardConfigs={props.boardConfigs} />
      )}
    </div>
  );
}
