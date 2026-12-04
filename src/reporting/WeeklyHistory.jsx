import React from 'react';
import { isMetricDate } from '../../functions/reporting/model.js';
import {
  canEditReportMetric, canViewReportMetric, formatReportValue, reportingHistoryWeeks,
} from './history.mjs';

const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const toDate = (date) => new Date(`${date}T00:00:00Z`);

export default function WeeklyHistory({
  access, metrics, observations, selectedDate, groupPicker, selectedGroup,
  ready, loadError, onCorrect, onOpenScoreboard,
}) {
  const visibleMetrics = metrics.filter((metric) => canViewReportMetric(metric, access));
  const weeks = ready ? reportingHistoryWeeks(visibleMetrics, observations, selectedDate, selectedGroup) : [];
  return (
    <section className="rp-panel rp-weekly-history" aria-labelledby="rp-weekly-history-heading">
      <div className="rp-panel-head">
        <h2 id="rp-weekly-history-heading">Weekly history</h2>
        {groupPicker}
      </div>
      {!ready && !loadError && <p role="status">Loading figures…</p>}
      {weeks.map(({ start, end, cutoff, dates }) => {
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
            {dates.length === 0 && <p className="rp-history-empty">No figures saved for this week.</p>}
            {dates.map(({ date, rows }) => (
              <div className="rp-history-date" key={date}>
                <h4><time dateTime={date}>{dateFormat.format(toDate(date))}</time></h4>
                <ul role="list" aria-label={`Figures saved for ${dateFormat.format(toDate(date))}`}>
                  {rows.map(({ metric, row }) => (
                    <li key={metric.id}>
                      <span>{metric.name}</span>
                      <strong>{formatReportValue(row.value, metric.unit)}</strong>
                      <small>{row.source}</small>
                      {onCorrect && canEditReportMetric(metric, access) && isMetricDate(metric, date) && (
                        <button
                          className="rp-history-action"
                          type="button"
                          aria-label={`Correct ${metric.name} dated ${dateFormat.format(toDate(date))}`}
                          onClick={() => onCorrect(metric, date)}
                        >
                          Correct
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </section>
  );
}
