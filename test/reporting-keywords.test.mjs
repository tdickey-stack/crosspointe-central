import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CREATIVE_METRICS } from '../functions/reporting/creative-model.js';
import { BUILTIN_METRICS } from '../functions/reporting/model.js';

globalThis.location = new URL('file:///reporting-keywords-test.html');
const { exampleClient, staffClient } = await import('../src/reporting/client.mjs');
const require = createRequire(import.meta.url);
const range = { start: '2026-11-01', end: '2026-11-30' };

function component(name, react = React) {
  const bundle = buildSync({
    entryPoints: ['src/reporting/' + name + '.jsx'], bundle: true, format: 'cjs', platform: 'node',
    external: ['react'], loader: { '.css': 'empty' }, write: false,
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (id) => id === 'react' ? react : require(id), module, module.exports,
  );
  return module.exports.default;
}
const render = (View, props) => renderToStaticMarkup(React.createElement(View, props));

test('Reporting and Scoreboard scope keywords to the same closed Creative month', () => {
  for (const name of ['Reporting', 'Scoreboard']) {
    const View = component(name);
    const props = {
      observations: [], selectedDate: '2026-01-02', today: '2026-12-04', access: {},
      ready: true, loadedYear: '2026', loadKeywords: exampleClient().loadKeywords,
    };
    const creative = render(View, { ...props, metrics: CREATIVE_METRICS });
    assert.match(creative, /Keyword performance<\/h3><time dateTime="2025-12-31">December 2025/);
    assert.match(creative, /Loading keyword data/);
    assert.doesNotMatch(render(View, { ...props, metrics: BUILTIN_METRICS }), /Keyword performance/);
    if (name === 'Reporting') assert.match(creative, /Report measures/);
  }
});

test('staff request uses the signed-in account and rejects wrong months, invalid responses and denied access', async (t) => {
  const client = staffClient({ getIdToken: async () => 'fixture' });
  const data = await exampleClient().loadKeywords(range);
  let response = () => Response.json(data);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/keyword-analytics');
    assert.equal(options.method, 'POST');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), { action: 'analytics', ...range });
    return response();
  });
  assert.deepEqual(await client.loadKeywords(range), data);
  for (const invalid of [{ ...data, end: '2026-12-31' }, { ...data, rows: [null] }, {}]) {
    response = () => Response.json(invalid);
    await assert.rejects(client.loadKeywords(range), /unavailable/);
  }
  response = () => new Response('<html>Hosting fallback</html>');
  await assert.rejects(client.loadKeywords(range), /unavailable/);
  for (const status of [401, 403]) {
    response = () => Response.json({ error: 'Denied' }, { status });
    await assert.rejects(client.loadKeywords(range), { status });
  }
});

// Seed the completed request and open the disclosure for static rendering.
function results(data, expanded = true) {
  const Panel = component('KeywordPerformance', {
    ...React,
    useState(initial) {
      return React.useState(initial === false ? expanded : typeof initial === 'object' ? { data } : initial);
    },
  });
  return render(Panel, { end: range.end, loadKeywords: exampleClient().loadKeywords });
}

test('channel totals use server distinct counts, preserve unknowns and never substitute replies', () => {
  const data = {
    ...range, partial: true,
    channels: { sms: { uses: 8, unique: 4 }, facebook: { uses: 0, unique: 0 }, instagram: { uses: null } },
    rows: [
      { keyword: 'SERMON', sms: { uses: 5, unique: 3, accepted: 991 }, facebook: { uses: 0, unique: 0 } },
      { keyword: 'CONNECT', sms: { uses: 3, unique: 2 }, instagram: { uses: 1, unique: null } },
    ],
  };
  const markup = results(data);
  assert.match(markup, /Counts may be incomplete/);
  assert.match(markup, /8 uses<\/strong><small>4 unique/);
  assert.match(markup, /0 uses<\/strong><small>0 unique/);
  assert.match(markup, /— uses<\/strong><small>— unique/);
  assert.match(markup, /SERMON<\/th><td><strong>5 uses<\/strong><small>3 unique/);
  assert.match(markup, /1 use<\/strong><small>— unique/);
  assert.doesNotMatch(markup, /991|5 unique|people|keyword-manager|No uses recorded/);
  const planner = results({ ...data, canManageKeywords: true }, false);
  assert.match(planner, /href="\/keyword-manager\?tab=analytics&amp;start=2026-11-01&amp;end=2026-11-30"/);
  assert.match(planner, /By keyword \(2\)/);
  assert.doesNotMatch(planner, /SERMON|CONNECT/);
});

test('offline examples stay local and distinguish an uncovered month from a confirmed empty month', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network request'); });
  const client = exampleClient();
  const sample = await client.loadKeywords(range);
  assert.equal(sample.rows.length, 2);
  assert.doesNotMatch(results(sample), /keyword-manager/);
  const missing = await client.loadKeywords({ start: '2026-10-01', end: '2026-10-31' });
  assert.match(results(missing), /No keyword breakdown available/);
  assert.doesNotMatch(results(missing), /No uses recorded/);
  const zero = { uses: 0, unique: 0 };
  assert.match(results({ ...range, rows: [], partial: false, channels: {
    sms: zero, facebook: zero, instagram: zero,
  } }), /No uses recorded/);
  assert.equal(fetch.mock.callCount(), 0);
});
