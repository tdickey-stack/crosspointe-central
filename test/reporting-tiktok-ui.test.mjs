import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BUILTIN_METRICS } from '../functions/reporting/model.js';
import { authorizeTikTok, readTikTokCallback } from '../src/reporting/tiktok.mjs';

const html = readFileSync('public/reporting.html', 'utf8');
const earlyScript = html.match(/<script>([\s\S]+?)<\/script>/)[1];
const start = { state: 'nonce', url: 'https://www.tiktok.com/v2/auth/authorize/?state=nonce' };

function tab() {
  const store = new Map();
  const browser = {
    location: { assign(url) { browser.destination = url; } },
    sessionStorage: {
      setItem: (key, value) => store.set(key, value),
      getItem: (key) => store.get(key),
      removeItem: (key) => store.delete(key),
    },
    store,
  };
  return browser;
}
function visit(browser, path) {
  const location = new URL(path, 'https://central.example');
  const history = { replaceState(state, _, url) {
    assert.equal(state, null);
    location.href = new URL(url, location).href;
  } };
  runInNewContext(earlyScript, { window: browser, location, history, URLSearchParams });
  return location.pathname + location.search + location.hash;
}

test('callback is scrubbed before assets, held only in memory and bound to the starting tab', () => {
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.ok(html.indexOf('</script>') < html.indexOf('<link'));
  for (const param of ['code', 'auth_code']) {
    const browser = tab();
    authorizeTikTok(start, browser);
    assert.equal(browser.destination, start.url);
    assert.deepEqual([...browser.store.values()], ['nonce']);
    const path = '/scoreboard/tiktok/?state=nonce&' + param + '=demo%2Bvalue#fragment';
    assert.equal(visit(browser, path), '/scoreboard');
    assert.deepEqual(readTikTokCallback(browser), { state: 'nonce', code: 'demo+value' });
    assert.equal(readTikTokCallback(browser), undefined);
    assert.equal(browser.store.size, 0);
    visit(browser, path);
    assert.ok(readTikTokCallback(browser).error);
  }
  const browser = tab();
  const path = '/scoreboard?date=2026-10-10&code=unrelated';
  assert.equal(visit(browser, path), path);
  assert.equal(readTikTokCallback(browser), undefined);
});

test('wrong tab, provider errors and ambiguous callbacks never return a code or echo provider text', () => {
  for (const query of [
    'code=secret', 'state=other&code=secret', 'state=nonce&code=', 'state=nonce',
    'state=nonce&state=nonce&code=secret', 'state=nonce&code=secret&code=secret',
    'state=nonce&auth_code=secret&code=secret', 'state=nonce&error=secret&code=secret',
    'state=nonce&error=access_denied&error_description=secret', 'state=nonce&auth_code=secret&auth_code=other',
  ]) {
    const browser = tab();
    authorizeTikTok(start, browser);
    assert.equal(visit(browser, '/scoreboard/tiktok?' + query), '/scoreboard');
    const result = readTikTokCallback(browser);
    assert.ok(result.error);
    assert.doesNotMatch(JSON.stringify(result), /secret/);
    assert.equal(result.code, undefined);
  }
  const other = tab();
  visit(other, '/scoreboard/tiktok/?state=nonce&code=secret');
  assert.ok(readTikTokCallback(other).error);
  const blocked = { get sessionStorage() { throw Error('Storage unavailable'); } };
  visit(blocked, '/scoreboard/tiktok/?state=nonce&code=secret');
  assert.ok(readTikTokCallback(blocked).error);
  assert.throws(() => authorizeTikTok(start, blocked), /Storage unavailable/);
});

test('staff client uses authenticated reporting POSTs and accepts only confirmed status or matching TikTok authorization URLs', async (t) => {
  globalThis.location = new URL('https://central.example/scoreboard');
  globalThis.document = { documentElement: { hasAttribute: () => false } };
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  const { staffClient, exampleClient } = await import('../src/reporting/client.mjs');
  assert.equal(exampleClient().tiktok, undefined);
  const client = staffClient({ getIdToken: async () => 'demo' });
  let result = start;
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/reporting');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer demo');
    assert.equal(options.cache, 'no-store');
    sent = JSON.parse(options.body);
    return Response.json(result);
  });
  assert.deepEqual(await client.tiktok('start'), start);
  assert.deepEqual(sent, { action: 'tiktok', operation: 'start' });
  for (const url of [
    start.url.replace('www.', 'untrusted.'), start.url.replace('https:', 'http:'),
    start.url.replace('com/', 'com.example/'), start.url.replace('www.', 'user@www.'),
    start.url.replace('authorize', 'elsewhere'), start.url + '#callback', start.url + '&state=nonce',
    start.url.replace('nonce', 'other'), 'javascript:void(0)',
  ]) {
    result = { ...start, url };
    await assert.rejects(client.tiktok('start'), /could not confirm/);
  }
  for (const operation of ['finish', 'status', 'disconnect']) {
    result = { connected: operation !== 'disconnect', mode: operation === 'disconnect' ? 'off' : 'check', extra: 'discard' };
    const params = { state: 'nonce', code: 'demo' };
    const response = await client.tiktok(operation, params);
    assert.deepEqual(sent, { action: 'tiktok', operation, ...(operation === 'finish' && params) });
    assert.equal(response.connected, result.connected);
    assert.equal(response.extra, undefined);
  }
  for (result of [{}, { connected: true, mode: 'unknown' }, { mode: 'live', connected: 'true' }]) {
    await assert.rejects(client.tiktok('status'), /could not confirm/);
  }
});

function component(name) {
  const { outputFiles } = buildSync({
    entryPoints: ['src/reporting/' + name + '.jsx'], bundle: true, format: 'cjs', platform: 'node',
    external: ['react'], loader: { '.css': 'empty' }, write: false,
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  return module.exports;
}

test('off permits connection, connected grants must disconnect first and expired access explains renewal', () => {
  const { TikTokStatus } = component('TikTokConnection');
  const render = (status) => renderToStaticMarkup(React.createElement(TikTokStatus, { status }));
  const off = render({ mode: 'off', connected: false });
  assert.match(off, />Connect TikTok</);
  assert.doesNotMatch(off, />Disconnect</);
  const check = { mode: 'check', connected: true, accountId: 'test-id', expiresAt: Date.now() + 86400000 };
  const active = render(check);
  assert.match(active, /open_id.*test-id.*expires/);
  assert.match(active, /Check mode uses the Creative tracker/);
  assert.match(active, />Disconnect</);
  assert.doesNotMatch(active, /Connect TikTok|Reconnect/);
  const expired = render({ ...check, expiresAt: Date.now() - 1 });
  assert.match(expired, /Authorization expired.*Disconnect TikTok, then connect again/);
  assert.match(expired, />Disconnect</);
  assert.match(render({ ...check, mode: 'live' }), /Live mode imports approved TikTok metrics/);
});

test('only enabled admins return to expanded Creative Coach and retain all seven TikTok metrics', () => {
  const { default: Scoreboard } = component('Scoreboard');
  const render = (props) => renderToStaticMarkup(React.createElement(Scoreboard, {
    metrics: BUILTIN_METRICS, selectedDate: '2026-10-10', access: { manage: true },
    tiktokAdmin: true, tiktok() {}, takeTikTokCallback() {}, ...props,
  }));
  const coach = render();
  assert.match(coach, /aria-pressed="true">Creative/);
  assert.match(coach, /aria-pressed="true">Coach Mode/);
  assert.match(coach, /<details[^>]* open=""><summary>TikTok connection/);
  assert.equal((coach.match(/<option value="creative-tiktok-/g) || []).length, 7);
  for (const override of [{ tiktokAdmin: false }, { tiktokAdmin: undefined }, { tiktokAdmin: 'true' },
    { tiktok: undefined }, { takeTikTokCallback: undefined }]) {
    const normal = render(override);
    assert.match(normal, /aria-pressed="true">Whole Church/);
    assert.match(normal, /aria-pressed="true">Player Mode/);
    assert.doesNotMatch(normal, /TikTok connection/);
  }
});
