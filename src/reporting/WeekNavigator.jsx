import React from 'react';
import { isReportingDate } from '../../functions/reporting/model.js';
import { FIRST_REPORTING_DATE, LAST_REPORTING_DATE, reportingWeekNavigation } from './weeks.mjs';
import './weeks.css';

const dateOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
};
const weekDate = new Intl.DateTimeFormat('en-US', dateOptions);
const weekDateWithYear = new Intl.DateTimeFormat('en-US', { ...dateOptions, year: 'numeric' });

function weekDateLabel(date, includeYear) {
  return (includeYear ? weekDateWithYear : weekDate).format(new Date(`${date}T00:00:00Z`));
}

export default function WeekNavigator({ selectedDate, today, onDateChange }) {
  const { start, end, previous, next } = reportingWeekNavigation(selectedDate, today);
  const crossesYear = start.slice(0, 4) !== end.slice(0, 4);

  return (
    <div className="rp-week-navigator" role="group" aria-label="Reporting dates">
      <div className="rp-week-selection">
        <div className="rp-week-summary" aria-live="polite" aria-atomic="true">
          <span className="rp-week-label">Reporting week</span>
          <strong className="rp-week-range">
            <time dateTime={start}>{weekDateLabel(start, crossesYear)}</time>
            {' – '}
            <time dateTime={end}>{weekDateLabel(end, true)}</time>
          </strong>
        </div>
        <div className="rp-week-actions">
          <button type="button" disabled={!previous} onClick={() => onDateChange(previous)}>
            Previous week
          </button>
          <button type="button" disabled={!next} onClick={() => onDateChange(next)}>
            Next week
          </button>
          <button
            type="button"
            className="rp-week-current"
            disabled={selectedDate === today}
            onClick={() => onDateChange(today)}
          >
            This week
          </button>
        </div>
      </div>
      <label className="rp-week-cutoff">
        <span className="rp-week-label">As of date</span>
        <input
          type="date"
          min={FIRST_REPORTING_DATE}
          max={LAST_REPORTING_DATE}
          value={selectedDate}
          onChange={(event) => {
            const date = event.target.value;
            if (isReportingDate(date)) onDateChange(date);
          }}
        />
      </label>
    </div>
  );
}
