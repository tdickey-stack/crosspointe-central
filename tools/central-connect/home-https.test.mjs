import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {homeHttpsFlow} from './home-https.mjs';

const origin = 'https://wifi-home.crosspointe.tv:43880';
const operatorHost = '127.0.0.1:43727';
const phone = '192.168.5.10';
const otherPhone = '192.168.5.20';
const code = '618273';
const dashboard = 'local operator dashboard only';
const entryQuery = '?id=02%3A00%3A00%3A00%3A00%3A01';
const entry = '/guest/s/default/' + entryQuery;
const valid = {sample:'returning', adult:'yes', attendance:'agree-v2', pilotCode:code};

function fixture({rejectAdmission = false, delayed = []} = {}) {
  let time = Date.now();
  const admissions = [];
  const grants = [];
  const verifiedConnections = new Map();
  const verifier = {
    async admit({url, remoteAddress}) {
      const peer = remoteAddress.replace(/^::ffff:/, '');
      admissions.push({url, peer});
      if (delayed.length) throw Object.assign(Error('private'), {code:delayed.shift()});
      if (rejectAdmission) throw Object.assign(Error('controller unavailable'), {code:'controller-unavailable'});
      if (!verifiedConnections.has(peer)) {
        const connection = 'verified-' + verifiedConnections.size;
        let authorized = false;
        verifiedConnections.set(peer, {
          connection,
          async grant() { grants.push(peer); authorized = true; return true; },
          async present() { return authorized; },
          async status() { return authorized ? 'connected' : 'unknown'; },
        });
      }
      return verifiedConnections.get(peer);
    },
  };
  const app = homeHttpsFlow({verifier, code, now:() => time, dashboard, wait:async delay => { time += delay; }});
  async function send(url, {peer = phone, operator = false, encrypted = !operator, body, headers = {}} = {}) {
    const method = body === undefined ? 'GET' : 'POST';
    const req = Readable.from(body === undefined ? [] : [String(body)]);
    Object.assign(req, {url, method, socket:{remoteAddress:peer, encrypted}, headers:{
      host:operator ? operatorHost : new URL(origin).host,
      ...(method === 'POST' && {origin, 'content-type':'application/x-www-form-urlencoded'}), ...headers,
    }});
    const response = {headers:{}, setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
      writeHead(status, extra) {
        this.statusCode = this.status = status;
        for (const [name, value] of Object.entries(extra ?? {})) this.setHeader(name, value);
        return this;
      },
      end(body) { this.body = body; return this; }};
    await (operator ? app.handleOperator : app.handleGuest)(req, response);
    return response;
  }
  const read = async () => JSON.parse((await send('/reading', {operator:true, peer:'127.0.0.1'})).body);
  return {app, send, read, admissions, grants, advance: milliseconds => { time += milliseconds; }};
}

function secureCookie(response) {
  assert.equal(response.statusCode, 303);
  assert.equal(response.headers.location, '/');
  const [cookie, ...attributes] = response.headers['set-cookie'].split(';').map(part => part.trim());
  assert.match(cookie, /^[\w-]+=[^=]+/);
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) {
    assert.ok(attributes.includes(attribute), 'Missing cookie attribute ' + attribute);
  }
  return cookie;
}

async function form(send, peer, cookie) {
  const response = await send('/', {peer, headers:{cookie}});
  assert.equal(response.statusCode, 200);
  assert.match(response.body, /Choose a fictional guest/);
  assert.match(response.body, /name="pilotCode"/);
  assert.ok(!response.body.includes(code));
  assert.ok(!response.body.includes(dashboard));
  const csrf = response.body.match(/name="csrf" value="([^"]+)"/)?.[1];
  assert.ok(csrf, 'Missing CSRF token');
  return csrf;
}

function submit(send, peer, cookie, csrf, fields = {}, headers = {}) {
  return send('/connect', {peer, headers:{cookie, ...headers}, body:new URLSearchParams({...valid, csrf, ...fields})});
}

test('duplicate authenticated HTTPS redirects preserve the earlier form and grant only once', async () => {
  const {app, send, read, admissions, grants} = fixture();
  const first = secureCookie(await send(entry));
  const csrf = await form(send, phone, first);
  const second = secureCookie(await send('/' + entryQuery));
  assert.equal(second, first);
  assert.equal(await form(send, phone, second), csrf);
  assert.deepEqual(admissions.map(({url, peer}) => [url.origin, url.pathname, peer]),
    [[origin, '/guest/s/default/', phone], [origin, '/', phone]]);

  const connected = await submit(send, phone, first, csrf);
  assert.equal(connected.statusCode, 303);
  assert.equal(connected.headers.location, '/');
  await app.tick();
  const reading = await read();
  assert.equal(reading.linked, true);
  assert.equal(reading.outcome, 'match');
  assert.doesNotMatch(JSON.stringify(reading), /618273|verified-|192\.168\.|02:00/i);
  await submit(send, phone, first, csrf);
  assert.deepEqual(grants, [phone]);
});

test('requests require the actual TLS socket, exact authority and an eligible guest peer', async () => {
  const {send, admissions, grants} = fixture();
  const spoofed = {'x-forwarded-for':phone, 'x-forwarded-host':new URL(origin).host, 'x-forwarded-proto':'https'};
  for (const options of [{peer:'192.168.4.10'}, {peer:'192.168.5.0'}, {peer:'192.168.5.1'},
    {peer:'192.168.5.255'}, {encrypted:false}, {headers:{host:'example.test:43880'}},
    {headers:{host:'wifi-home.crosspointe.tv'}}]) {
    const rejected = await send(entry, {...options, headers:{...spoofed, ...options.headers}});
    assert.ok(rejected.statusCode >= 400);
    assert.equal(rejected.headers['set-cookie'], undefined);
  }
  assert.equal(admissions.length, 0);
  const missingSession = await send('/');
  assert.ok(missingSession.statusCode >= 400);
  const cookie = secureCookie(await send(entry, {peer:'::ffff:192.168.5.2'}));
  assert.match(await form(send, '192.168.5.2', cookie), /\S+/);
  assert.equal(grants.length, 0);
});

test('a failed verifier cannot mint a session and the operator dashboard is accessible only over loopback', async () => {
  const {send, grants} = fixture({rejectAdmission:true});
  const rejected = await send(entry);
  assert.ok(rejected.statusCode >= 400);
  assert.equal(rejected.headers['set-cookie'], undefined);
  assert.ok(!(rejected.body ?? '').includes(code));
  for (const path of ['/scoreboard', '/reading']) {
    for (const options of [{}, {operator:true, peer:phone, headers:{'x-forwarded-for':'127.0.0.1'}},
      {operator:true, peer:'127.0.0.1', headers:{host:'example.test', 'x-forwarded-host':operatorHost}}]) {
      const response = await send(path, options);
      assert.ok(response.statusCode >= 400);
      assert.ok(!(response.body ?? '').includes(dashboard));
      assert.ok(!(response.body ?? '').includes(code));
    }
  }
  const board = await send('/scoreboard', {operator:true, peer:'127.0.0.1'});
  assert.equal(board.body, dashboard);
  assert.equal(grants.length, 0);
});

test('form validation, peer binding and Origin checks prevent grants with a correct pilot code', async () => {
  const {send, grants} = fixture();
  const cookie = secureCookie(await send(entry));
  for (const fields of [{sample:'invalid'}, {adult:''}, {attendance:'anything'}, {csrf:'wrong'},
    {pilotCode:'12345'}, {email:'contact@example.test'}]) {
    await submit(send, phone, cookie, await form(send, phone, cookie), fields);
  }
  const csrf = await form(send, phone, cookie);
  assert.ok((await send('/', {peer:otherPhone, headers:{cookie}})).statusCode >= 400);
  await submit(send, otherPhone, cookie, csrf, {}, {'x-forwarded-for':phone});
  await submit(send, phone, cookie, csrf, {}, {origin:'https://example.test', 'x-forwarded-host':new URL(origin).host});
  const duplicateCode = new URLSearchParams({...valid, csrf});
  duplicateCode.append('pilotCode', code);
  await send('/connect', {headers:{cookie}, body:duplicateCode});
  assert.deepEqual(grants, []);
  await submit(send, phone, cookie, await form(send, phone, cookie));
  assert.deepEqual(grants, [phone]);
});

test('five incorrect code submissions exhaust the shared approval, even across different sessions', async () => {
  const {send, read, grants} = fixture();
  const first = secureCookie(await send(entry));
  const second = secureCookie(await send(entry, {peer:otherPhone}));
  for (let attempt = 0; attempt < 5; attempt++) {
    const peer = attempt % 2 ? phone : otherPhone;
    const cookie = peer === phone ? first : second;
    const denied = await submit(send, peer, cookie, await form(send, peer, cookie), {pilotCode:'111111'});
    assert.doesNotMatch(denied.body ?? '', /618273|111111/);
    assert.equal(grants.length, 0);
  }
  await submit(send, phone, first, await form(send, phone, first));
  assert.deepEqual(grants, []);
  assert.equal((await read()).linked, false);
});

test('the fifth try can still authorize access when the first four codes were incorrect', async () => {
  const {send, grants} = fixture();
  const cookie = secureCookie(await send(entry));
  for (let attempt = 0; attempt < 4; attempt++) {
    await submit(send, phone, cookie, await form(send, phone, cookie), {pilotCode:'111111'});
    assert.equal(grants.length, 0);
  }
  await submit(send, phone, cookie, await form(send, phone, cookie));
  assert.deepEqual(grants, [phone]);
});

test('a correct code from an open form cannot grant access after ten minutes', async () => {
  const {send, read, grants, advance} = fixture();
  const first = secureCookie(await send(entry));
  const csrf = await form(send, phone, first);
  advance(600000);
  await submit(send, phone, first, csrf);
  assert.deepEqual(grants, []);
  assert.equal((await read()).linked, false);
});

test('concurrent valid submissions can consume the code only once across independently admitted guests', async () => {
  const {send, read, grants} = fixture();
  const first = secureCookie(await send(entry));
  const second = secureCookie(await send(entry, {peer:otherPhone}));
  const firstCsrf = await form(send, phone, first);
  const secondCsrf = await form(send, otherPhone, second);
  await Promise.all([
    submit(send, phone, first, firstCsrf),
    submit(send, otherPhone, second, secondCsrf),
  ]);
  assert.equal(grants.length, 1);
  assert.equal((await read()).linked, true);
});

test('a new guest can settle without a second join, code entry or switching candidates',async()=>{
  const {send,admissions,grants} = fixture({delayed:['not-connected','peer-ip-missing','not-guest']});
  const cookie = secureCookie(await send(entry));
  assert.equal(admissions.length,4);
  assert.ok(admissions.every(a=>a.peer===phone && a.url.href===origin+entry));
  assert.equal(grants.length,0);
  await submit(send,phone,cookie,await form(send,phone,cookie));
  assert.deepEqual(grants,[phone]);
});

test('persistent mismatch stays disabled, exposes only a fixed operator label and stops retrying',async()=>{
  const {send,admissions,read,grants} = fixture({delayed:Array(10).fill('peer-ip-mismatch')});
  const rejected = await send(entry);
  assert.equal(rejected.statusCode,403);
  assert.equal(rejected.headers['set-cookie'],undefined);
  assert.equal(admissions.length,6);
  assert.equal((await read()).lastCheck,'peer-ip-mismatch');
  assert.equal(grants.length,0);
  const bad = fixture({delayed:['wrong-uplink']});
  assert.equal((await bad.send(entry)).statusCode,403);
  assert.equal(bad.admissions.length,1);
});
