import React, { useState } from 'react';
import {
  comparePeriods, formatValue, isSnapshotMetric, periodEnd, previousMonthEnd, reportingSunday, supportsComparison, timestamp,
} from './comparisons.mjs';
import { budgetStatus, changeStatus, statusLabels, StatusLabel, StatusNumber } from './ScoreStatus.jsx';
import './comparisons.css';

const dates = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const months = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function ReadDate({ date }) {
  return <time dateTime={date}>{dates.format(timestamp(date))}</time>;
}

function Scope({ start, end }) {
  if (start === end) return <ReadDate date={start} />;
  return <><ReadDate date={start} /> – <ReadDate date={end} /></>;
}

function Coverage({ data, kind, cadence }) {
  if (!data) return 'No matching Sunday';
  if (!data.expected) return 'No reporting Sundays in this period';
  if (kind === 'snapshot') {
    return data.date ? <>Reported <ReadDate date={data.date} /></> : 'No snapshot reported';
  }
  if (kind === 'snapshot-change') {
    if (data.value == null) return `${data.reported} of ${data.expected} snapshots reported`;
    if (data.startsYear) return <>Year opening through <ReadDate date={data.date} /></>;
    return <>Snapshots <Scope start={data.firstSnapshot} end={data.date} /></>;
  }
  if (kind === 'reading') return data.date ? <>Reported <ReadDate date={data.date} /></> : 'No report';
  const unit = cadence === 'weekly' ? 'weeks' : 'months';
  return `${data.reported} of ${data.expected} ${unit} reported`;
}

export function ReadingDelta({ value, prior, unit, comparison, includePercent = false, status }) {
  if (value == null || prior == null) return null;
  const difference = Number((value - prior).toFixed(2));
  const sign = difference < 0 ? '−' : '+';
  const amount = formatValue(Math.abs(difference), unit === 'percent' ? 'count' : unit);
  const points = Math.abs(difference) === 1 ? ' percentage point' : ' percentage points';
  const percent = prior > 0 && unit !== 'percent' && includePercent
    ? Number((Math.abs((value - prior) / prior) * 100).toFixed(1)) : 0;
  return (
    <small className="scoreboard-delta">
      <b><StatusNumber status={status}>{difference ? sign + amount + (unit === 'percent' ? points : '') : 'Flat'}</StatusNumber></b>
      {percent > 0 && <> ({sign}{formatValue(percent, 'percent')})</>} {comparison}
      {status && <span className="scoreboard-sr-only">, {statusLabels[status]}</span>}
    </small>
  );
}

function PeriodMetric({ metric, comparison, period, showName, budget }) {
  const { kind, current, priorYear } = comparison;
  const change = changeStatus(metric, current.value, priorYear?.value);
  const paired = metric.id === 'offering-ytd' && current.date && current.date === budget?.date
    && current.firstSnapshot === budget.firstSnapshot;
  const status = paired ? budgetStatus(current.value, budget.value) : change;
  const summary = kind === 'average' ? (metric.cadence === 'weekly' ? 'Weekly average' : 'Monthly average')
    : kind === 'snapshot-change' ? 'Change in year-to-date total'
      : kind === 'snapshot' ? 'Year-to-date total'
        : period === 'year' ? 'Annual report' : 'Monthly report';
  return (
    <div className="scoreboard-period-metric">
      {showName && <p className="scoreboard-period-name">{metric.name}</p>}
      <p className="scoreboard-period-label">{summary}</p>
      <div className="scoreboard-period-reading">
        <strong><StatusNumber status={status}>{current.value != null ? formatValue(current.value, metric.unit) : '—'}</StatusNumber></strong>
        <StatusLabel status={status} />
        {paired && status && <small>vs. budget</small>}
        <ReadingDelta value={current.value} prior={priorYear?.value} unit={metric.unit}
          comparison="vs. same period last year" status={change} includePercent />
      </div>
      <p className="scoreboard-period-coverage">
        <Scope start={current.start} end={current.end} /> · <Coverage data={current} kind={kind} cadence={metric.cadence} />
      </p>
      <div className="scoreboard-period-prior">
        <p>Last year <b>{priorYear?.value != null ? formatValue(priorYear.value, metric.unit) : '—'}</b></p>
        <p className="scoreboard-period-coverage">
          {priorYear && <><Scope start={priorYear.start} end={priorYear.end} /> · </>}
          <Coverage data={priorYear} kind={kind} cadence={metric.cadence} />
        </p>
      </div>
    </div>
  );
}

export default function PeriodDetails({ metrics, series, cutoff, today }) {
  const hasMonth = metrics.some((metric) => supportsComparison(metric, 'month'));
  const [selectedPeriod, setSelectedPeriod] = useState('month');
  const [full, setFull] = useState(false);
  const [previousMonth, setPreviousMonth] = useState(null);
  const [open, setOpen] = useState(false);
  const period = hasMonth ? selectedPeriod : 'year';
  const monthView = period === 'month';
  const beforeFirstSunday = reportingSunday(cutoff).slice(0, 7) !== cutoff.slice(0, 7);
  const usePreviousMonth = previousMonth ?? (beforeFirstSunday && metrics.some((metric) => metric.cadence === 'weekly'));
  const date = monthView && usePreviousMonth ? previousMonthEnd(cutoff) : cutoff;
  const completeDate = periodEnd(date, period);
  const canShowFull = date < completeDate && completeDate <= today;
  const label = !hasMonth ? 'Yearly comparison'
    : metrics.every((metric) => metric.cadence === 'weekly' && !isSnapshotMetric(metric))
      ? 'Monthly and yearly averages' : 'Monthly and yearly comparisons';
  const rows = open && date <= today ? metrics
    .filter((metric) => supportsComparison(metric, period))
    .map((metric) => ({
      metric,
      comparison: comparePeriods(metric, series.get(metric.id) ?? [], date, period, canShowFull && full),
    })) : [];
  const budget = rows.find(({ metric }) => metric.id === 'budget-ytd')?.comparison.current;
  return (
    <details className="scoreboard-periods" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && (
        <div className="scoreboard-period-body">
          <div className="scoreboard-period-controls">
            {hasMonth && (
              <div className="scoreboard-modes" role="group" aria-label="Comparison period">
                {['month', 'year'].map((id) => (
                  <button key={id} type="button" aria-pressed={period === id} onClick={() => {
                    setSelectedPeriod(id);
                    setFull(false);
                  }}>{id === 'month' ? 'Month' : 'Year'}</button>
                ))}
              </div>
            )}
            {monthView && <button className="scoreboard-period-option" type="button"
              aria-pressed={usePreviousMonth} onClick={() => setPreviousMonth(!usePreviousMonth)}>Previous month</button>}
            {canShowFull && <label className="scoreboard-period-option">
              <input type="checkbox" checked={full} onChange={(event) => setFull(event.target.checked)} />
              Show full {period}
            </label>}
          </div>
          <p className="scoreboard-period-scope" aria-live="polite">
            {monthView ? months.format(timestamp(date)) : date.slice(0, 4)}
          </p>
          {date > today ? <p className="scoreboard-period-coverage">Select today or an earlier date to compare reports.</p>
            : <div className="scoreboard-period-grid">
              {rows.map(({ metric, comparison }) => (
                <PeriodMetric key={metric.id} metric={metric} comparison={comparison} budget={budget} period={period} showName={metrics.length > 1} />
              ))}
            </div>}
        </div>
      )}
    </details>
  );
}
