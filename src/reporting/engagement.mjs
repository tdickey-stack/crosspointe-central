import { reportingSunday } from './comparisons.mjs';
import { shiftReportingDays } from './weeks.mjs';

export function sum(rows, key) {
  return rows.reduce((value, row) => value + row[key], 0);
}

export function retention(rows, through, days) {
  const end = shiftReportingDays(through, -days);
  const eligible = rows.filter(({ date }) => date <= end);
  return { total: sum(eligible, 'first'), returned: sum(eligible, 'd' + days), eligible };
}

export function ministryReadings(reports, cutoff, scope) {
  const history = reports.filter((item) => item.cohorts);
  const latest = history.map((item) => item.through).sort().at(-1);
  if (!latest) return null;
  const through = latest < cutoff ? latest : cutoff;
  const week = reportingSunday(cutoff);
  const year = cutoff.slice(0, 4);
  const all = history.flatMap((item) => item.cohorts)
    .filter((row) => row.scope === scope && row.date <= through);
  const attendance = history.flatMap((item) => item.attendance ?? item.cohorts)
    .filter((row) => row.date <= through && (scope === 'students' ? row.scope !== 'children' : row.scope === scope));
  const weekReported = attendance.some(({ date }) => date >= week);
  const yearReported = attendance.some(({ date }) => date.startsWith(year));
  const first = all.filter(({ date }) => date >= week);
  const ytd = all.filter(({ date }) => date.startsWith(year));
  const months = new Map();
  const recent = shiftReportingDays(through, -364);
  for (const row of all) {
    if (row.date < recent) continue;
    const key = row.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(row);
  }
  const crossover = shiftReportingDays(week, 3) <= through
    ? history.flatMap((item) => item.crossover).find((row) => row.date === week) : null;
  return { through, week, first, ytd, months, crossover, weekReported, yearReported, recent: [...months.values()].flat() };
}

export function planReport(reports, cutoff) {
  return reports.filter((item) => item.plans && item.date <= cutoff)
    .sort((a, b) => a.date.localeCompare(b.date)).at(-1);
}
