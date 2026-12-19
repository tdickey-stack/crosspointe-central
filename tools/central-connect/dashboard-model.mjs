// The fixture contains uninterrupted, fully observed sessions in Chicago time.
// Work with calendar labels here. Only the weekly bridge needs actual instants.
import {earliest, latest} from './dashboard-history.mjs';
export {earliest, latest};
export const minimums = [10, 15, 20, 30, 45, 60];
const dayMs = 86400000;
export const shift = (date, days) => new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
export const weekday = date => new Date(date).getUTCDay();
export const length = ({start, end}) => 1 + (Date.parse(end) - Date.parse(start)) / dayMs;
export const trailing = weeks => ({start: shift(latest, 1 - weeks * 7), end: latest});
export function previous(range) {
  const start = shift(range.start, -length(range));
  return start < earliest ? null : {start, end: shift(range.start, -1)};
}

export const frequency = [
  {label: '1 day', min: 1, max: 1},
  {label: '2–3 days', min: 2, max: 3},
  {label: '4–7 days', min: 4, max: 7},
  {label: '8+ days', min: 8, max: Infinity},
];

export function indexHistory({people, visits}, minimum) {
  const devices = new Map();
  const days = new Map();
  for (const source of people) {
    const person = {...source, visits: []};
    for (const device of person.devices) devices.set(device, person);
  }
  for (const visit of visits) {
    // Never pool sub-threshold minutes across devices or reconnects.
    if (visit.minutes < minimum) continue;
    const person = devices.get(visit.device);
    if (!days.has(visit.date)) days.set(visit.date, new Set());
    days.get(visit.date).add(person);
    person.visits.push(visit);
    if (!person.first || visit.date < person.first) person.first = visit.date;
  }
  return {days, minimum};
}

export function summarize({days}, {start, end}) {
  const rows = new Map();
  const weekdays = Array(7).fill(0);
  const totals = {unique: 0, firstSeen: 0, returning: 0, personDays: 0,
    multipleDays: 0, sundayOnly: 0, both: 0, otherDaysOnly: 0};
  for (let date = start; date <= end; date = shift(date, 1)) {
    const dow = weekday(date);
    for (const person of days.get(date) || []) {
      if (!rows.has(person.id)) rows.set(person.id, {
        person, count: 0, firstSeen: person.first >= start, sunday: false, other: false,
      });
      const row = rows.get(person.id);
      row.count++;
      if (row.firstSeen && row.count === 2) row.second = date;
      row.last = date;
      row[dow ? 'other' : 'sunday'] = true;
      totals.personDays++;
      weekdays[dow]++;
    }
  }
  const distribution = frequency.map(() => 0);
  for (const row of rows.values()) {
    totals.unique++;
    totals[row.firstSeen ? 'firstSeen' : 'returning']++;
    if (row.count > 1) totals.multipleDays++;
    totals[row.sunday ? (row.other ? 'both' : 'sundayOnly') : 'otherDaysOnly']++;
    distribution[frequency.findIndex(band => row.count <= band.max)]++;
  }
  return {start, end, totals, rows: [...rows.values()], distribution, weekdays};
}

// Give everyone the full follow-up window, even when an early return is known.
// The second qualifying calendar day excludes reconnects and other devices.
export function returnRates({end, rows}) {
  const arrivals = rows.filter(row => row.firstSeen);
  return [7, 30, 60, 90].map(days => {
    const cutoff = shift(end, -days);
    const eligible = arrivals.filter(row => row.person.first <= cutoff);
    const returned = eligible.filter(row => row.second && row.second <= shift(row.person.first, days));
    return {days, eligible: eligible.length, returned: returned.length, pending: arrivals.length - eligible.length,
      rate: eligible.length ? (100 * returned.length / eligible.length).toFixed(1) + '%' : null};
  });
}

export function returnsCSV(current, minimum) {
  const header = 'Source,Start (Central),Through (Central),Minimum minutes,Window days,Eligible adults,Returned adults,Pending adults,Return rate';
  return [header, ...returnRates(current).map(r => ['Central Connect fictional', current.start, current.end,
    minimum, r.days, r.eligible, r.returned, r.pending, r.rate ?? ''].join(',')), ''].join('\r\n');
}

function bucketEnd(start, unit) {
  if (unit === 'day') return start;
  if (unit === 'week') return shift(start, 6 - weekday(start));
  const nextMonth = new Date(start);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 1);
  return shift(nextMonth.toISOString(), -1);
}

// Count distinct people anew for each bucket and its equal-length comparison.
// Partial weeks/months are clipped to the exact selected dates.
export function series(index, range, unit) {
  const result = [];
  const offset = previous(range) ? -length(range) : null;
  for (let start = range.start; start <= range.end;) {
    const boundary = bucketEnd(start, unit);
    const end = boundary < range.end ? boundary : range.end;
    const {totals} = summarize(index, {start, end});
    const prior = offset && summarize(index, {start: shift(start, offset), end: shift(end, offset)}).totals;
    result.push({start, end, totals, prior});
    start = shift(end, 1);
  }
  return result;
}

const columns = ['unique', 'firstSeen', 'returning', 'personDays', 'multipleDays', 'sundayOnly', 'both', 'otherDaysOnly'];
export function csv(current, buckets, unit, minimum) {
  const header = 'Source,Period,Start (Central),End (Central),Minimum minutes,Unique adults,First seen,Returning,Person-days,Multiple days,Sunday only,Sunday and another day,Monday-Saturday only';
  const row = (label, {start, end, totals}) =>
    ['Central Connect fictional', label, start, end, minimum, ...columns.map(key => totals[key])].join(',');
  return [header, row('Full range', current), ...buckets.map(bucket => row(unit, bucket)), ''].join('\r\n');
}
