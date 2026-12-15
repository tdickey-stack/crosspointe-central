import {mountBoard} from './board.jsx';
import {measures} from './reporting.mjs';
import {pilotReport} from './reporting.mjs';
import {sampleWeek} from './sample-week.mjs';

const el = id => document.getElementById(id);
const updateBoard = mountBoard(el('board'), measures);
const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const groups = [
  ['sundayOnly', 'Sunday only', '#007669'],
  ['both', 'Sunday + another day', '#41688c'],
  ['otherDaysOnly', 'Monday–Saturday only', '#b87322'],
];

function render() {
  const minimumMinutes = Number(el('minutes').value);
  const gap = el('gap').checked;
  const {week: {days, totals}, observations} = pilotReport(sampleWeek({minimumMinutes, gap}));
  updateBoard(observations, days[6].date);
  el("rows").textContent = observations.length ? JSON.stringify(observations, null, 2) :
    "No weekly figures. Resolve the missing reading before publishing.";
  el('notice').hidden = Boolean(totals);
  el('duration').textContent = 'At this setting, one enrolled device must appear in ' +
    (minimumMinutes / 5 + 1) + ' consecutive five-minute readings, spanning ' +
    minimumMinutes + ' minutes. The example uses fictional devices only.';
  for (const field of ['unique', 'multipleDays', 'personDays']) {
    el(field).textContent = totals?.[field] ?? '—';
  }
  const max = Math.max(50, ...days.map(day => day.unique ?? 0));
  el('bars').innerHTML = days.map(({unique}, i) =>
    '<div class="column"><b>' + (unique ?? '—') + '</b><i style="height:' +
    (unique ? 75 * unique / max : 0) + '%"></i><span>' + labels[i] + '</span></div>').join('');
  const strip = totals?.unique ? groups.map(([key, , color]) =>
    '<i style="background:' + color + ';flex:' + totals[key] + '"></i>').join('') : '';
  el('mix').innerHTML = '<div class="split">' + strip + '</div>' +
    groups.map(([key, label, color]) =>
      '<div class="mix"><i style="background:' + color + '"></i>' +
      label + '<b>' + (totals?.[key] ?? '—') + '</b></div>').join('');
}
el('minutes').addEventListener('change', render);
el('gap').addEventListener('change', render);
render();
