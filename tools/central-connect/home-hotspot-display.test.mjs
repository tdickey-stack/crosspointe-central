import test from 'node:test';
import assert from 'node:assert/strict';
import {configureDisplay, homeHotspotDisplay} from './home-hotspot-display.mjs';

const settings = {host:'192.168.2.5', ap:'02:00:00:00:00:02'};
const guest = '192.168.5.10';
const otherGuest = '192.168.5.20';
const mac = '02:00:00:00:00:01';
const newMac = '02:00:00:00:00:03';
const guestPath = '/guest/s/default/';
const query = new URLSearchParams({id:mac, ap:settings.ap, ssid:'Hogwarts', url:'https://probe.example/'});
const entry = guestPath + '?' + query;

function fixture() {
  const stages = [];
  let time = Date.now();
  const app = homeHotspotDisplay({...settings, stage: name => stages.push(name), now: () => time});
  async function send(url, {remote = guest, method = 'GET', headers = {}} = {}) {
    const req = {url, method, socket:{remoteAddress:remote},
      headers:{host:new URL(app.origin).host, ...headers},
      [Symbol.asyncIterator]() { assert.fail('Display check tried to read a request body'); }};
    const res = {headers:{}, setHeader(name, value) { this.headers[name] = value; },
      writeHead(status, headers) {
        this.statusCode = status;
        Object.assign(this.headers, headers);
        return this;
      },
      end(body) { this.body = body; }};
    await app.handleGuest(req, res);
    return res;
  }
  return {app, send, stages, advance: milliseconds => { time += milliseconds; }};
}

function readDisplayCookie(response) {
  assert.equal(response.statusCode, 303);
  assert.equal(response.headers.Location, '/');
  const [cookie, ...attributes] = response.headers['Set-Cookie'].split(';').map(part => part.trim());
  assert.match(cookie, /^cc_display=.+$/);
  for (const attribute of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=600']) {
    assert.ok(attributes.includes(attribute), `Missing cookie attribute ${attribute}`);
  }
  return cookie;
}

test('display configuration asks only for the wired address, Hogwarts confirmation and AP', async () => {
  const prompts = [];
  const answers = [settings.host, 'HOGWARTS', settings.ap.replaceAll(':', '-')];
  const typed = await configureDisplay(async (...args) => {
    assert.equal(args.length, 1);
    prompts.push(args[0]);
    return answers.shift();
  }, [settings.host]);
  assert.deepEqual(typed, settings);
  assert.equal(prompts.length, 3);
  assert.match(prompts.join(' '), /wired LAN.*HOGWARTS.*(?:access point|AP)/i);
  assert.doesNotMatch(prompts.join(' '), /\bkey\b|certificate|credential|site ID|console address|phone/i);
  for (const invalid of [{host:'0.0.0.0'}, {host:'192.168.5.77'}, {ap:'wrong'}]) {
    assert.throws(() => homeHotspotDisplay({...typed, ...invalid}));
  }
  await assert.rejects(configureDisplay(async () => '', [settings.host]));
  const unconfirmed = [settings.host, 'MY PHONE'];
  await assert.rejects(configureDisplay(async () => unconfirmed.shift(), [settings.host]));
});

test('both redirect shapes support the guest range and show the branded page with disabled controls', async () => {
  const {app, send, stages} = fixture();
  assert.equal(app.origin, 'http://' + settings.host + ':43880');
  for (const address of ['192.168.5.2', '::ffff:192.168.5.254', '192.168.5.1', '192.168.4.2']) {
    app.observeConnection({remoteAddress:address});
  }
  assert.deepEqual(stages, ['guest-tcp', 'guest-tcp']);
  for (const [path, remote, follow] of [[entry, '192.168.5.2', '192.168.5.2'],
    ['/?' + query, '::ffff:192.168.5.254', '192.168.5.254']]) {
    const cookie = readDisplayCookie(await send(path, {remote}));
    assert.equal((await send('/', {remote:follow})).statusCode, 403);
    const page = await send('/', {remote:follow, headers:{cookie}});
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /Welcome to CrossPointe/);
    assert.match(page.body, /Display only/i);
    assert.match(page.body, /<button[^>]+disabled/);
    assert.match(page.body, /Device linking and visit counting are disabled/);
    assert.doesNotMatch(page.body, /probe\.example|<script|<form\b|\bcsrf\b|one-hour test/i);
  }
  assert.deepEqual(stages, ['guest-tcp', 'guest-tcp', 'redirect-accepted', 'missing-session', 'page-served',
    'redirect-accepted', 'missing-session', 'page-served']);
});

test('out-of-scope peers, mismatched host and malformed entries cannot get a cookie', async () => {
  const {send, stages} = fixture();
  for (const remote of ['192.168.4.10', '192.168.50.10', '192.168.5.0', '192.168.5.1',
    '192.168.5.255', '::ffff:192.168.6.10', '::1', '127.0.0.1']) {
    const response = await send(entry, {remote, headers:{'x-forwarded-for':guest}});
    assert.equal(response.statusCode, 403);
    assert.equal(response.headers['Set-Cookie'], undefined);
  }
  assert.equal((await send(entry, {headers:{host:'probe.example'}})).statusCode, 403);
  assert.deepEqual(stages, []);
  const paths = [entry.replace('Hogwarts', 'Other'), '/guest/s/other/?' + query, guestPath,
    guestPath + '?id=bad&ap=' + encodeURIComponent(settings.ap) + '&ssid=Hogwarts',
    guestPath + '?ap=' + encodeURIComponent(settings.ap) + '&ssid=Hogwarts',
    '/?' + query.toString().replace('ap=02', 'ap=03'), entry + '&id=' + encodeURIComponent(mac),
    entry + '&url=https%3A%2F%2Fother.example'];
  for (const path of paths) {
    const response = await send(path);
    assert.equal(response.headers['Set-Cookie'], undefined);
    if (path.startsWith('/guest/s/other/') || path === guestPath) assert.equal(response.statusCode, 404);
    else {
      assert.equal(response.statusCode, 200);
      assert.doesNotMatch(response.body, /<form|probe\.example|other\.example|name="csrf"/i);
      assert.match(response.body, /Connect disabled/);
    }
  }
  assert.deepEqual(stages, ['different-ssid', 'unverified-preview-served', 'unexpected-path', 'unexpected-path',
    'invalid-id', 'unverified-preview-served', 'missing-id', 'unverified-preview-served',
    'different-ap', 'unverified-preview-served', 'duplicate-parameter', 'unverified-preview-served',
    'duplicate-parameter', 'unverified-preview-served']);
});

test('fresh redirects allow IP and private MAC changes while concurrent cookies stay scoped to their peer', async () => {
  const {send} = fixture();
  const first = readDisplayCookie(await send(entry, {remote:guest}));
  const second = readDisplayCookie(await send(entry, {remote:otherGuest}));
  assert.notEqual(first, second);
  const allowed = await Promise.all([
    send('/', {remote:guest, headers:{cookie:first}}),
    send('/', {remote:otherGuest, headers:{cookie:second}}),
  ]);
  assert.deepEqual(allowed.map(response => response.statusCode), [200, 200]);
  assert.equal((await send('/', {remote:otherGuest, headers:{cookie:first}})).statusCode, 403);
  assert.equal((await send('/', {remote:guest, headers:{cookie:second}})).statusCode, 403);

  const changedMac = new URLSearchParams(query);
  changedMac.set('id', newMac);
  for (const remote of [otherGuest, '192.168.5.30']) {
    const cookie = readDisplayCookie(await send('/?' + changedMac, {remote}));
    assert.equal((await send('/', {remote, headers:{cookie}})).statusCode, 200);
  }
});

test('display mode denies non-GET requests, has no dashboard and expires at ten minutes', async () => {
  const {app, send, stages, advance} = fixture();
  const cookie = readDisplayCookie(await send(entry));
  const headers = {cookie, origin:app.origin, 'content-type':'application/x-www-form-urlencoded'};
  for (const [method, path] of [['POST', '/connect'], ['POST', '/unlink'], ['POST', '/again'],
    ['POST', '/'], ['POST', entry], ['HEAD', '/'], ['OPTIONS', entry], ['PUT', '/connect']]) {
    const response = await send(path, {method, headers});
    assert.equal(response.statusCode, 405);
    assert.equal(response.headers.Location, undefined);
  }
  assert.equal((await send('/scoreboard', {headers})).statusCode, 404);
  assert.equal((await send('/reading', {headers})).statusCode, 404);
  assert.deepEqual(stages, ['redirect-accepted']);
  advance(599999);
  assert.match((await send('/', {headers})).body, /Welcome to CrossPointe/);
  advance(1);
  assert.equal((await send('/', {headers})).statusCode, 410);
  assert.equal((await send(entry)).statusCode, 410);
});

test('automatic join with no SSID and a mismatched AP serves only the public preview, even on repeat', async () => {
  const {send, stages} = fixture();
  const params = new URLSearchParams({id:mac, ap:'02:00:00:00:00:99', url:'http://probe.example/'});
  for (const path of ['/?', guestPath + '?', '/?']) {
    const preview = await send(path + params);
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.headers['Set-Cookie'], undefined);
    assert.equal(preview.headers['Cache-Control'], 'no-store');
    assert.equal(preview.headers['Referrer-Policy'], 'no-referrer');
    assert.match(preview.headers['Content-Security-Policy'], /form-action 'none'/);
    assert.match(preview.body, /Welcome to CrossPointe/);
    assert.doesNotMatch(preview.body, /<form|<script|probe\.example|02:00:00:00|name="csrf"/i);
    assert.equal((await send('/connect', {method:'POST'})).statusCode, 405);
  }
  assert.deepEqual(stages, Array(3).fill(['different-ap','missing-ssid','unverified-preview-served']).flat());
  assert.equal((await send('/')).statusCode, 403);
});
