import React, { useId, useMemo, useState } from 'react';
import {
  deriveReportingObservations, FINANCE_BOARD, isFinanceMetric, isMetricDate, isMetricValue, isReportingDate, WHOLE_CHURCH_BOARD,
} from '../../functions/reporting/model.js';
import { formatValue, isSnapshotMetric as isYtd, reportingSunday, timestamp, WEEK } from './comparisons.mjs';
import PeriodComparisons from './PeriodComparisons.jsx';
import './scoreboard.css';

const WHOLE_CHURCH_ID = WHOLE_CHURCH_BOARD.toLowerCase();
const ATTENDANCE = ['total-sunday', 'combined-worship', 'children', 'first-service', 'second-service'];
const DATE_OPTIONS = { month: 'short', day: 'numeric', timeZone: 'UTC' };
const shortDate = new Intl.DateTimeFormat('en-US', DATE_OPTIONS);
const fullDate = new Intl.DateTimeFormat('en-US', { ...DATE_OPTIONS, year: 'numeric' });

function dateLabel(date) {
  return fullDate.format(timestamp(date));
}

function cadenceLabel(metric) {
  if (isYtd(metric)) return 'Year to date';
  return { weekly: 'Weekly', monthly: 'Monthly', annual: 'Annual' }[metric.cadence] || metric.cadence;
}

function groupScoreboards(metrics) {
  const wholeChurch = { id: WHOLE_CHURCH_ID, label: WHOLE_CHURCH_BOARD, metrics: [] };
  const boards = new Map([[wholeChurch.id, wholeChurch]]);
  for (const metric of metrics) {
    const added = new Set();
    for (const label of metric.boards) {
      const id = label.toLowerCase();
      if (added.has(id)) continue;
      if (!boards.has(id)) boards.set(id, { id, label, metrics: [] });
      boards.get(id).metrics.push(metric);
      added.add(id);
    }
  }
  if (!wholeChurch.metrics.length) boards.delete(wholeChurch.id);
  return boards;
}

export function buildReportingSeries(metrics, observations) {
  const definitions = new Map(metrics.map((metric) => [metric.id, metric]));
  const byMetric = new Map(metrics.map(({ id }) => [id, new Map()]));
  for (const observation of observations) {
    const { metricId, date, value, revision } = observation;
    const metric = definitions.get(metricId);
    if (!metric || metric.derived || !isMetricDate(metric, date) || !isMetricValue(metric, value)) continue;
    const dates = byMetric.get(metricId);
    const current = dates.get(date);
    if (!current || (revision ?? 0) >= (current.revision ?? 0)) dates.set(date, observation);
  }

  const storedRows = Array.from(byMetric.values()).flatMap((dates) => Array.from(dates.values()));
  for (const row of deriveReportingObservations(storedRows)) {
    byMetric.get(row.metricId)?.set(row.date, row);
  }
  return new Map(Array.from(byMetric, ([id, dates]) => [id,
    Array.from(dates.values()).sort((first, second) => first.date.localeCompare(second.date)),
  ]));
}

function historyFor(series, id, cutoff) {
  return (series.get(id) ?? []).filter(({ date }) => date <= cutoff);
}

function periodKey(metric, date) {
  if (isYtd(metric)) return date.slice(0, 4);
  if (metric.cadence === 'weekly') return reportingSunday(date);
  return date.slice(0, metric.cadence === 'monthly' ? 7 : 4);
}

export function currentReading(metric, series, cutoff) {
  const period = periodKey(metric, cutoff);
  return historyFor(series, metric.id, cutoff).filter(({ date }) => periodKey(metric, date) === period).at(-1);
}

export function givingComparison(series, cutoff) {
  const sameYear = ({ date }) => date.startsWith(cutoff.slice(0, 4));
  const actual = historyFor(series, 'offering-ytd', cutoff).filter(sameYear).at(-1);
  const budget = historyFor(series, 'budget-ytd', cutoff).filter(sameYear).at(-1);
  return actual && budget && actual.date === budget.date ? { actual, budget } : null;
}

function Value({ point, unit }) {
  return point ? formatValue(point.value, unit) : <span className="scoreboard-missing" aria-label="Not reported">—</span>;
}

function ReadingDate({ point }) {
  return point ? <time dateTime={point.date}>As of {dateLabel(point.date)}</time> : 'Not reported';
}

function adjacent(metric, previousDate, currentDate) {
  if (isYtd(metric)) return previousDate.slice(0, 4) === currentDate.slice(0, 4);
  if (metric.cadence === 'weekly') return timestamp(reportingSunday(currentDate)) - timestamp(reportingSunday(previousDate)) === WEEK;
  if (metric.cadence === 'monthly') {
    const month = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    return month(currentDate) - month(previousDate) === 1;
  }
  return Number(currentDate.slice(0, 4)) - Number(previousDate.slice(0, 4)) === 1;
}

function Trend({ points, metric, compact = false }) {
  const titleId = useId();
  const periodPoints = isYtd(metric) ? points : Array.from(new Map(points.map((point) => [periodKey(metric, point.date), point])).values());
  if (periodPoints.length < 2) {
    return <p className="scoreboard-trend-empty">{periodPoints.length ? 'Trend available after another reporting period.' : 'No trend data yet.'}</p>;
  }
  const width = 420;
  const height = compact ? 94 : 142;
  const inset = 8;
  const first = periodPoints[0];
  const last = periodPoints.at(-1);
  const start = timestamp(first.date);
  const span = timestamp(last.date) - start;
  const values = periodPoints.map(({ value }) => value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const verticalRange = high - low;
  const coordinates = periodPoints.map((point) => ({
    x: inset + (timestamp(point.date) - start) / span * (width - inset * 2),
    y: verticalRange ? height - inset - (point.value - low) / verticalRange * (height - inset * 2) : height / 2,
    ...point,
  }));
  const line = coordinates.map(({ x, y, date }, index) => {
    const connect = index > 0 && adjacent(metric, coordinates[index - 1].date, date);
    return `${connect ? 'L' : 'M'}${x},${y}`;
  }).join(' ');
  const axisFormat = first.date.slice(0, 4) === last.date.slice(0, 4) ? shortDate : fullDate;
  return (
    <figure className="scoreboard-trend">
      <div className="scoreboard-trend-axis" aria-hidden="true">
        <span>{formatValue(high, metric.unit)}</span>
        {verticalRange !== 0 && <span>{formatValue(low, metric.unit)}</span>}
      </div>
      <div className="scoreboard-trend-plot">
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-labelledby={titleId}>
          <title id={titleId}>{metric.name} from {dateLabel(first.date)} to {dateLabel(last.date)}. Low {formatValue(low, metric.unit)}, high {formatValue(high, metric.unit)}.</title>
          {[inset, height / 2, height - inset].map((position) => <line key={position} x1="0" x2={width} y1={position} y2={position} className="scoreboard-gridline" />)}
          <path d={line} className="scoreboard-trend-line" />
          {coordinates.map(({ date, x, y, value }) => (
            <circle key={date} cx={x} cy={y} r="3" className="scoreboard-trend-point">
              <title>{dateLabel(date)} · {formatValue(value, metric.unit)}</title>
            </circle>
          ))}
        </svg>
      </div>
      <figcaption><time dateTime={first.date}>{axisFormat.format(start)}</time><time dateTime={last.date}>{axisFormat.format(timestamp(last.date))}</time></figcaption>
    </figure>
  );
}

function WeeklyChange({ reading, history, metric }) {
  if (!reading) return null;
  const priorDate = new Date(timestamp(reading.date) - WEEK).toISOString().slice(0, 10);
  const previous = history.find(({ date }) => date === priorDate);
  if (!previous) return null;
  const difference = reading.value - previous.value;
  const sign = difference < 0 ? '−' : '+';
  return <small className="scoreboard-change">{difference ? `${sign}${formatValue(Math.abs(difference), metric.unit)}` : 'Flat'} vs. prior Sunday</small>;
}

function AttendancePanel({ metrics, series, cutoff }) {
  const titleId = useId();
  const definitions = new Map(metrics.map((metric) => [metric.id, metric]));
  const total = definitions.get('total-sunday');
  const details = ATTENDANCE.slice(1).filter((id) => definitions.has(id));
  const history = total ? historyFor(series, total.id, cutoff) : [];
  const reading = total ? currentReading(total, series, cutoff) : null;
  const sunday = reportingSunday(cutoff);
  return (
    <section className="scoreboard-card scoreboard-attendance" aria-labelledby={titleId}>
      <header className="scoreboard-card-header">
        <h2 id={titleId}>Sunday attendance</h2>
        <time dateTime={sunday}>{dateLabel(sunday)}</time>
      </header>
      {total && (
        <div className="scoreboard-attendance-main">
          <div className="scoreboard-total">
            <h3>{total.name}</h3>
            <strong><Value point={reading} unit={total.unit} /></strong>
            {reading ? <WeeklyChange reading={reading} history={history} metric={total} /> : <small>Not reported</small>}
          </div>
          <div className="scoreboard-attendance-trend">
            <h3>Attendance trend</h3>
            <Trend points={history.slice(-12)} metric={total} compact />
          </div>
        </div>
      )}
      {details.length > 0 && (
        <dl className="scoreboard-attendance-details">
          {details.map((id) => {
            const metric = definitions.get(id);
            const point = currentReading(metric, series, cutoff);
            return <div key={id}><dt>{metric.name}</dt><dd><Value point={point} unit={metric.unit} /></dd></div>;
          })}
        </dl>
      )}
    </section>
  );
}

function MetricCard({ metric, series, cutoff }) {
  const point = currentReading(metric, series, cutoff);
  return (
    <article className="scoreboard-card scoreboard-metric">
      <div className="scoreboard-metric-caption">{cadenceLabel(metric)}</div>
      <h3>{metric.name}</h3>
      <strong><Value point={point} unit={metric.unit} /></strong>
      <small><ReadingDate point={point} /></small>
    </article>
  );
}

function GivingCard({ actual, budget }) {
  const fraction = budget.value > 0 ? actual.value / budget.value : null;
  const variance = Math.round((actual.value - budget.value) * 100) / 100;
  let status = { key: 'no-target', label: 'No budget target' };
  let percentLabel;
  if (fraction !== null) {
    // Compare cents so decimal budgets at exactly 95% stay in the near-target band.
    const actualCents = BigInt(actual.value.toFixed(2).replace('.', ''));
    const budgetCents = BigInt(budget.value.toFixed(2).replace('.', ''));
    percentLabel = formatValue(fraction * 100, 'percent');
    if (actualCents >= budgetCents) {
      status = { key: 'met', label: 'Budget met', guide: '100% or more' };
    } else if (actualCents * 20n >= budgetCents * 19n) {
      status = { key: 'near', label: 'Near target', guide: '95% to under 100%' };
      if (percentLabel === '100%') percentLabel = 'Less than 100%';
    } else {
      status = { key: 'below', label: 'Below target', guide: 'Under 95%' };
      if (percentLabel === '95%') percentLabel = 'Less than 95%';
    }
  }

  return (
    <article className="scoreboard-card scoreboard-metric scoreboard-giving" data-budget-status={status.key}>
      <div className="scoreboard-metric-caption">Year to date</div>
      <h3>Giving vs. budget</h3>
      <strong>{formatValue(actual.value, 'currency')}</strong>
      <div className="scoreboard-giving-detail">
        <span>{formatValue(budget.value, 'currency')} budget</span>
        {percentLabel && <b>{percentLabel} of budget</b>}
      </div>
      {fraction !== null && (
        <div className="scoreboard-giving-track" aria-hidden="true">
          <span style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%` }} />
        </div>
      )}
      <p className="scoreboard-giving-status">
        <strong>{status.label}</strong>
        {status.guide && <span>{status.guide}</span>}
      </p>
      {fraction !== null && (
        <small className="scoreboard-budget-variance">
          {variance === 0 ? 'On budget' : formatValue(Math.abs(variance), 'currency') + (variance > 0 ? ' ahead of budget' : ' below budget')}
        </small>
      )}
      <small><ReadingDate point={actual} /></small>
    </article>
  );
}

function PlayerBoard({ metrics, series, cutoff, board }) {
  const featured = metrics.filter((metric) => metric.featured);
  const wholeChurch = board === WHOLE_CHURCH_BOARD;
  const attendance = wholeChurch ? featured.filter(({ id }) => ATTENDANCE.includes(id)) : [];
  const highlighted = featured.filter(({ id }) => !wholeChurch || !ATTENDANCE.includes(id));
  const givingShown = ['offering-ytd', 'budget-ytd'].every((id) => highlighted.some((metric) => metric.id === id));
  const comparison = givingShown ? givingComparison(series, cutoff) : null;
  const cards = comparison ? highlighted.filter(({ id }) => id !== 'budget-ytd') : highlighted;
  return (
    <div className="scoreboard-content">
      {attendance.length > 0 && <AttendancePanel metrics={attendance} series={series} cutoff={cutoff} />}
      {cards.length > 0 && (
        <section aria-label="Featured metrics" className="scoreboard-metrics">
          {cards.map((metric) => comparison && metric.id === 'offering-ytd' ? <GivingCard key={metric.id} {...comparison} />
            : <MetricCard key={metric.id} metric={metric} series={series} cutoff={cutoff} />)}
        </section>
      )}
      {attendance.length === 0 && cards.length === 0 && <p className="scoreboard-card scoreboard-empty">No featured metrics are configured for {board}.</p>}
    </div>
  );
}

function MetricHistory({ metric, series, cutoff }) {
  const points = historyFor(series, metric.id, cutoff);
  return (
    <section className="scoreboard-card scoreboard-history" aria-label={`${metric.name} history`}>
      <header className="scoreboard-card-header"><h2>{metric.name}</h2><span>{cadenceLabel(metric)}</span></header>
      <p className="scoreboard-history-scope">{cutoff.slice(0, 4)} reports through {shortDate.format(timestamp(cutoff))}</p>
      {points.length ? (
        <>
          <div className="scoreboard-history-trend"><Trend points={points} metric={metric} /></div>
          <div className="scoreboard-table-scroll">
            <table aria-label={`${metric.name} reported values`}>
              <thead><tr><th scope="col">Report date</th><th scope="col">Value</th><th scope="col">Source</th></tr></thead>
              <tbody>
                {[...points].reverse().map((point) => (
                  <tr key={point.date}>
                    <th scope="row"><time dateTime={point.date}>{dateLabel(point.date)}</time></th>
                    <td>{formatValue(point.value, metric.unit)}</td>
                    <td>{point.source || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : <p className="scoreboard-empty">No reports for this metric.</p>}
    </section>
  );
}

function CoachBoard({ metrics, series, cutoff }) {
  const [selected, setSelected] = useState('');
  const year = cutoff.slice(0, 4);
  const yearSeries = useMemo(() => new Map(Array.from(series, ([id, points]) => [id,
    points.filter(({ date }) => date.startsWith(year)),
  ])), [series, year]);
  const current = metrics.find(({ id }) => id === selected) ?? metrics.find(({ id }) => id === 'total-sunday') ?? metrics[0];
  if (!current) return <p className="scoreboard-card scoreboard-empty">No metrics are configured for this scoreboard.</p>;
  return (
    <div className="scoreboard-coach">
      <section className="scoreboard-card scoreboard-coach-metrics" aria-label="All metrics">
        <header className="scoreboard-card-header"><h2>All metrics</h2></header>
        <label className="scoreboard-metric-select">
          <span>Metric history</span>
          <select value={current.id} onChange={(event) => setSelected(event.target.value)}>
            {metrics.map((metric) => <option key={metric.id} value={metric.id}>{metric.name}</option>)}
          </select>
        </label>
        <div className="scoreboard-metric-options" role="group" aria-label="Metric history">
          {metrics.map((metric) => {
            const point = currentReading(metric, yearSeries, cutoff);
            return (
              <button key={metric.id} type="button" aria-pressed={metric.id === current.id} onClick={() => setSelected(metric.id)}>
                <span>{metric.name}<small><ReadingDate point={point} /></small></span>
                <strong><Value point={point} unit={metric.unit} /></strong>
              </button>
            );
          })}
        </div>
      </section>
      <MetricHistory key={current.id} metric={current} series={yearSeries} cutoff={cutoff} />
    </div>
  );
}

export default function Scoreboard({ metrics = [], observations = [], selectedDate, today = selectedDate, access }) {
  const [selectedBoard, setSelectedBoard] = useState(WHOLE_CHURCH_ID);
  const [view, setView] = useState('player');
  const visibleMetrics = useMemo(() => metrics.filter((metric) => access?.finance !== false
    || !isFinanceMetric(metric)), [metrics, access?.finance]);
  const series = useMemo(() => buildReportingSeries(visibleMetrics, observations), [visibleMetrics, observations]);
  const groupedBoards = useMemo(() => groupScoreboards(visibleMetrics), [visibleMetrics]);
  const boards = Array.from(groupedBoards.values());
  const board = groupedBoards.get(selectedBoard) ?? boards[0];
  if (!board || !isReportingDate(selectedDate)) return <p className="scoreboard-card scoreboard-empty">No scoreboard data is available.</p>;
  const comparisonMetrics = [...board.metrics];
  // The Whole Church giving summary can also drill into the weekly reports on its Finance board.
  if (board.id === WHOLE_CHURCH_ID && board.metrics.some(({ id }) => id === 'offering-ytd')
    && !comparisonMetrics.some(({ id }) => id === 'offering')) {
    const weeklyOffering = groupedBoards.get(FINANCE_BOARD.toLowerCase())?.metrics.find(({ id }) => id === 'offering');
    if (weeklyOffering) comparisonMetrics.push(weeklyOffering);
  }
  const attendanceOrder = (id) => ATTENDANCE.includes(id) ? ATTENDANCE.indexOf(id) : ATTENDANCE.length;
  comparisonMetrics.sort((first, second) => attendanceOrder(first.id) - attendanceOrder(second.id));
  return (
    <section className="scoreboard" aria-label="Ministry scoreboards">
      <div className="scoreboard-controls">
        <div className="scoreboard-boards" role="group" aria-label="Ministry">
          {boards.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === board.id} onClick={() => setSelectedBoard(id)}>{label}</button>)}
        </div>
        <div className="scoreboard-modes" role="group" aria-label="Scoreboard view">
          <button type="button" aria-pressed={view === 'player'} onClick={() => setView('player')}>Player Mode</button>
          <button type="button" aria-pressed={view === 'compare'} onClick={() => setView('compare')}>Compare periods</button>
          <button type="button" aria-pressed={view === 'coach'} onClick={() => setView('coach')}>Coach Mode</button>
        </div>
      </div>
      {view === 'coach' && <CoachBoard key={board.id} metrics={board.metrics} series={series} cutoff={selectedDate} />}
      {view === 'compare' && <PeriodComparisons metrics={comparisonMetrics} series={series} cutoff={selectedDate} today={today} />}
      {view === 'player' && <PlayerBoard metrics={board.metrics} series={series} cutoff={selectedDate} board={board.label} />}
    </section>
  );
}
