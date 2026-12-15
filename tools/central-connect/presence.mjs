// Offline pilot. The local adapter supplies one complete snapshot per five-minute
// slot. Only opaque, consented device tokens may cross the adapter boundary.
const minute = 60_000;
export const interval = 5 * minute;
const chicago = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
});

function dayOf(time) {
  const parts = Object.fromEntries(chicago.formatToParts(time).map(p => [p.type, p.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

// The next Chicago midnight can be 23, 24 or 25 hours away.
function midnight(day) {
  const utc = Date.parse(day + 'T00:00:00Z');
  const early = utc + 5 * 60 * minute;
  return dayOf(early) === day ? early : early + 60 * minute;
}

export function weekDays(sunday) {
  const date = new Date(sunday + 'T00:00:00Z');
  if (date.getUTCDay() !== 0 || date.toISOString().slice(0, 10) !== sunday) {
    throw new Error('Expected a Sunday in YYYY-MM-DD format');
  }
  return Array.from({length: 7}, (_, i) => {
    const stamp = offset => new Date(+date + offset * 86400000).toISOString().slice(0, 10);
    return {date: stamp(i), start: midnight(stamp(i)), end: midnight(stamp(i + 1))};
  });
}

function hasToken(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function enrollmentMap(enrollments) {
  const result = new Map();
  for (const entry of enrollments) {
    const {device, participant, from, until} = entry;
    if (!hasToken(device) || !hasToken(participant) || !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(until) || until <= from || result.has(device)) {
      throw new Error('Invalid or ambiguous enrollment');
    }
    // Each enrollment has a distinct token, including after a re-enrollment.
    result.set(device, entry);
  }
  return result;
}

function summary(days) {
  if (days.some(day => !day.complete)) return null;
  const counts = new Map();
  for (const day of days) {
    for (const person of day.people) counts.set(person, (counts.get(person) || 0) + 1);
  }
  const sunday = days[0].people;
  const weekdays = new Set(days.slice(1).flatMap(day => [...day.people]));
  const both = [...sunday].filter(person => weekdays.has(person)).length;
  return {
    unique: counts.size,
    personDays: days.reduce((n, day) => n + day.people.size, 0),
    multipleDays: [...counts.values()].filter(count => count > 1).length,
    sundayOnly: sunday.size - both,
    otherDaysOnly: weekdays.size - both,
    both,
  };
}

export function campusWeek({sunday, guestNetwork, enrollments, snapshots, minimumMinutes = 20}) {
  if (!hasToken(guestNetwork)) throw new Error('Guest network required');
  if (!Number.isInteger(minimumMinutes) || minimumMinutes < 5 ||
      minimumMinutes > 120 || minimumMinutes % 5) throw new Error('Invalid minimum time');
  const known = enrollmentMap(enrollments);
  const days = weekDays(sunday);
  const samples = new Map();
  for (const {at, network, complete, devices} of snapshots) {
    if (network !== guestNetwork) continue;
    if (!Number.isSafeInteger(at) || at % interval) throw new Error('Invalid snapshot slot');
    if (at < days[0].start || at >= days[6].end) continue;
    if (complete !== true || !Array.isArray(devices) || !devices.every(hasToken)) continue;
    const eligible = new Set();
    for (const device of devices) {
      const e = known.get(device);
      if (e?.verifiedAdult === true && e.optedIn === true && at >= e.from && at < e.until) {
        eligible.add(device);
      }
    }
    // Replaying a snapshot is harmless. Contradictory copies block that slot.
    if (samples.has(at)) {
      const previous = samples.get(at);
      if (!previous || previous.size !== eligible.size ||
          [...eligible].some(key => !previous.has(key))) samples.set(at, null);
    } else {
      samples.set(at, eligible);
    }
  }
  const daily = days.map(({date, start, end}) => {
    const people = new Set();
    let streaks = new Map();
    let missing = 0;
    for (let at = start; at < end; at += interval) {
      const seen = samples.get(at);
      if (!seen) missing++;
      const next = new Map();
      for (const device of seen || []) {
        const first = streaks.get(device) ?? at;
        next.set(device, first);
        if (at - first >= minimumMinutes * minute) people.add(known.get(device).participant);
      }
      streaks = next;
    }
    return {date, people, missing, complete: missing === 0};
  });
  return {
    sunday, minimumMinutes,
    days: daily.map(({date, people, missing}) => ({
      date, missingSlots: missing, unique: missing ? null : people.size,
    })),
    totals: summary(daily),
  };
}
