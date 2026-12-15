import {campusWeek} from './presence.mjs';

// Proposed measures for the offline pilot only. Never add to Total Sunday.
const fields = [
  ['unique', 'connect-weekly-adults', 'Unique adults'],
  ['multipleDays', 'connect-multiple-days', 'Adults seen on multiple days'],
  ['personDays', 'connect-person-days', 'Person-days on campus'],
  ['sundayOnly', 'connect-sunday-only', 'Sunday only'],
  ['both', 'connect-sunday-and-other', 'Sunday and another day'],
  ['otherDaysOnly', 'connect-other-days-only', 'Monday–Saturday only'],
];
export const measures = fields.map(([, id, name]) => ({
  id, name, ministry: 'Campus Presence', boards: ['Campus Presence'],
  featured: false, unit: 'count', cadence: 'weekly',
}));

// A complete Sunday–Saturday window only becomes reportable on Saturday.
// Never export raw inputs, arbitrary source strings or individual histories.
export function pilotReport(input) {
  const week = campusWeek(input);
  const observations = week.totals ? fields.map(([key, metricId]) => ({
    metricId,
    date: week.days[6].date,
    value: week.totals[key],
    source: 'Central Connect pilot · ' + week.minimumMinutes + ' min',
  })) : [];
  return {week, observations};
}
