import React, { useId, useMemo, useState } from 'react';
import {
  comparePeriods, formatValue, periodEnd, previousMonthEnd, supportsComparison, timestamp,
} from './comparisons.mjs';
import './comparisons.css';

const periods = [['week', 'Week'], ['month', 'Month'], ['year', 'Year']];
const dates = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const months = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateLabel = (date) => dates.format(timestamp(date));

function ComparisonDate({ date }) {
  return <time dateTime={date}>{dateLabel(date)}</time>;
}

function Scope({ start, end }) {
  if (start === end) return <ComparisonDate date={start} />;
  return <><ComparisonDate date={start} /> – <ComparisonDate date={end} /></>;
}

function ComparisonCoverage({ data, kind, cadence }) {
  if (!data) return 'No matching Sunday';
  if (!data.expected) return 'No reporting Sundays in this period';
  if (kind === 'snapshot') {
    return data.date ? <>Reported <ComparisonDate date={data.date} /></> : 'No snapshot reported';
  }
  if (kind === 'snapshot-change') {
    if (data.value == null) return `${data.reported} of ${data.expected} snapshots reported`;
    if (data.startsYear) return <>Year opening through <ComparisonDate date={data.date} /></>;
    return <>Snapshots <Scope start={data.firstSnapshot} end={data.date} /></>;
  }
  if (kind === 'reading' && data.date) return <>Reported <ComparisonDate date={data.date} /></>;
  const unit = cadence === 'weekly' ? 'weeks' : cadence === 'monthly' ? 'months' : 'periods';
  return kind === 'average' ? `${data.reported} of ${data.expected} ${unit} reported` : 'No report';
}

function differenceLabel(value, baseline, unit) {
  if (value == null || baseline == null) return null;
  const difference = Number((value - baseline).toFixed(2));
  if (!difference) return 'No change';
  const sign = difference > 0 ? '+' : '−';
  const amount = formatValue(Math.abs(difference), unit === 'percent' ? 'count' : unit);
  const change = sign + amount;
  if (unit === 'percent') return change + (Math.abs(difference) === 1 ? ' percentage point' : ' percentage points');
  if (baseline <= 0) return change;
  const percent = Math.abs((value - baseline) / baseline * 100).toLocaleString('en-US', {maximumFractionDigits: 1});
  return change + ' (' + sign + percent + '%)';
}

function ComparisonBar({ value, low, high, current }) {
  if (value == null) return null;
  const scale = (difference) => high === low ? 0 : difference / (high - low) * 100;
  const zero = scale(-low);
  return (
    <div className="scoreboard-comparison-bar" aria-hidden="true">
      {low < 0 && high > 0 && <span className="scoreboard-comparison-zero" style={{ left: `${zero}%` }} />}
      {value !== 0 && <span className={current ? 'scoreboard-comparison-fill is-current' : 'scoreboard-comparison-fill'}
        style={{ left: `${scale(Math.min(0, value) - low)}%`, width: `${scale(Math.abs(value))}%` }} />}
    </div>
  );
}

function ComparisonMetric({ metric, comparison, period }) {
  const { kind, current, priorWeek, priorYear } = comparison;
  const entries = [[period === 'week' ? 'Selected week' : 'Selected period', current]];
  if (period === 'week') entries.push(['Previous week', priorWeek]);
  entries.push(['Same period last year', priorYear]);
  const reportedValues = entries.map(([, data]) => data?.value).filter((value) => value != null);
  const low = Math.min(0, ...reportedValues);
  const high = Math.max(0, ...reportedValues);
  const summary = kind === 'average' ? (metric.cadence === 'weekly' ? 'Weekly average' : 'Monthly average')
    : kind === 'snapshot-change' ? 'Change in year-to-date total'
      : kind === 'snapshot' ? 'Year-to-date total'
        : period === 'year' ? 'Annual report' : period === 'month' ? 'Monthly report' : 'Weekly report';
  return (
    <article className="scoreboard-comparison-metric">
      <header>
        <h3>{metric.name}</h3>
        <p>{summary}</p>
      </header>
      <dl>
        {entries.map(([label, data], index) => {
          const delta = index > 0 ? differenceLabel(current.value, data?.value, metric.unit) : null;
          return (
            <div className="scoreboard-comparison-row" key={label}>
              <dt>{label}{data && <small><Scope start={data.start} end={data.end} /></small>}</dt>
              <dd>
                <strong>{data?.value != null ? formatValue(data.value, metric.unit) : '—'}</strong>
                <ComparisonBar value={data?.value} low={low} high={high} current={index === 0} />
                <small><ComparisonCoverage data={data} kind={kind} cadence={metric.cadence} /></small>
                {delta && <small className="scoreboard-comparison-delta">{delta === 'No change' ? delta : 'Change ' + delta}</small>}
              </dd>
            </div>
          );
        })}
      </dl>
    </article>
  );
}

export default function PeriodComparisons({ metrics, series, cutoff, today }) {
  const titleId = useId();
  const [period, setPeriod] = useState('week');
  const [full, setFull] = useState(false);
  const [previousMonth, setPreviousMonth] = useState(false);
  const date = period === 'month' && previousMonth ? previousMonthEnd(cutoff) : cutoff;
  const completeDate = periodEnd(date, period);
  const canShowFull = period !== 'week' && date < completeDate && completeDate <= today;
  const useFull = canShowFull && full;
  const rows = useMemo(() => date <= today ? metrics
    .filter((metric) => supportsComparison(metric, period))
    .map((metric) => ({
      metric,
      comparison: comparePeriods(metric, series.get(metric.id) ?? [], date, period, useFull),
    })) : [], [metrics, series, date, today, period, useFull]);
  const monthLabel = months.format(timestamp(date));
  const noReportingSundays = period === 'month' && rows.some(({ metric, comparison }) =>
    metric.cadence === 'weekly' && comparison.current.expected === 0);
  const note = period === 'week'
    ? 'Reporting weeks start on Sunday. Last year uses the same numbered reporting Sunday.'
    : 'Partial periods match elapsed Sundays for weekly reports and calendar dates for other reports. Averages use available reports.';
  return (
    <section className="scoreboard-card scoreboard-comparisons" aria-labelledby={titleId}>
      <header className="scoreboard-comparison-header">
        <div>
          <h2 id={titleId}>Period comparisons</h2>
          <p>{note}</p>
          {period === 'month' && <p className="scoreboard-comparison-date" aria-live="polite">
            {monthLabel}{noReportingSundays && <> · No reporting Sundays through <ComparisonDate date={date} /></>}
          </p>}
        </div>
        <div className="scoreboard-comparison-controls">
          <div className="scoreboard-modes" role="group" aria-label="Comparison period">
            {periods.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={period === id} onClick={() => {
                setPeriod(id);
                setFull(false);
              }}>{label}</button>
            ))}
          </div>
          {period === 'month' && <button className="scoreboard-comparison-month" type="button"
            aria-pressed={previousMonth} onClick={() => setPreviousMonth(!previousMonth)}>
            Previous month
          </button>}
          {canShowFull && <label className="scoreboard-comparison-full">
            <input type="checkbox" checked={useFull} onChange={(event) => setFull(event.target.checked)} />
            Show full {period}
          </label>}
        </div>
      </header>
      {date > today ? <p className="scoreboard-empty">Select today or an earlier date to compare reports.</p>
        : rows.length === 0 ? <p className="scoreboard-empty">This ministry has no measures reported for this period.</p>
          : <div className="scoreboard-comparison-grid">
            {rows.map(({ metric, comparison }) => <ComparisonMetric key={metric.id} {...{ metric, comparison, period }} />)}
          </div>}
    </section>
  );
}
