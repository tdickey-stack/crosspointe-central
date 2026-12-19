// A reproducible campus history for the offline dashboard. Every name, device,
// and visit is generated here. Times are Chicago wall-clock minutes.
const FIRST_SUNDAY = Date.UTC(2025, 11, 14);
const DAY_MS = 86_400_000;
export const historyWeeks = 52;
export const earliest = dateAt(0);
export const latest = dateAt(historyWeeks * 7 - 1);
const END_OF_VISITS = 22 * 60;

const EXAMPLE_NAMES = ['Jordan Taylor', 'Alex Rivera', 'Casey Lee', 'Riley Stone', 'Sam Brooks'];
const FIRST_NAMES = `Adrian Aisha Alana Alec Amara Amy Andre Angela Anthony Aria Aubrey Avery
  Bailey Beth Blair Caleb Cameron Carmen Charles Chloe Chris Claire Colin Dani Daniel David
  Denise Drew Elena Eli Elise Elliot Emily Emma Erin Esther Eva Evan Felicia Fionna Gabe Grace
  Hannah Harper Isaac Ivy Jalen Jamie Jasmine Jayden Jesse Jin Joel Jonah Joseph Joy Julia Kelsey
  Kendall Leo Leslie Liam Lila Logan Lucas Lucy Mae Malcolm Mara Mateo Maya Micah Miriam Morgan
  Naomi Nat Nia Noah Nora Owen Parker Pat Quinn Reese Robin Rowan Ruby Sage Sasha Serena Sharon
  Simon Skyler Sophia Tessa Theo Toni Val Vivian Wesley Zoe`.split(/\s+/);
const LAST_NAMES = `Abbott Adams Allen Almeida Alvarez Anderson Bailey Baker Bennett Bishop
  Brooks Brown Campbell Carter Chang Chen Clark Cole Cruz Davis Diaz Ellis Evans Flores Ford
  Foster Garcia Gordon Grant Green Hall Harris Hayes Hill Howard Hughes Ibrahim James Johnson
  Kelly Kim King Lane Lee Lewis Lin Long Lopez Martin Miller Moore Morgan Moreno Morris Nguyen
  Ortiz Park Patel Perez Price Reed Reedman Reyes Rivera Robinson Rose Ross Sanchez Scott Shah
  Shaw Singh Smith Soto Stewart Stone Taylor Thomas Tran Turner Walker Ward Washington Watson
  White Wilson Wong Wright Young Zhang`.split(/\s+/);

// Sunday probability followed by Monday–Saturday probabilities.
const REGULAR = [0.86, 0.06, 0.12, 0.34, 0.13, 0.06, 0.14];
const OCCASIONAL = [0.42, 0.07, 0.09, 0.18, 0.09, 0.04, 0.10];
const WEEKDAY = [0, 0.17, 0.23, 0.53, 0.21, 0.10, 0.23];
const RETURNING = [0.35, 0.04, 0.07, 0.20, 0.07, 0.04, 0.09];
const ARRIVAL_DAYS = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 3, 4, 5, 6];

const HOLIDAY_SUNDAYS = new Map([
  ['2025-12-21', 1.13], ['2025-12-28', 0.72],
  ['2026-04-05', 1.20], ['2026-05-24', 0.80],
  ['2026-07-05', 0.73], ['2026-09-06', 0.84],
  ['2026-11-29', 0.74], ['2026-12-06', 1.08],
]);
const WEDNESDAY_EVENTS = new Set([
  '2026-01-14', '2026-02-11', '2026-03-18', '2026-04-22', '2026-06-10',
  '2026-08-19', '2026-09-16', '2026-10-21', '2026-12-09',
]);
const SATURDAY_EVENTS = new Set([
  '2026-02-07', '2026-03-28', '2026-05-02', '2026-08-08', '2026-10-24', '2026-12-05',
]);

const START_TIMES = [
  [485, 525, 560, 565, 575, 640, 660, 670],
  [510, 710, 960, 1090], [535, 715, 1005, 1090, 1110],
  [530, 725, 955, 1055, 1080, 1080, 1095, 1110, 1125],
  [505, 725, 985, 1080, 1110], [520, 720, 985, 1080],
  [505, 540, 570, 585, 615, 675, 785, 1050],
];
const BRIEF_VISITS = [5, 10, 15, 15, 20, 20, 25, 25, 30, 35, 40];
const SUNDAY_VISITS = [45, 50, 55, 60, 65, 70, 75, 80, 90, 95, 105, 125, 150];
const OTHER_VISITS = [30, 35, 40, 40, 45, 45, 50, 55, 60, 70, 75, 90, 105, 120];

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 0x1_0000_0000;
  };
}

function pick(items, random) {
  return items[Math.floor(random() * items.length)];
}

function dateAt(offset) {
  return new Date(FIRST_SUNDAY + offset * DAY_MS).toISOString().slice(0, 10);
}

function weekFootTraffic(dates, index, random) {
  const [sunday, , , wednesday, , , saturday] = dates;
  const holiday = HOLIDAY_SUNDAYS.get(sunday) ?? 1;
  const summer = index >= 26 && index <= 34 ? 0.87 : 1;
  const trend = 0.94 + index * 0.0025;
  const weekdayHoliday = ['2025-12-24', '2025-12-31', '2026-11-25'].includes(wednesday) ? 0.64 : 1;
  const wednesdayEvent = WEDNESDAY_EVENTS.has(wednesday) ? 1.75 : 1;
  const saturdayEvent = SATURDAY_EVENTS.has(saturday) ? 2.15 : 1;
  return [holiday, 1, 1, weekdayHoliday * wednesdayEvent, weekdayHoliday, 1, saturdayEvent]
    .map(factor => factor * summer * trend * (0.88 + random() * 0.24));
}

function recordVisit(visits, devices, date, day, random, firstVisit) {
  const start = pick(START_TIMES[day], random) + 5 * (Math.floor(random() * 7) - 3);
  const durationOptions = day === 0 ? SUNDAY_VISITS : OTHER_VISITS;
  const brief = random() < (day === 0 ? 0.14 : 0.29);
  const minutes = firstVisit ? 50 + 5 * Math.floor(random() * 14)
    : pick(brief ? BRIEF_VISITS : durationOptions, random);
  const mainDevice = devices.length === 2 && random() < 0.20 ? 1 : 0;
  const device = devices[mainDevice];
  visits.push({device, date, start, minutes});

  if (devices.length === 2 && random() < 0.31) {
    const delay = pick([0, 5, 10], random);
    visits.push({device: devices[1 - mainDevice], date, start: start + delay,
      minutes: Math.max(5, minutes - delay)});
  }

  // A second stop is a separate connection even when it uses the same device.
  if (random() < 0.075) {
    const laterStart = start + minutes + pick([20, 25, 30, 45, 60], random);
    const laterMinutes = pick([10, 15, 25, 30, 45, 50, 65], random);
    if (laterStart + laterMinutes <= END_OF_VISITS) {
      visits.push({device, date, start: laterStart, minutes: laterMinutes});
    }
  }
}

export function fictionalHistory() {
  const rosterRandom = randomFrom(0x4b6e14d8);
  const visitRandom = randomFrom(0x2c372ad1);
  const availableNames = FIRST_NAMES.flatMap(first => LAST_NAMES.map(last => `${first} ${last}`))
    .filter(name => !EXAMPLE_NAMES.includes(name));
  const people = [];
  const schedules = [];
  const visits = [];

  function addPerson(days, joinWeek = 0, name) {
    if (!name) {
      const index = Math.floor(rosterRandom() * availableNames.length);
      name = availableNames[index];
      availableNames[index] = availableNames.at(-1);
      availableNames.pop();
    }
    const id = `adult-${people.length + 1}`;
    const deviceCount = rosterRandom() < 0.18 ? 2 : 1;
    const devices = Array.from({length: deviceCount}, () => {
      const token = (rosterRandom() * 0x1_0000_0000).toString(36).padStart(7, '0');
      return `demo-${token}`;
    });
    const person = {id, name, devices};
    people.push(person);
    schedules.push({person, days, joinWeek, firstDay: days === RETURNING ? pick(ARRIVAL_DAYS, visitRandom) : -1,
      longTerm: visitRandom() < 0.22, weekdayInterest: 0.68 + visitRandom() * 0.64});
  }

  for (const name of EXAMPLE_NAMES) addPerson(REGULAR, 0, name);
  for (const [days, count] of [[REGULAR, 170], [OCCASIONAL, 192], [WEEKDAY, 40]]) {
    for (let i = 0; i < count; i++) addPerson(days);
  }

  for (let week = 0; week < historyWeeks; week++) {
    const dates = Array.from({length: 7}, (_, day) => dateAt(week * 7 + day));
    const traffic = weekFootTraffic(dates, week, visitRandom);
    const arrivalCount = 5 + Math.floor(visitRandom() * 10);
    for (let i = 0; i < arrivalCount; i++) addPerson(RETURNING, week);

    for (const schedule of schedules) {
      const {person, days, joinWeek, firstDay, longTerm, weekdayInterest} = schedule;
      const weeksSinceArrival = week - joinWeek;
      let recurrence = 1;
      if (days === RETURNING && weeksSinceArrival > 0) {
        recurrence = weeksSinceArrival < 5 ? 0.69 - weeksSinceArrival * 0.11 : longTerm ? 0.42 : 0.035;
      }

      for (const [day, date] of dates.entries()) {
        const firstVisit = firstDay === day && weeksSinceArrival === 0;
        if (firstDay >= 0 && weeksSinceArrival === 0 && day < firstDay) continue;
        const interest = day === 0 ? 1 : weekdayInterest;
        const probability = days[day] * recurrence * interest * traffic[day];
        const featuredVisit = day === 0 && week >= historyWeeks - 3 && EXAMPLE_NAMES.includes(person.name);
        if (firstVisit || featuredVisit || visitRandom() < probability) {
          recordVisit(visits, person.devices, date, day, visitRandom, firstVisit || featuredVisit);
        }
      }
    }
  }

  visits.sort((left, right) => left.date.localeCompare(right.date) || left.start - right.start);
  return {people, visits};
}
