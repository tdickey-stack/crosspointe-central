import { isReportingDate } from '../../functions/reporting/model.js';

export const FIRST_REPORTING_DATE = '1000-01-01';
export const LAST_REPORTING_DATE = '9999-12-31';

function utcDate(date) {
  return new Date(`${date}T00:00:00Z`);
}

export function shiftReportingDays(date, days) {
  const result = utcDate(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().split('T')[0];
}

export function reportingWeekEnd(date, today) {
  const saturday = shiftReportingDays(date, 6 - utcDate(date).getUTCDay());
  return utcDate(saturday) > utcDate(today) ? today : saturday;
}

export function reportingWeekNavigation(date, today) {
  const weekday = utcDate(date).getUTCDay();
  const start = shiftReportingDays(date, -weekday);
  const end = shiftReportingDays(date, 6 - weekday);
  const previousEnd = shiftReportingDays(start, -1);
  const previousStart = shiftReportingDays(start, -7);
  const previousCutoff = previousStart <= today && today < previousEnd ? today : previousEnd;
  const next = shiftReportingDays(start, 7);
  return {
    start,
    end,
    previous: isReportingDate(previousCutoff) ? previousCutoff : null,
    next: isReportingDate(next) && next <= today ? reportingWeekEnd(next, today) : null,
  };
}
