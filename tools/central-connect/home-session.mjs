// Short, single-participant test. A partial hour cannot produce a weekly report.
const fields = [
  ['minutes', 'Minutes observed', 'Current uninterrupted stretch on the home network.'],
  ['qualified', 'Reached 20 minutes', 'One means the phone met the time requirement at least once.'],
  ['returns', 'Reconnections', 'Seen again after an observed disconnect. Missing data breaks the comparison.'],
];
export const homeMetrics = fields.map(([key, name, description]) => ({
  id: 'connect-home-' + key, name, description, ministry: 'Home test',
  boards: ['Home test'], unit: 'count', cadence: 'weekly',
}));

export function homeSession() {
  let first, previous, seen = false, wasAway = false, qualified = 0, returns = 0;
  return function observe(status, at) {
    if (!['connected', 'away', 'unknown'].includes(status) ||
        !Number.isSafeInteger(at) || at <= (previous ?? -1)) throw Error('Invalid home reading');
    if (status === 'unknown' || at - previous > 90000) {
      first = undefined;
      seen = wasAway = false;
    }
    previous = at;
    if (status === 'connected') {
      if (wasAway && seen) returns++;
      seen = true;
      wasAway = false;
      first ??= at;
    } else {
      first = undefined;
      wasAway = status === 'away';
    }
    const minutes = first === undefined ? 0 : Math.floor((at - first) / 60000);
    if (minutes >= 20) qualified = 1;
    const values = {minutes, qualified, returns};
    const date = new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Chicago'}).format(at);
    const observations = status === 'unknown' ? [] : fields.map(([key], i) => ({
      metricId: homeMetrics[i].id, date, value: values[key], source: 'Local home session',
    }));
    return {status, at, date, observations};
  };
}
