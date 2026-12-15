import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createService} from './server.mjs';

const adminCode = '1234567890';
const loginPath = '/api/admin/login';
const statePath = '/api/admin/state';
const changePath = '/api/admin/change';
const logoutPath = '/api/admin/logout';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'connect-admin-api-'));
  const assets = join(dir, 'static');
  mkdirSync(assets);
  for (const file of [
    'index.html', 'app.js', 'app.css', 'crosspointe.png', 'montserrat.woff2',
    'scoreboard.js', 'scoreboard.html', 'scoreboard.css', 'admin.html', 'admin.js', 'admin.css',
  ]) {
    writeFileSync(join(assets, file), 'sample asset');
  }
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return {dir, assets};
}

async function stop(service) {
  if (!service.listening) return;
  const closed = once(service, 'close');
  service.close();
  service.closeAllConnections();
  await closed;
}

async function start(t, settings) {
  const service = createService(settings);
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  t.after(() => stop(service));
  return service;
}

function request(service, path, {body, rawBody, method, token, headers = {}} = {}) {
  const port = service.address().port;
  const bytes = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
  const outgoing = bytes === undefined ? {} : {
    Origin: 'http://127.0.0.1:' + port,
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(bytes),
  };
  if (token) outgoing.Authorization = 'Bearer ' + token;
  Object.assign(outgoing, headers);
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: '127.0.0.1', port, path, method: method ?? (bytes === undefined ? 'GET' : 'POST'),
      headers: outgoing,
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, text}));
    });
    req.on('error', reject);
    req.end(bytes);
  });
}

async function login(service) {
  const response = await request(service, loginPath, {body: {code: adminCode}});
  assert.equal(response.status, 200);
  assert.doesNotMatch(response.text, new RegExp(adminCode));
  assert.equal(response.headers['set-cookie'], undefined);
  assert.equal(response.headers['cache-control'], 'no-store');
  const {session, expires} = JSON.parse(response.text);
  assert.match(session, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(expires > Date.now());
  return session;
}

async function json(service, path, options) {
  const response = await request(service, path, options);
  assert.equal(response.status, 200, response.text);
  return JSON.parse(response.text);
}

test('admin is opt-in and the default service keeps its aggregate-only, read-only API', async t => {
  const options = fixture(t);
  const service = await start(t, options);
  for (const path of ['/admin', '/admin.js', '/admin.css', statePath]) {
    assert.equal((await request(service, path)).status, 404);
  }
  for (const path of [loginPath, changePath, logoutPath]) {
    assert.equal((await request(service, path, {body: {}})).status, 405);
  }
  assert.ok(!existsSync(join(options.dir, 'admin.sqlite')));
  assert.equal((await json(service, '/api/report.json')).observations.length, 6);
});

test('admin requires the local host and same-origin login and changes', async t => {
  const service = await start(t, {...fixture(t), adminCode});
  const other = 'http://localhost:' + service.address().port;
  assert.equal((await request(service, '/admin')).status, 200);
  assert.equal((await request(service, statePath)).status, 401);
  assert.equal((await request(service, changePath, {body: {minutes: 45}})).status, 401);
  assert.equal((await request(service, logoutPath, {body: {}})).status, 401);
  for (const headers of [
    {Origin: other}, {Origin: 'null'}, {Origin: ''},
    {Host: 'localhost:' + service.address().port}, {Host: '127.0.0.1:1'},
    {'Content-Type': 'text/plain'},
  ]) {
    assert.equal((await request(service, loginPath, {body: {code: adminCode}, headers})).status, 403);
  }
  const token = await login(service);
  assert.equal((await request(service, statePath, {token, headers: {Origin: other}})).status, 403);
  assert.equal((await request(service, changePath, {
    token, body: {minutes: 45}, headers: {Origin: other},
  })).status, 403);
  assert.equal((await request(service, logoutPath, {token, body: {}, headers: {Origin: ''}})).status, 403);
  assert.equal((await json(service, statePath, {token})).minimumMinutes, 20);
});

test('signing in again invalidates the old session and logout prevents bearer replay', async t => {
  const service = await start(t, {...fixture(t), adminCode});
  const old = await login(service);
  const token = await login(service);
  assert.notEqual(old, token);
  assert.equal((await request(service, statePath, {token: old})).status, 401);
  const state = await json(service, statePath, {token});
  assert.equal(state.devices[0].device, 'phone-0');
  assert.deepEqual(await json(service, logoutPath, {token, body: {}}), {signedOut: true});
  assert.equal((await request(service, statePath, {token})).status, 401);
  assert.equal((await request(service, logoutPath, {token, body: {}})).status, 401);
  assert.equal((await request(service, changePath, {token, body: {minutes: 30}})).status, 401);
});

test('malformed bodies, invalid device tokens and extra fields cannot change the store', async t => {
  const service = await start(t, {...fixture(t), adminCode});
  const token = await login(service);
  assert.equal((await request(service, changePath, {token})).status, 405);
  for (const options of [
    {rawBody: '{"minutes":'}, {rawBody: 'null'}, {rawBody: '[]'},
    {body: {minutes: '30'}}, {body: {minutes: 25}},
    {body: {device: 'phone-56', paused: true}}, {body: {device: 'phone-0', paused: 'true'}},
    {body: {device: 'phone-0', paused: false, minutes: 30}},
    {body: {minutes: 30, live: true}}, {body: {}},
  ]) {
    assert.equal((await request(service, changePath, {token, ...options})).status, 400);
  }
  assert.equal((await request(service, changePath, {
    token, body: {device: 'a'.repeat(256), paused: true},
  })).status, 413);
  const state = await json(service, statePath, {token});
  assert.equal(state.minimumMinutes, 20);
  assert.deepEqual(state.audit, []);
  assert.ok(state.devices.every(device => !device.paused));
});

test('the local changes persist, affect aggregate reports and can be restored', async t => {
  const options = {...fixture(t), adminCode};
  const service = await start(t, options);
  const baseline = await json(service, '/api/overview');
  const token = await login(service);
  const minimumChange = await json(service, changePath, {token, body: {minutes: 45}});
  assert.equal(minimumChange.minimumMinutes, 45);
  assert.ok(minimumChange.week.totals.unique < baseline.week.totals.unique);

  const paused = await json(service, changePath, {token, body: {device: 'phone-55', paused: true}});
  assert.equal(paused.week.totals.unique, minimumChange.week.totals.unique - 1);
  assert.ok(paused.visits.some(visit => visit.device === 'phone-55'));
  assert.deepEqual(await json(service, changePath, {
    token, body: {device: 'phone-55', paused: true},
  }), paused);
  assert.equal((await json(service, '/api/overview')).week.minimumMinutes, 45);
  assert.equal((await json(service, '/api/overview?minutes=20')).week.totals.unique,
    baseline.week.totals.unique - 1);
  assert.equal((await request(service, '/api/report.json?gap=1')).status, 409);

  const download = await request(service, '/api/report.json');
  assert.equal(download.status, 200);
  assert.match(download.headers['content-disposition'], /45min\.json/);
  assert.doesNotMatch(download.text, /participant|enrollment|device|phone-|tablet-|adult-|snapshots|startedAt|starts|visits|audit|session/);
  const report = JSON.parse(download.text);
  assert.deepEqual(Object.keys(report).sort(), ['mode', 'observations', 'timezone', 'week']);
  assert.deepEqual(report.week, paused.week);
  assert.equal(report.observations.length, 6);
  assert.equal((await request(service, '/api/report.json', {token, body: {minutes: 10}})).status, 405);

  await stop(service);
  const restarted = await start(t, options);
  assert.equal((await request(restarted, statePath, {token})).status, 401);
  const newToken = await login(restarted);
  const persisted = await json(restarted, statePath, {token: newToken});
  for (const key of ['minimumMinutes', 'devices', 'visits', 'audit', 'week']) {
    assert.deepEqual(persisted[key], paused[key]);
  }
  await json(restarted, changePath, {token: newToken, body: {device: 'phone-55', paused: false}});
  const restored = await json(restarted, changePath, {token: newToken, body: {minutes: 20}});
  assert.deepEqual(restored.audit.map(({action, target}) => [action, target]), [
    ['minimum', '20'], ['resume', 'phone-55'], ['pause', 'phone-55'], ['minimum', '45'],
  ]);
  const overview = await json(restarted, '/api/overview');
  assert.deepEqual(overview.week, baseline.week);
  assert.deepEqual(overview.observations, baseline.observations);
});

test('repeated invalid login codes trigger a cooldown even for the correct code', async t => {
  const service = await start(t, {...fixture(t), adminCode});
  for (let attempt = 0; attempt < 5; attempt++) {
    const wrong = await request(service, loginPath, {body: {code: '0000000000'}});
    assert.equal(wrong.status, 401);
  }
  const throttled = await request(service, loginPath, {body: {code: adminCode}});
  assert.equal(throttled.status, 429);
  assert.equal((await request(service, statePath)).status, 401);
});

test('a bad admin configuration does not initialize the simulation or the database',t=>{
  const settings = fixture(t);
  for (const adminCode of ['', '123', 1234567890, null]) {
    assert.throws(()=>createService({...settings,adminCode}),/admin code/);
  }
  for (const file of ['simulation.json','admin.sqlite']) assert.equal(existsSync(join(settings.dir,file)),false);
});

test('the server rejects an expired session even when the browser timer is suspended',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const service = await start(t,{...fixture(t),adminCode});
  const token = await login(service);
  t.mock.timers.tick(30*60*1000);
  assert.equal((await request(service,statePath,{token})).status,401);
  assert.equal((await request(service,changePath,{token,body:{minutes:45}})).status,401);
  const fresh = await login(service);
  assert.equal((await json(service,statePath,{token:fresh})).minimumMinutes,20);
});
