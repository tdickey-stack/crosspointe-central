import { isReportingDate } from '../../functions/reporting/model.js';
import { reportingSunday } from './comparisons.mjs';
import { shiftReportingDays } from './weeks.mjs';

// Local HTML copies can change their fragment without reloading the document.
export function readWorkspaceRoute(url, standalone, today) {
  const [fragment, query] = url.hash.slice(1).split('?');
  const isReporting = standalone
    ? fragment === 'reporting'
    : url.pathname === '/reporting' || url.pathname.startsWith('/reporting/');
  const date = (standalone && new URLSearchParams(query).get('date')) || url.searchParams.get('date');
  return { page: isReporting ? 'reporting' : 'scoreboard', date: isReportingDate(date) ? date : today };
}

export function workspaceUrl(current, { page, date }, standalone) {
  const url = new URL(current.href);
  if (standalone) {
    url.hash = page + '?date=' + date;
  } else {
    url.pathname = '/' + page;
    url.searchParams.set('date', date);
  }
  return url;
}

export function yearsToLoad(page, date) {
  const year = Number(date.slice(0, 4));
  const years = [String(year)];
  // Reporting shows four weeks. Early January can include dates in December.
  const historyStart = shiftReportingDays(reportingSunday(date), -21);
  if (year > 1000 && (page === 'scoreboard' || historyStart < year + '-01-01')) {
    years.push(String(year - 1));
  }
  // An early January reporting week can belong to December of last year,
  // making the year before that necessary for the scoreboard's annual comparisons.
  if (year > 1001 && page === 'scoreboard' && date.slice(5, 7) === '01') {
    years.push(String(year - 2));
  }
  return years;
}
