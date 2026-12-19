import test from 'node:test';
import assert from 'node:assert/strict';
import {fictionalHistory} from './dashboard-history.mjs';

const DAY_MS = 86_400_000;
const FIRST_SUNDAY = Date.UTC(2025, 11, 14);
const history = fictionalHistory();
const {people, visits} = history;
const owners = new Map(people.flatMap(person => person.devices.map(device => [device, person.id])));

test('the offline history is deterministic and spans 52 full weeks', () => {
  assert.deepEqual(fictionalHistory(), history);
  const dates = Array.from({length: 52 * 7}, (_, day) =>
    new Date(FIRST_SUNDAY + day * DAY_MS).toISOString().slice(0, 10));
  assert.equal(dates[0], '2025-12-14');
  assert.equal(dates.at(-1), '2026-12-12');
  assert.deepEqual([...new Set(visits.map(visit => visit.date))], dates);
});

test('every visit belongs to one generated adult and fits the local five-minute slots', () => {
  assert.equal(new Set(people.map(person => person.id)).size, people.length);
  assert.equal(new Set(people.map(person => person.name)).size, people.length);
  let deviceCount = 0;
  for (const person of people) {
    assert.ok(person.devices.length === 1 || person.devices.length === 2);
    assert.ok(person.devices.every(device => /^demo-[a-z0-9]{7}$/.test(device)));
    deviceCount += person.devices.length;
  }
  assert.equal(owners.size, deviceCount);

  const lastEnd = new Map();
  const durations = new Set();
  const observedPeople = new Set();
  const devicesByPersonDay = new Map();
  for (const {device, date, start, minutes} of visits) {
    const id = owners.get(device);
    assert.ok(id);
    assert.ok(start >= 7 * 60 && start % 5 === 0);
    assert.ok(minutes >= 5 && minutes % 5 === 0 && start + minutes <= 22 * 60);
    const deviceDay = `${device}/${date}`;
    if (lastEnd.has(deviceDay)) assert.ok(start - lastEnd.get(deviceDay) >= 10);
    lastEnd.set(deviceDay, start + minutes);
    durations.add(minutes);
    observedPeople.add(id);
    const personDay = `${id}/${date}`;
    const devices = devicesByPersonDay.get(personDay) ?? new Set();
    devices.add(device);
    devicesByPersonDay.set(personDay, devices);
  }

  assert.equal(observedPeople.size, people.length);
  for (const duration of [5, 10, 20, 30, 45, 60, 90]) assert.ok(durations.has(duration));
  assert.ok([...devicesByPersonDay.values()].filter(devices => devices.size === 2).length > 500);
  assert.ok(lastEnd.size < visits.length);
});

test('the history has weekly participation, returning adults, and active named examples', () => {
  const weeks = Array.from({length: 52}, () => Array.from({length: 7}, () => new Set()));
  for (const visit of visits) {
    if (visit.minutes < 20) continue;
    const day = (Date.parse(visit.date) - FIRST_SUNDAY) / DAY_MS;
    weeks[Math.floor(day / 7)][day % 7].add(owners.get(visit.device));
  }

  const seen = new Set();
  const sundayPeople = new Set();
  const totals = weeks.map(days => {
    for (const id of days[0]) sundayPeople.add(id);
    const counts = new Map();
    for (const day of days) {
      for (const id of day) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const arrivals = [...counts.keys()].filter(id => !seen.has(id)).length;
    for (const id of counts.keys()) seen.add(id);
    return {unique: counts.size, arrivals,
      multiple: [...counts.values()].filter(daysPresent => daysPresent > 1).length};
  });

  assert.ok(totals.filter(week => week.unique >= 220 && week.unique <= 420).length >= 48);
  assert.ok(totals.every(week => week.multiple >= week.unique * 0.20));
  assert.ok(weeks.filter(([sunday, ...other]) => other.every(day => day.size <= sunday.size)).length >= 45);
  assert.ok(seen.size - sundayPeople.size >= 50);
  const arrivals = totals.slice(-12).map(week => week.arrivals);
  assert.ok(arrivals.every(count => count >= 5 && count <= 14));
  assert.ok(new Set(arrivals).size >= 5);

  for (const name of ['Jordan Taylor', 'Alex Rivera', 'Casey Lee', 'Riley Stone', 'Sam Brooks']) {
    const {id} = people.find(person => person.name === name);
    assert.ok(weeks.slice(-3).every(([sunday]) => sunday.has(id)));
  }
});
