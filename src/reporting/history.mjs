import { isFinanceMetric, isReportingDate, planningCenterSource } from '../../functions/reporting/model.js';
import { reportingSunday } from './comparisons.mjs';
import { LAST_REPORTING_DATE, shiftReportingDays } from './weeks.mjs';

const sundayAttendance = new Set([
  'first-service', 'second-service', 'children', 'children-check-ins', 'children-volunteers', 'combined-worship', 'total-sunday',
]);

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const currencyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const cadenceLabels = { annual: 'Annual', monthly: 'Monthly', weekly: 'Weekly' };

export function reportGroup(metric) {
  return sundayAttendance.has(metric.id) ? 'Sunday attendance' : metric.ministry;
}

export function reportCadenceLabel(metric) {
  if (metric.cadence === 'monthly' && planningCenterSource(metric) === 'Planning Center Groups') return 'Weekly snapshot';
  return cadenceLabels[metric.cadence] || metric.cadence;
}

export function canViewReportMetric(metric, access) {
  return access.finance === true || !isFinanceMetric(metric);
}

export function canEditReportMetric(metric, access) {
  return access.edit && !metric.derived && (!isFinanceMetric(metric) || access.financeEdit);
}

export function formatReportValue(value, unit) {
  if (unit === 'currency') return currencyFormat.format(value);
  return numberFormat.format(value) + (unit === 'percent' ? '%' : '');
}

export function childrenAttendanceDifference(attendance, checkIns) {
  if (!attendance || !checkIns) return 'Difference unavailable';
  const difference = checkIns.value - attendance.value;
  if (difference === 0) return 'Counts match';
  return `${formatReportValue(Math.abs(difference), 'count')} ${difference > 0 ? 'more' : 'fewer'} check-ins`;
}

export function reportingHistoryWeeks(metrics, observations, cutoff, group) {
  const weeks = [];
  const weeksByStart = new Map();
  let start = reportingSunday(cutoff);
  for (let index = 0; index < 4 && (index === 0 || isReportingDate(start)); index++) {
    const saturday = shiftReportingDays(start, 6);
    const end = isReportingDate(saturday) ? saturday : LAST_REPORTING_DATE;
    const dates = new Map();
    weeksByStart.set(start, dates);
    weeks.push({ start, end, cutoff: end < cutoff ? end : cutoff, dates });
    start = shiftReportingDays(start, -7);
  }
  const byId = new Map(metrics.filter((metric) => reportGroup(metric) === group)
    .map((metric, order) => [metric.id, { metric, order }]));
  const earliest = weeks.at(-1).start;
  for (const row of observations) {
    const definition = byId.get(row.metricId);
    if (!definition || !Number.isFinite(row.value) || row.date < earliest ||
        row.date > cutoff || !isReportingDate(row.date)) continue;
    const dates = weeksByStart.get(reportingSunday(row.date));
    if (!dates.has(row.date)) dates.set(row.date, []);
    dates.get(row.date).push({ row, ...definition });
  }
  return weeks.map(({ dates, ...week }) => ({
    ...week,
    dates: Array.from(dates, ([date, rows]) => ({ date, rows: rows.sort((a, b) => a.order - b.order) }))
      .sort((a, b) => b.date.localeCompare(a.date)),
  }));
}
