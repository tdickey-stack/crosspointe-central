import { isReportingDate } from '../../functions/reporting/model.js';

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

export function yearsToLoad(page, date, today = date) {
  const year = Number(date.slice(0, 4));
  const years = [String(year)];
  // January also needs December for the last closed month on Creative.
  const january = date.slice(5, 7) === '01';
  if (year > 1000 && (page === 'scoreboard' || january)) {
    years.push(String(year - 1));
  }
  // An early January reporting week can belong to December of last year,
  // making the year before that necessary for the scoreboard's annual comparisons.
  if (year > 1001 && page === 'scoreboard' && january) {
    years.push(String(year - 2));
  }
  if (date > today) {
    const closedYear = Number(today.slice(0, 4)) - (today.slice(5, 7) === '01' ? 1 : 0);
    for (const required of page === 'scoreboard' ? [closedYear, closedYear - 1] : [closedYear]) {
      if (required >= 1000 && !years.includes(String(required))) years.push(String(required));
    }
  }
  return years;
}
