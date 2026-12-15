import React from 'react';
import { ReadingNote, ServiceList } from './ReportDetails.jsx';
import { isMetricDate } from '../../functions/reporting/model.js';
import {
  canEditReportMetric, canViewReportMetric, childrenAttendanceDifference, formatReportValue, reportingHistoryWeeks,
} from './history.mjs';

const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const toDate = (date) => new Date(`${date}T00:00:00Z`);

function HistoryDate({ rows, date, compareChildren, attendanceMetric, checkInsMetric, access, onCorrect }) {
  const title = dateFormat.format(toDate(date));
  const attendance = rows.find(({ metric }) => metric.id === 'children');
  const checkIns = rows.find(({ metric }) => metric.id === 'children-check-ins');
  const showComparison = compareChildren && (attendance || checkIns);
  const displayedRows = showComparison && !(attendance && checkIns) ? rows.flatMap((entry) => {
    if (entry === attendance) return [entry, { metric: checkInsMetric }];
    if (entry === checkIns) return [{ metric: attendanceMetric }, entry];
    return [entry];
  }) : rows;
  return (
    <div className="rp-history-date">
      <h4>
        <time dateTime={date}>{title}</time>
        {showComparison && <span>Children’s attendance · {childrenAttendanceDifference(attendance?.row, checkIns?.row)}</span>}
      </h4>
      <ul role="list" aria-label={`Figures saved for ${title}`}>
        {displayedRows.map(({ metric, row }) => (
          <li key={metric.id}>
            <span>{metric.name}<ReadingNote row={row} />
              {showComparison && metric.id === 'children' && <small>Includes adults serving</small>}
              {showComparison && metric.id === 'children-check-ins' && <small>Children only</small>}
            </span>
            {row ? <strong>{formatReportValue(row.value, metric.unit)}</strong> : <small>Not reported</small>}
            <small>{row?.source}</small>
            {row && onCorrect && canEditReportMetric(metric, access) && isMetricDate(metric, date) && (
              <button
                className="rp-history-action"
                type="button"
                aria-label={`Correct ${metric.name} dated ${title}`}
                onClick={() => onCorrect(metric, date)}
              >
                Correct
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function WeeklyHistory({
  access, metrics, observations, services = [], selectedDate, groupPicker, selectedGroup,
  ready, loadError, onCorrect, onOpenScoreboard,
}) {
  const visibleMetrics = metrics.filter((metric) => canViewReportMetric(metric, access));
  const weeks = ready ? reportingHistoryWeeks(visibleMetrics, observations, selectedDate, selectedGroup) : [];
  const attendanceMetric = visibleMetrics.find(({ id }) => id === 'children');
  const checkInsMetric = visibleMetrics.find(({ id }) => id === 'children-check-ins');
  return (
    <section className="rp-panel rp-weekly-history" aria-labelledby="rp-weekly-history-heading">
      <div className="rp-panel-head">
        <h2 id="rp-weekly-history-heading">Weekly history</h2>
        {groupPicker}
      </div>
      {!ready && !loadError && <p role="status">Loading figures…</p>}
      {weeks.map(({ start, end, cutoff, dates }) => {
        const extra = selectedGroup === 'Sunday attendance' ?
          services.filter(({ date }) => date >= start && date <= cutoff) : [];
        const title = dateFormat.formatRange(toDate(start), toDate(end));
        return (
          <section className="rp-history-week" aria-labelledby={`rp-week-${start}`} key={start}>
            <header>
              <div>
                <h3 id={`rp-week-${start}`}>{title}</h3>
                {cutoff < end && <small>Through {dateFormat.format(toDate(cutoff))}</small>}
              </div>
              {onOpenScoreboard && access.scoreboardView && (
                <button
                  className="rp-history-action"
                  type="button"
                  aria-label={`View scoreboard for ${title}`}
                  onClick={() => onOpenScoreboard(cutoff)}
                >
                  View scoreboard
                </button>
              )}
            </header>
            {extra.length > 0 && <><h4>Special services</h4><ServiceList services={extra} /></>}
            {dates.length === 0 && !extra.length && <p className="rp-history-empty">No figures saved for this week.</p>}
            {dates.map(({ date, rows }) => (
              <HistoryDate key={date} {...{ rows, date, attendanceMetric, checkInsMetric, access, onCorrect }}
                compareChildren={date === start && !!attendanceMetric && !!checkInsMetric} />
            ))}
          </section>
        );
      })}
    </section>
  );
}
