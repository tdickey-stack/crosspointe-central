import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CREATIVE_METRICS } from '../functions/reporting/creative-model.js';
import { lastClosedMonthEnd } from '../src/reporting/comparisons.mjs';

const require = createRequire(import.meta.url);
globalThis.location = new URL('file:///creative-scoreboard-test.html');

function component(name, react = React) {
  const bundle = buildSync({
    entryPoints: [`src/reporting/${name}.jsx`], bundle: true, format: 'cjs', platform: 'node',
    external: ['react'], loader: { '.css': 'empty' }, write: false,
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (id) => id === 'react' ? react : require(id), module, module.exports,
  );
  return module.exports;
}
const { default: Scoreboard, buildReportingSeries, currentReading } = component('Scoreboard');
const Coach = component('Scoreboard', {
  ...React,
  useState(initial) { return React.useState(initial === 'player' ? 'coach' : initial); },
}).default;
const Reporting = component('Reporting').default;
const render = (View, props) => renderToStaticMarkup(React.createElement(View, {
  metrics: CREATIVE_METRICS, observations: [], selectedDate: '2026-12-04', today: '2026-12-04', access: { edit: true },
  ...props,
}));
const row = (key, date, value) => ({ metricId: 'creative-' + key, date, value, source: 'Fixture', revision: 1 });
const visibleText = (markup) => markup.replace(/<[^>]*>/g, '');

test('Creative reads the exact latest closed month across New Year and leap years', () => {
  assert.equal(lastClosedMonthEnd('2025-01-30'), '2024-12-31');
  assert.equal(lastClosedMonthEnd('2024-02-29'), '2024-02-29');
  assert.equal(lastClosedMonthEnd('2024-03-15'), '2024-02-29');
  const metric = CREATIVE_METRICS.find(({ id }) => id === 'creative-web-users');
  const series = buildReportingSeries(CREATIVE_METRICS, [
    row('web-users', '2025-12-31', 0), row('web-users', '2026-01-02', 55),
    row('web-users', '2026-02-28', 111),
  ]);
  assert.equal(currentReading(metric, series, '2026-01-03').value, 0);
  assert.equal(currentReading(metric, series, '2026-01-31'), undefined);
  assert.equal(currentReading(metric, series, '2026-02-27'), undefined);
  assert.equal(currentReading(metric, series, '2026-02-28').value, 111);
  const missing = render(Scoreboard, { selectedDate: '2026-02-07', observations: [row('web-users', '2025-12-31', 123)] });
  assert.match(visibleText(missing), /January 2026 · Not reported/);
  assert.doesNotMatch(missing, />123<|Yearly average/);
});

test('Creative player compares monthly counts and rates against the prior month and exact same month last year', () => {
  const observations = [
    ...[['2024-12-31', 80, 12], ['2025-11-30', 100, 24], ['2025-12-31', 120, 22],
      ['2026-01-31', 999, 45]].flatMap(([date, users, opens]) => [
      row('web-users', date, users), row('newsletter-delivered', date, 50), row('newsletter-opens', date, opens),
    ]),
    row('yt-net', '2025-11-30', 2), row('yt-net', '2025-12-31', -3),
  ];
  const markup = render(Scoreboard, { selectedDate: '2026-01-02', observations });
  assert.equal((markup.match(/<article/g) || []).length, 4);
  assert.match(markup, /Latest completed month<\/span><h2><time dateTime="2025-12-31">December 2025/i);
  assert.match(markup, /data-score-status="good">\+20<\/span><\/b> vs\. Nov 2025/);
  assert.match(markup, /data-score-status="good">\+40<\/span><\/b> vs\. Dec 2024/);
  assert.match(markup, /data-score-status="bad">−4<\/span><\/b> percentage points vs\. Nov 2025/);
  assert.match(visibleText(markup), /\+20 percentage points vs\. Dec 2024/);
  assert.match(markup, /<b>−5<\/b> vs\. Nov 2025/);
  assert.match(markup, /YouTube Net Subscriber Growth<\/h3><strong>-3<\/strong>/);
  assert.doesNotMatch(markup, />999<|Year-to-date total|yearly comparisons/);
});

test('today and future dates cannot expose month-end figures until the calendar month is over', () => {
  const today = '2026-11-30';
  const observations = [row('web-users', '2026-10-31', 100), row('web-users', '2026-11-30', 987)];
  for (const selectedDate of [today, '2026-12-31', '2029-01-20']) {
    const props = { observations, historyObservations: observations, today, selectedDate };
    const board = render(Scoreboard, props);
    assert.match(board, /Website Active Users<\/h3><strong>100<\/strong>/);
    assert.doesNotMatch(board, />987</);
    const coach = render(Coach, props);
    assert.match(coach, /12 months through October 2026/);
    assert.doesNotMatch(coach, />987</);
    const form = render(Reporting, { ...props, loadedYear: selectedDate.slice(0, 4), ready: true, onDateChange() {} });
    assert.match(form, /2026-10-31 · Monthly/);
    assert.doesNotMatch(form, />987</);
  }
  const historical = { observations, selectedDate: today, today: '2026-12-01' };
  assert.match(render(Scoreboard, historical), /Website Active Users<\/h3><strong>987<\/strong>/);
  assert.match(render(Reporting, { ...historical, loadedYear: '2026', ready: true }), /2026-11-30 · Monthly/);
});

test('a zero or negative reference keeps a signed change neutral; a missing reference stays absent', () => {
  const props = { selectedDate: '2026-03-15', observations: [
    row('yt-net', '2025-02-28', -4), row('yt-net', '2026-01-31', 0), row('yt-net', '2026-02-28', 5),
    row('web-users', '2025-03-31', 11), row('web-users', '2025-12-31', 99), row('web-users', '2026-02-28', 123),
  ] };
  const markup = render(Scoreboard, props);
  assert.match(markup, /<b>\+5<\/b> vs\. Jan 2026/);
  assert.match(markup, /<b>\+9<\/b> vs\. Feb 2025/);
  assert.doesNotMatch(markup, /data-score-status=|vs\. Dec 2025|vs\. Mar 2025/);
});

test('January Coach lists all measures and December history, limits chart scope and shows private source links only in Coach', () => {
  const props = {
    selectedDate: '2026-01-09', observations: [
      row('web-users', '2024-12-31', 111), row('web-users', '2025-12-31', 222), row('web-users', '2026-01-31', 333),
    ],
    creativeSources: [{ title: 'Video leaders', url: 'https://docs.google.com/spreadsheets/d/example/edit#gid=42' }],
  };
  const coach = render(Coach, props);
  assert.equal((coach.match(/<option value="creative-/g) || []).length, 34);
  assert.match(coach, /12 months through December 2025/);
  assert.match(coach, /<time dateTime="2025-12-31">Dec 31, 2025<\/time><\/th><td>222<\/td>/i);
  assert.doesNotMatch(coach, />111<|>333</);
  assert.match(coach, /Video leaders<\/a>/);
  assert.doesNotMatch(render(Scoreboard, props), /Video leaders/);
  assert.doesNotMatch(render(Coach, { ...props, creativeSources: [] }), /Creative tracker/);
});

test('Creative entry groups editable measures, dates the cross-year jump, and saves signed month-end figures', async () => {
  const yearEnd = row('web-users', '2025-12-31', 120);
  const initial = render(Reporting, { selectedDate: '2026-01-02', loadedYear: '2026', ready: true,
    historyObservations: [yearEnd], onDateChange() {} });
  for (const channel of ['Website', 'Central', 'Newsletter', 'SMS', 'Facebook', 'Instagram', 'YouTube', 'TikTok']) {
    assert.match(initial, new RegExp('>' + channel + '</option>'));
  }
  assert.match(initial, /Enter December 2025 figures/);
  assert.match(initial, /<strong>120<\/strong><small>Fixture/);
  assert.doesNotMatch(initial, /type="number"|Go to entry date/);
  const metric = CREATIVE_METRICS.find(({ id }) => id === 'creative-yt-net');
  const markup = render(Reporting, { metrics: [metric], loadedYear: '2026', ready: true });
  assert.match(markup, /2026-11-30 · Monthly/);
  const input = markup.match(/<input[^>]*id="v-creative-yt-net"[^>]*>/)?.[0];
  assert.ok(input);
  assert.match(input, /step="1"/);
  assert.doesNotMatch(input, /\bmin=/);
  const { exampleClient } = await import('../src/reporting/client.mjs');
  const client = exampleClient();
  const entry = { metricId: metric.id, date: '2024-02-29', value: -7, source: 'manual', expectedRevision: 0 };
  await client.write({ action: 'save', entries: [entry] });
  const data = await client.load('2024');
  assert.equal(data.observations.find(({ metricId, date }) => metricId === metric.id && date === entry.date).value, -7);
});
