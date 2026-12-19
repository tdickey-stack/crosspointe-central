import {interval, weekDays} from './presence.mjs';
import {pilotReport} from './reporting.mjs';
import {earliest, historyWeeks} from './dashboard-history.mjs';

const firstSunday = Date.parse(earliest);
const minute = 60_000;
const dayMinutes = 24 * 60;
const guestNetwork = 'fictional-campus-guest';

function* fictionalSnapshots(days, visitsByDate) {
  for (const {date, start, end} of days) {
    const occupied = new Map();
    for (const visit of visitsByDate.get(date) ?? []) {
      // The fixture starts visits after all Chicago DST transitions. Work back
      // from the next local midnight to translate the wall-clock visit time.
      const arrival = end - (dayMinutes - visit.start) * minute;
      const departure = arrival + visit.minutes * minute;
      // The reporting engine measures elapsed time from first to last sighting.
      for (let at = arrival; at <= departure; at += interval) {
        if (!occupied.has(at)) occupied.set(at, []);
        occupied.get(at).push(visit.device);
      }
    }
    for (let at = start; at < end; at += interval) {
      yield {at, network: guestNetwork, complete: true, devices: occupied.get(at) ?? []};
    }
  }
}

export function dashboardWeeks({people, visits}, minimumMinutes = 20) {
  const visitsByDate = new Map();
  for (const visit of visits) {
    if (!visitsByDate.has(visit.date)) visitsByDate.set(visit.date, []);
    visitsByDate.get(visit.date).push(visit);
  }

  return Array.from({length: historyWeeks}, (_, index) => {
    const sunday = new Date(firstSunday + index * 7 * dayMinutes * minute).toISOString().slice(0, 10);
    const days = weekDays(sunday);
    const enrollments = people.flatMap(({id, devices}) => devices.map(device => ({
      device, participant: id, from: days[0].start, until: days[6].end,
      optedIn: true, verifiedAdult: true,
    })));
    const {week, observations} = pilotReport({
      sunday, guestNetwork, enrollments, minimumMinutes,
      snapshots: fictionalSnapshots(days, visitsByDate),
    });
    return {
      week,
      observations: observations.map(observation => ({
        ...observation,
        source: 'Central Connect fictional pilot · ' + minimumMinutes + ' min',
      })),
    };
  });
}
