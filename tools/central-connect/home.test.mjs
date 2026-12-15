import assert from 'node:assert/strict';
import test from 'node:test';
import {certificateOptions, classifyPage, homeSettings} from './home-reader.mjs';
import {homeSession, homeMetrics} from './home-session.mjs';
import {isMetricDate, isMetricValue} from '../../functions/reporting/model.js';

const config = {
  CONNECT_HOME_IP: '192.168.2.1', CONNECT_PHONE_IP: '192.168.2.8',
  CONNECT_PHONE_MAC: '02:00:00:00:00:ab', CONNECT_HOME_KEY: 'fake-only',
  CONNECT_HOME_SITE: 'example', CONNECT_MY_PHONE: 'yes',
};
const settings = homeSettings(config);
const example = {type: 'WIRELESS', macAddress: settings.mac, ipAddress: settings.phone};
const page = data => ({offset: 0, count: data.length, totalCount: data.length, data});

test('home access requires explicit activation and scoped local addresses', () => {
  for (const change of [{CONNECT_HOME_IP: 'example.com'}, {CONNECT_HOME_IP: '8.8.8.8'},
    {CONNECT_PHONE_IP: '127.0.0.1'}, {CONNECT_MY_PHONE: 'no'},
    {CONNECT_HOME_SITE: '../other'}, {CONNECT_PHONE_MAC: '*'}, {CONNECT_HOME_KEY: ''}]) {
    assert.throws(() => homeSettings({...config, ...change}));
  }
  assert.deepEqual(certificateOptions(null), {});
  const {checkServerIdentity} = certificateOptions({raw: Buffer.from('trusted')});
  assert.ok(checkServerIdentity('', {raw: Buffer.from('other')}) instanceof Error);
  assert.equal(checkServerIdentity('', {raw: Buffer.from('trusted')}), undefined);
});

test('no unfiltered, mismatched or partial responses become visits or absences', () => {
  assert.equal(classifyPage(page([example]), settings), 'connected');
  assert.equal(classifyPage(page([]), settings), 'away');
  for (const data of [null, {}, page([example, example]), {...page([]), totalCount: 1},
    page([{...example, type: 'WIRED'}]), page([{...example, ipAddress: '192.168.2.9'}]),
    page([{...example, macAddress: '02:00:00:00:00:cc'}])]) {
    assert.equal(classifyPage(data, settings), 'unknown');
  }
});

test('one home session feeds bounded, aggregate-only Scoreboard metrics', () => {
  const step = homeSession();
  let time = Date.parse('2026-12-14T03:30:00Z');
  const read = (status, gap = 1) => {
    time += gap * 60000;
    const {observations} = step(status, time);
    for (const row of observations) {
      const metric = homeMetrics.find(m => m.id === row.metricId);
      assert.ok(row.metricId.startsWith('connect-home-'));
      assert.ok(isMetricDate(metric, row.date) && isMetricValue(metric, row.value));
      assert.deepEqual(Object.keys(row).sort(), ['date','metricId','source','value']);
    }
    return observations.map(row => row.value);
  };
  for (let i = 0; i < 20; i++) assert.deepEqual(read('connected'), [i,0,0]);
  assert.deepEqual(read('connected'), [20,1,0]);
  assert.deepEqual(read('away'), [0,1,0]);
  assert.deepEqual(read('connected'), [0,1,1]);
  assert.deepEqual(read('unknown'), []);
  assert.deepEqual(read('connected'), [0,1,1]);
  assert.deepEqual(read('connected', 3), [0,1,1]);
  assert.deepEqual(read('connected'), [1,1,1]);
  assert.throws(() => step('connected', time));
});

test('Enter runs offline, explicit phone session accepts both address styles and quoted paths', async () => {
  const {chooseSession} = await import('./start-home.mjs');
  let calls = 0;
  assert.equal(await chooseSession(() => { calls++; return ''; }), null);
  assert.equal(calls, 1);
  await assert.rejects(chooseSession(() => 'other'));
  for (const mac of [config.CONNECT_PHONE_MAC, config.CONNECT_PHONE_MAC.replaceAll(':','-')]) {
    const input = ['MY PHONE', config.CONNECT_HOME_IP, '', config.CONNECT_PHONE_IP,
      mac, '""', config.CONNECT_HOME_KEY];
    const result = await chooseSession((label, hidden) => {
      assert.equal(Boolean(hidden), input.length === 1);
      return input.shift();
    });
    assert.deepEqual(result, {...settings, site: 'auto'});
  }
});

test('site selection refuses ambiguous, incomplete and unsafe site results', async () => {
  const {singleSite} = await import('./home-reader.mjs');
  const site = {id: 'valid-id'};
  assert.equal(singleSite(page([site])), site.id);
  for (const data of [null, {}, page([]), page([site, site]), {...page([site]), totalCount: 2},
    page([{id: '../../another'}])]) assert.throws(() => singleSite(data));
});
