import { tikTokResponse } from './tiktok.mjs';
import { observationDetails, serviceChange } from '../../functions/reporting/report-details.js';
import { exampleWorkflows, previewWorkflowTracking } from './workflow-preview.mjs';
import { boardLabel, boardModules, validBoardItems } from '../../functions/reporting/board-model.js';
import { isCreativeMetricId } from '../../functions/reporting/creative-model.js';
import { creativeTrackerSources } from '../../functions/reporting/creative-sources.js';
import {
  BUILTIN_METRICS,
  boardKey,
  canonicalMetricLabels,
  deriveReportingObservations,
  isFinanceMetric,
  isMetricDate,
  isMetricValue,
  MAX_SAVE_ENTRIES,
  reportingMetricAliases,
  volunteerAttendance,
} from '../../functions/reporting/model.js';

const localHosts = ['localhost', '127.0.0.1', '[::1]'];
export const standalone =
  location.protocol === 'file:' ||
  document.documentElement.hasAttribute('data-reporting-preview');
export const preview =
  standalone ||
  (localHosts.includes(location.hostname) &&
    new URLSearchParams(location.search).get('preview') === '1');

export { currentReportingDate as centralToday } from '../../functions/reporting/calendar.js';
export const exampleToday = '2026-12-04';

export function precedingSunday(date) {
  const day = new Date(date + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() - day.getUTCDay());
  return day.toISOString().slice(0, 10);
}

const historyElement =
  standalone && typeof document !== 'undefined'
    ? document.getElementById('reporting-history')
    : null;
export const privateHistory = historyElement
  ? JSON.parse(historyElement.textContent)
  : null;
const exampleKey = 'central-reporting-local-model-v1';
const exampleDefaults = new Map(BUILTIN_METRICS.map((metric) => [metric.id, metric]));
function exampleData() {
  const metrics = BUILTIN_METRICS.map((metric) => ({ revision: 0, ...metric }));
  if (privateHistory)
    return {
      metrics,
      observations: privateHistory.observations.map((row) => ({ ...row })),
    };
  const weeks = [
    ['2025-11-09', 197, 205, 67, 17100],
    ['2025-11-16', 195, 213, 69, 17400],
    ['2025-11-23', 198, 206, 66, 17800],
    ['2025-11-30', 196, 211, 65, 17250],
    ['2026-11-08', 209, 220, 72, 18400],
    ['2026-11-15', 207, 218, 74, 18500],
    ['2026-11-22', 207, 217, 71, 17400],
    ['2026-11-29', 211, 225, 75, 18000],
  ];
  const observations = weeks.flatMap(([date, first, second, children, giving]) =>
    [
      ['first-service', first],
      ['second-service', second],
      ['children', children],
      ['offering', giving],
    ].map(([metricId, value]) => ({
      metricId,
      date,
      value,
      source: metricId === 'offering' ? 'Example giving data' : 'Preview',
      revision: 1,
    })),
  );
  for (const [date, metricId, attendees, volunteers] of [
    ['2026-11-08', 'children-check-ins', 61, 14], ['2026-11-15', 'children-check-ins', 62, 16],
    ['2026-11-22', 'children-check-ins', 60, 13], ['2026-11-29', 'children-check-ins', 63, 15],
    ['2026-11-08', 'students-sunday', 16, 3], ['2026-11-11', 'students-wednesday', 27, 5],
    ['2026-11-15', 'students-sunday', 17, 4], ['2026-11-18', 'students-wednesday', 32, 6],
    ['2026-11-22', 'students-sunday', 18, 3], ['2026-11-25', 'students-wednesday', 29, 4],
    ['2026-11-29', 'students-sunday', 21, 4], ['2026-12-02', 'students-wednesday', 34, 5],
  ]) {
    const fields = { date, source: 'Illustrative Check-Ins data', revision: 1 };
    observations.push({ ...fields, metricId, value: attendees },
      { ...fields, metricId: metricId === 'children-check-ins' ? 'children-volunteers' : metricId + '-volunteers', value: volunteers });
  }
  observations.push({
    metricId: 'baptisms',
    date: '2026-12-04',
    value: 40,
    source: 'Preview',
    revision: 1,
  });
  observations.push({ metricId: 'active-donors', date: '2026-12-01', value: 186, source: 'Example giving data', revision: 1 });
  for (const [metricId, value] of [
    ['offering-ytd', 950000],
    ['budget-ytd', 1000000],
  ]) {
    observations.push({
      metricId,
      date: '2026-11-29',
      value,
      source: 'Example giving data',
      revision: 1,
    });
  }
  for (const [date, values] of [
    ['2026-11-02', { 'group-members': 215, 'groups-active': 17, 'group-memberships': 260 }],
    ['2026-12-01', { 'group-members': 231, 'group-new-members': 6, 'groups-active': 18, 'group-memberships': 283,
      'groups-type-small': 7, 'groups-type-campus': 5, 'groups-type-community': 3,
      'groups-type-support': 2, 'groups-type-unique': 1, 'groups-small-members': 72,
      'groups-small-memberships': 81 }],
    ['2026-11-21', { 'group-attendance': 88, 'groups-meetings-reported': 8, 'groups-meetings-eligible': 11 }],
    ['2026-11-28', { 'group-attendance': 102, 'groups-meetings-reported': 9, 'groups-meetings-eligible': 12 }],
  ]) {
    for (const [metricId, value] of Object.entries(values)) {
      observations.push({ metricId, date, value, source: 'Illustrative Groups data', revision: 1 });
    }
  }
  for (const [date, users, deliveries, opens, views, likes, shares, comments, net] of [
    ['2026-10-31', 810, 300, 199, 3200, 86, 11, 5, 8],
    ['2026-11-30', 940, 320, 224, 3570, 94, 14, 9, 12],
  ]) {
    for (const [key, value] of Object.entries({
      'web-users': users, 'newsletter-delivered': deliveries, 'newsletter-opens': opens,
      'yt-views': views, 'yt-likes': likes, 'yt-shares': shares, 'yt-comments': comments,
      'yt-net': net,
    })) observations.push({ metricId: 'creative-' + key, value, date, source: 'Illustrative Creative data', revision: 1 });
  }
  return { metrics, observations };
}
let memory = null;
function readSavedExample(saved) {
  const data = JSON.parse(saved);
  data.metrics = data.metrics.map((metric) => {
    const builtin = exampleDefaults.get(metric.id);
    if (builtin && metric.revision === 0) return { ...builtin, revision: 0 };
    return canonicalMetricLabels(metric);
  });
  // A saved preview can predate a newly added ministry.
  const existing = new Set(data.metrics.map(({ id }) => id));
  for (const metric of BUILTIN_METRICS) {
    if (!existing.has(metric.id)) data.metrics.push({ ...metric, revision: 0 });
  }
  if (!privateHistory && [...volunteerAttendance.keys()].some((id) => !existing.has(id))) {
    data.observations.push(...exampleData().observations.filter(({ metricId }) =>
      volunteerAttendance.has(metricId) && !existing.has(metricId)));
  }
  return data;
}
function readExample() {
  if (memory !== null) return readSavedExample(memory);
  if (privateHistory) return exampleData();
  let saved;
  try {
    saved = localStorage.getItem(exampleKey);
  } catch {
    /* Storage is optional for a practice session. */
  }
  return saved ? readSavedExample(saved) : exampleData();
}
function saveExample(data) {
  memory = JSON.stringify(data);
  if (privateHistory) return;
  try {
    localStorage.setItem(exampleKey, memory);
    memory = null;
  } catch {
    /* The practice session continues in memory. */
  }
}
const demoAccess = {
  view: true,
  reportingView: true,
  scoreboardView: true,
  edit: true,
  manage: true,
  finance: true,
  financeEdit: true,
};

function sampleEngagement(year) {
  if (privateHistory || year !== '2026') return [];
  const cohorts = ['children', 'students', 'sunday', 'wednesday'].flatMap((scope, index) =>
    ['2026-07-05', '2026-08-09', '2026-09-06', '2026-10-11', '2026-11-29'].map((date, i) => {
      const first = [9, 7, 4, 3][index] + (index === 3 ? 0 : i);
      const count = (rate) => Math.floor(first * rate);
      const day = new Date(date);
      if (scope === 'wednesday') day.setUTCDate(day.getUTCDate() + 3);
      return { scope, date: day.toISOString().slice(0, 10), first, d30: count(.45), d60: count(.6),
        d90: count(.72), third: count(.52), fourth: count(.34), fifth: count(.25),
        engaged: count(.27), returns: count(2.4), fromChildren: scope === 'students' ? 1 : 0 };
    }));
  return [{ through: '2026-12-03', cohorts, crossover: [{ date: '2026-11-29', sunday: 8, wednesday: 21, both: 13 }] },
    { date: '2026-12-03', plans: [
      { date: '2026-10-04', planned: 7, matched: 7, checkIns: 3, imNew: 2, nextSteps: 1, eligible: 7, converted: 3 },
      { date: '2026-10-11', planned: 5, matched: 4, checkIns: 3, imNew: 3, nextSteps: 1, eligible: 5, converted: 3 },
      { date: '2026-11-29', planned: 6, matched: 6, checkIns: 2, imNew: 1, nextSteps: 0, eligible: 0, converted: 0 },
    ] }];
}

export function exampleClient() {
  return {
    async loadKeywords({ start, end }) {
      if (privateHistory || end !== '2026-11-30') return { start, end, channels: {}, rows: [], partial: true };
      const counts = (uses, unique) => ({ uses, unique });
      return {
        start, end, partial: false,
        channels: { sms: counts(42, 34), facebook: counts(23, 19), instagram: counts(14, 12) },
        rows: [
          { keyword: 'SERMON', sms: counts(30, 25), facebook: counts(18, 16), instagram: counts(14, 12) },
          { keyword: 'CONNECT', sms: counts(12, 11), facebook: counts(5, 5), instagram: counts(0, 0) },
        ],
      };
    },
    async load(year) {
      const { metrics, observations, services = [], boardConfigs = [] } = readExample();
      const rows = observations.filter((row) =>
        row.date.startsWith(year + '-'),
      );
      return {
        metrics,
        observations: [...rows, ...deriveReportingObservations(rows)],
        services: services.filter((service) => service.date?.startsWith(year + '-')),
        engagement: sampleEngagement(year),
        access: demoAccess,
        boardConfigs,
        creativeSources: creativeTrackerSources(privateHistory?.creativeTrackerId),
      };
    },
    async write(request) {
      const data = readExample();
      if (request.action === 'workflowOptions') return { workflows: exampleWorkflows };
      let result;
      if (request.action === 'boardCreate' || request.action === 'boardLayout') {
        const label = boardLabel(request.label);
        if (!label) throw Error('Enter a scoreboard name of 1–80 characters.');
        const configs = data.boardConfigs ||= [];
        const key = boardKey(label);
        const current = configs.find((b) => boardKey(b.label) === key);
        const creating = request.action === 'boardCreate';
        const exists = data.metrics.some((m) => [m.ministry, ...m.boards].some((v) => boardKey(v) === key));
        if (creating && (current || exists)) throw Error('A scoreboard with that name already exists.');
        if (!creating && (!current && !exists || (current?.revision || 0) !== request.expectedRevision)) {
          throw Object.assign(Error('This layout changed. Reload the saved layout before editing.'), { status: 409 });
        }
        const allowed = boardModules(label, data.metrics);
        const items = creating ? [] : request.items;
        if (!validBoardItems(items, allowed)) throw Error('Select valid scoreboard positions.');
        const ids = new Set(items.map(({ id }) => id));
        const board = { label: current?.label || label, revision: (current?.revision || 0) + 1,
          explicit: current?.explicit || creating, items: [...items, ...(current?.items || []).filter(({ id }) => allowed.has(id) && !ids.has(id))] };
        if (current) Object.assign(current, board);
        else configs.push(board);
        result = { board };
      } else if (request.action === 'service') {
        const service = serviceChange(request.service);
        const services = data.services ||= [];
        const previous = services.find(({ id }) => id === service.id);
        if (previous?.removed || (previous?.revision ?? 0) !== request.service.expectedRevision) {
          throw Object.assign(Error('This service changed. Review the latest report and try again.'), { status: 409 });
        }
        data.services = [...services.filter((row) => row !== previous), service];
        result = { service };
      } else if (request.action === 'save') {
        if (
          !request.entries.length ||
          request.entries.length > MAX_SAVE_ENTRIES
        )
          throw Error('Choose a smaller batch.');
        result = { added: 0, changed: 0, skipped: 0 };
        for (const entry of request.entries) {
          const { metricId, date, value, source, expectedRevision } = entry;
          const metric = data.metrics.find((m) => m.id === metricId);
          if (
            !metric ||
            metric.derived ||
            !isMetricDate(metric, date) ||
            (isCreativeMetricId(metricId) && date.slice(0, 7) >= exampleToday.slice(0, 7)) ||
            !isMetricValue(metric, value)
          ) {
            throw Error(
              'Check the reporting date and value for ' +
                (metric?.name || metricId) +
                '.',
            );
          }
          const current = data.observations.find(
            (row) => row.metricId === metricId && row.date === date,
          );
          const details = observationDetails(entry, current);
          const sameValue = current?.value === value;
          if (sameValue && current.note === details.note && current.special === details.special) {
            result.skipped++;
            continue;
          }
          if ((current?.revision || 0) !== expectedRevision)
            throw Object.assign(
              Error('This entry changed. Review the latest value.'),
              { status: 409, details: { metricId, date } },
            );
          const next = {
            metricId,
            date,
            value,
            source: sameValue ? current.source : source,
            ...details,
            revision: expectedRevision + 1,
          };
          if (current) {
            data.observations[data.observations.indexOf(current)] = next;
            result.changed++;
          } else {
            data.observations.push(next);
            result.added++;
          }
        }
      } else if (request.action === 'workflowTracking' || request.action === 'workflowTrackingEnabled') {
        result = previewWorkflowTracking(request, data.metrics);
      } else if (request.action === 'metric') {
        const m = canonicalMetricLabels({ featured: false, boards: [], ...request.metric });
        const id = ('custom-' + m.ministry + '-' + m.name)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/-$/, '');
        if (data.metrics.some((item) => item.id === id || (
          item.ministry.toLowerCase() === m.ministry.toLowerCase() &&
          [item.name, ...reportingMetricAliases(item)].some(
            (name) => name.toLowerCase() === m.name.toLowerCase(),
          )
        )))
          throw Error('This ministry already has a measure with that name.');
        const metric = { ...m, id, revision: 1 };
        data.metrics.push(metric);
        result = { metric };
      } else if (request.action === 'placement' || request.action === 'features') {
        const metric = data.metrics.find((m) => m.id === request.metricId);
        if (!metric || (metric.revision || 0) !== request.expectedRevision)
          throw Object.assign(
            Error('This measure changed. Review the latest placement.'),
            { status: 409 },
          );
        const next = canonicalMetricLabels({
          ...metric,
          ...(request.action === 'features'
            ? { scoreboardFeatures: { ministry: request.ministry, church: request.church } }
            : { boards: request.boards, featured: request.featured, scoreboardFeatures: request.scoreboardFeatures }),
          revision: (metric.revision || 0) + 1,
        });
        if (isFinanceMetric(metric) || isFinanceMetric(next)) next.finance = true;
        Object.assign(metric, next);
        result = { metric };
      } else throw Error('Unknown reporting action.');
      saveExample(data);
      return result;
    },
  };
}

export async function getAuth() {
  const load = (src) =>
    new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () =>
        reject(
          Error(
            'Central sign-in could not be loaded. Check the connection and reload.',
          ),
        );
      document.head.append(script);
    });
  await load('/__/firebase/11.10.0/firebase-app-compat.js');
  await load('/__/firebase/11.10.0/firebase-auth-compat.js');
  await load('/__/firebase/init.js');
  const auth = window.firebase.auth();
  if (localHosts.includes(location.hostname))
    auth.useEmulator('http://' + location.hostname + ':9099');
  return auth;
}

export function staffClient(user) {
  async function api(url, body) {
    const headers = { Authorization: 'Bearer ' + (await user.getIdToken()) };
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers,
      cache: 'no-store',
      ...(body && { body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = Error(
        data?.error?.message ||
          data?.message ||
          (typeof data?.error === 'string' && data.error) ||
          'Unable to access Central Reporting.',
      );
      throw Object.assign(error, { status: response.status, code: data?.code, details: data?.details });
    }
    let confirmed;
    if (!body) {
      confirmed = data?.access && Array.isArray(data.metrics) && Array.isArray(data.observations);
    } else if (body.action === 'tiktok') {
      return tikTokResponse(body.operation, data);
    } else if (body.action === 'analytics') {
      if (data?.start !== body.start || data?.end !== body.end || typeof data.partial !== 'boolean' ||
          !data.channels || typeof data.channels !== 'object' || Array.isArray(data.channels) ||
          !Array.isArray(data.rows) || !data.rows.every((row) => typeof row?.keyword === 'string' && row.keyword.trim())) {
        throw Error('Keyword data is unavailable for this month.');
      }
      return data;
    } else if (body.action === 'workflowOptions') {
      confirmed = Array.isArray(data?.workflows) && data.workflows.every((w) => typeof w?.id === 'string' && typeof w.name === 'string');
    } else if (body.action === 'boardCreate' || body.action === 'boardLayout') {
      const board = data?.board;
      confirmed = typeof board?.label === 'string' && boardKey(board.label) === boardKey(body.label)
        && Number.isInteger(board.revision) && Array.isArray(board.items);
    } else if (body.action === 'service') {
      confirmed = data?.service?.id === body.service.id && data?.service?.revision === body.service.expectedRevision + 1 &&
        !!data.service.removed === !!body.service.removed;
    } else if (body.action === 'save') {
      confirmed = ['added', 'changed', 'skipped'].every((key) => Number.isInteger(data?.[key]));
    } else {
      confirmed = typeof data?.metric?.id === 'string' && Number.isInteger(data.metric.revision);
    }
    if (!confirmed) {
      throw Error(body
        ? 'Central could not confirm the save. Reload and check the latest report before retrying.'
        : 'Central Reporting is unavailable. Reload to try again.');
    }
    return data;
  }
  return {
    load: (year) => api('/api/reporting?year=' + year),
    loadKeywords: ({ start, end }) => api('/api/keyword-analytics', { action: 'analytics', start, end }),
    tiktok: (operation, { state, code } = {}) => api('/api/reporting', {
      action: 'tiktok', operation, ...(operation === 'finish' && { state, code }),
    }),
    write: (body) => api('/api/reporting', body),
  };
}
