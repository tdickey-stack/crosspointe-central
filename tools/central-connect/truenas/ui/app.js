'use strict';

const minutes = document.querySelector('#minutes');
const gap = document.querySelector('#gap');
const scoreboard = document.querySelector('#scoreboard');
const download = document.querySelector('#download');
const chart = document.querySelector('#chart');
const notice = document.querySelector('#notice');
const weekDate = document.querySelector('#week-date');
const status = document.querySelector('#status');
const serviceDetails = document.querySelector('#service-details');
const metrics = Array.from(document.querySelectorAll('[data-metric]'));
const number = new Intl.NumberFormat('en-US');
const dateFormats = {
  range: new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'}),
  weekday: new Intl.DateTimeFormat('en-US', {weekday: 'short', timeZone: 'UTC'}),
  full: new Intl.DateTimeFormat('en-US', {weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC'}),
  day: new Intl.DateTimeFormat('en-US', {month: 'numeric', day: 'numeric', timeZone: 'UTC'}),
};

let request;

function element(tag, className, contents) {
  const node = document.createElement(tag);
  node.className = className;
  if (contents !== undefined) node.textContent = contents;
  return node;
}

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = !message;
}

function setReportLink(query, ready) {
  download.setAttribute('aria-disabled', String(!ready));
  if (ready) {
    download.href = '/api/report.json?' + query;
  } else {
    download.removeAttribute('href');
  }
}

function renderChart(days) {
  const max = Math.max(20, ...days.map(day => day.unique ?? 0));
  const scale = Math.ceil(max / 20) * 20;
  const axis = element('div', 'axis');
  axis.setAttribute('aria-hidden', 'true');
  for (let i = 4; i >= 0; i--) {
    axis.append(element('span', 'tick', String(scale * i / 4)));
  }

  const columns = element('ul', 'columns');
  for (const day of days) {
    const date = new Date(day.date + 'T00:00:00Z');
    const unavailable = day.unique === null;
    const item = element('li', unavailable ? 'column missing' : 'column');
    const tooltip = unavailable ? 'Count withheld' : number.format(day.unique) + ' unique adults';
    item.setAttribute('aria-label', dateFormats.full.format(date) + ', ' + tooltip);
    item.title = dateFormats.full.format(date) + ' · ' + tooltip;
    const area = element('div', 'bar-area');
    area.setAttribute('aria-hidden', 'true');
    const graphic = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    graphic.setAttribute('viewBox', '0 0 40 150');
    graphic.setAttribute('preserveAspectRatio', 'none');
    const height = unavailable ? 132 : day.unique / scale * 132;
    const bar = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bar.setAttribute('width', '40');
    bar.setAttribute('height', height);
    bar.setAttribute('y', 150 - height);
    bar.setAttribute('rx', '4');
    const value = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    value.setAttribute('class', 'bar-value');
    value.setAttribute('x', '20');
    value.setAttribute('y', unavailable ? '87' : 143 - height);
    value.setAttribute('text-anchor', 'middle');
    value.textContent = unavailable ? '—' : number.format(day.unique);
    graphic.append(bar, value);
    area.append(graphic);
    const label = element('div', 'day-label');
    label.setAttribute('aria-hidden', 'true');
    label.append(element('b', 'day-name', dateFormats.weekday.format(date)),
      element('span', 'day-date', dateFormats.day.format(date)));
    item.append(area, label);
    columns.append(item);
  }

  chart.replaceChildren(axis, columns);
}

function render(data, query) {
  const {days, totals} = data.week;
  const dates = [days[0], days.at(-1)].map(day => new Date(day.date + 'T00:00:00Z'));
  weekDate.textContent = dateFormats.range.formatRange(...dates);
  for (const metric of metrics) {
    metric.textContent = totals ? number.format(totals[metric.dataset.metric]) : '—';
    metric.setAttribute('aria-label', totals ? metric.textContent : 'Withheld');
  }
  renderChart(days);
  const missingDays = days.filter(day => day.unique === null).length;
  const missingMessage = missingDays === 1 ? 'One day is missing a sample.' : missingDays + ' days are missing samples.';
  showNotice(totals ? '' : missingMessage + ' Affected daily counts, weekly totals and report downloads are withheld.');
  setReportLink(query, Boolean(totals));
  status.className = 'status ready';
  status.lastChild.textContent = ' Local service ready';
  const storage = data.storage === 'ready' ? 'Storage ready' : 'Storage unavailable';
  serviceDetails.textContent = storage + ' · v' + data.version + ' · ' + data.timezone;
}

async function load(useDefault = false) {
  request?.abort();
  const current = new AbortController();
  request = current;
  const params = new URLSearchParams({gap: gap.checked ? '1' : '0'});
  if (!useDefault) params.set('minutes', minutes.value);
  const query = params.toString();
  scoreboard.href = '/scoreboard?' + query;
  setReportLink(query, false);
  chart.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch('/api/overview?' + query, {signal: current.signal});
    if (!response.ok) throw new Error('Overview request failed');
    const data = await response.json();
    if (current.signal.aborted) return;
    minutes.value = String(data.week.minimumMinutes);
    params.set('minutes', minutes.value);
    scoreboard.href = '/scoreboard?' + params;
    render(data, params.toString());
  } catch (error) {
    if (current.signal.aborted) return;
    weekDate.textContent = 'Unavailable';
    for (const metric of metrics) {
      metric.textContent = '—';
      metric.setAttribute('aria-label', 'Unavailable');
    }
    chart.replaceChildren(element('p', 'empty', 'Daily sample counts are unavailable.'));
    status.className = 'status error';
    status.lastChild.textContent = ' Local service unavailable';
    serviceDetails.textContent = 'TrueNAS pilot · America/Chicago';
    showNotice('The local service could not load the sample. Refresh this page to try again.');
  } finally {
    if (!current.signal.aborted) {
      chart.removeAttribute('aria-busy');
      minutes.disabled = false;
      gap.disabled = false;
    }
  }
}

const initial = new URLSearchParams(location.search);
const initialMinutes = initial.get('minutes');
if (Array.from(minutes.options).some(option => option.value === initialMinutes)) minutes.value = initialMinutes;
gap.checked = initial.get('gap') === '1';

function changeSettings() {
  const settings = new URLSearchParams({minutes: minutes.value, gap: gap.checked ? '1' : '0'});
  history.replaceState(null, '', location.pathname + '?' + settings.toString());
  load();
}

minutes.addEventListener('change', changeSettings);
gap.addEventListener('change', changeSettings);
load(!initial.has('minutes'));
