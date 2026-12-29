import assert from "node:assert/strict";
import test from "node:test";
import {seedPlan as plan} from "../functions/devotional-seed.js";

let moduleNumber = 0;
const load = () => import("../src/devotional-metrics.mjs?" + ++moduleNumber);
const settle = () => new Promise(resolve => setImmediate(resolve));
const start = [plan.id, 2, plan.days[1].refs[1]];
const ids = plan.days.map(d => d.id);

async function browser(t) {
  const rows = new Map();
  const requests = [];
  const listeners = new Map();
  let generated = 0;
  const client = {
    crypto: {getRandomValues(bytes) { return bytes.fill(++generated); }},
    localStorage: {
      get length() { return rows.size; },
      key: i => [...rows.keys()][i],
      getItem: k => rows.get(k) ?? null,
      setItem: (k, v) => rows.set(k, v),
    },
    navigator: {onLine: true},
    addEventListener: (name, fn) => listeners.set(name, fn),
    fetch(url, options) {
      return new Promise((resolve, reject) => {
        requests.push({url, options, body: JSON.parse(options.body), reject,
          async answer(status = 200) {
            resolve({ok: status === 200, status});
            await settle();
          }});
      });
    },
  };
  const previous = globalThis.window;
  globalThis.window = client;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const online = () => {
    client.navigator.onLine = true;
    listeners.get("online")();
  };
  return {client, rows, requests, online, ...await load()};
}

test("loading, unstarted undos and malformed links emit nothing", async t => {
  const {rows, requests, trackPlanDays, trackPlanStart, online} = await browser(t);
  trackPlanDays(plan, []);
  trackPlanDays(plan, ["removed"]);
  trackPlanStart(null, 2, start[2]);
  trackPlanStart(plan.id, 1, "narrative or URL");
  trackPlanStart(plan.id, 0, start[2]);
  trackPlanStart(plan.id, 1, "John 3:16");
  online();
  assert.equal(rows.size, 0);
  assert.equal(requests.length, 0);
});

test("sends only the first assigned open and scopes tokens by plan", async t => {
  const {requests, rows, trackPlanStart, trackPlanDays} = await browser(t);
  trackPlanStart(...start);
  trackPlanStart(...start);
  assert.equal(requests.length, 1);
  const {url, options, body} = requests[0];
  const {token} = body;
  assert.match(token, /^[a-f0-9]{32}$/);
  assert.equal(url, "/api/devotional-progress");
  assert.equal(options.method, "POST");
  assert.equal(options.headers["Content-Type"], "application/json");
  assert.equal(options.credentials, "omit");
  assert.equal(options.keepalive, true);
  assert.equal(options.referrerPolicy, "origin");
  assert.equal(options.redirect, "error");
  assert.deepEqual(body, {id: plan.id, token, day: start[1], passage: start[2]});
  await requests[0].answer();
  trackPlanStart(plan.id, 1, plan.days[0].refs[0]);
  const reloaded = await load();
  reloaded.trackPlanStart(...start);
  assert.equal(requests.length, 1);
  assert.ok(![...rows.values()][0].includes(start[2]));
  trackPlanDays(plan, [ids[1]]);
  assert.deepEqual(requests[1].body, {id: plan.id, token, version: 1, done: [ids[1]]});
  await requests[1].answer();
  trackPlanDays({...plan, id: "other-plan"}, [ids[1]]);
  assert.notEqual(requests[2].body.token, token);
});

test("marks alone can start a plan and undo supersedes an in-flight mark", async t => {
  const {requests, online, trackPlanDays} = await browser(t);
  trackPlanDays(plan, [ids[1], ids[0]]);
  await requests[0].answer();
  trackPlanDays(plan, new Set([ids[0], ids[1]]));
  assert.equal(requests.length, 1);
  trackPlanDays(plan, [ids[0]]);
  trackPlanDays(plan, []);
  const {token} = requests[0].body;
  assert.deepEqual(requests[2].body, {id: plan.id, token, version: 3, done: [], undo: ids[0]});
  await requests[2].answer(503);
  await requests[1].answer();
  online();
  assert.deepEqual(requests[3].body, requests[2].body);
  await requests[3].answer();
  online();
  assert.equal(requests.length, 4);
});

test("offline changes coalesce and survive network failure and reload", async t => {
  const {client, requests, online, trackPlanDays, trackPlanStart} = await browser(t);
  client.navigator.onLine = false;
  trackPlanStart(...start);
  trackPlanDays(plan, [ids[1]]);
  trackPlanDays(plan, []);
  await load();
  assert.equal(requests.length, 0);
  online();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, {id: plan.id, token: requests[0].body.token,
    version: 2, done: [], undo: ids[1]});
  requests[0].reject(new Error("offline"));
  await settle();
  await load();
  assert.deepEqual(requests[1].body, requests[0].body);
  await requests[1].answer();
  await load();
  assert.equal(requests.length, 2);
});

test("retired assignments stop retrying and do not block future starts", async t => {
  const {requests, trackPlanStart, trackPlanDays, online} = await browser(t);
  trackPlanDays(plan, [ids[1]]);
  await requests[0].answer();
  trackPlanDays(plan, ids);
  await requests[1].answer(400);
  online();
  assert.equal(requests.length, 2);
  trackPlanStart(...start);
  await requests[2].answer(404);
  online();
  assert.equal(requests.length, 3);
  trackPlanStart(plan.id, 1, plan.days[0].refs[0]);
  await requests[3].answer();
  trackPlanDays(plan, [ids[0]]);
  assert.equal(requests[4].body.version, 3);
  assert.ok(requests.every(r => r.body.token === requests[0].body.token));
});

test("a modified local retry record cannot post arbitrary material", async t => {
  const {client, requests, rows, trackPlanStart, trackPlanDays, online} = await browser(t);
  client.navigator.onLine = false;
  trackPlanStart(...start);
  trackPlanDays({...plan, id: "other-plan"}, [ids[1]]);
  const [[a, first], [b, second]] = [...rows];
  rows.set(a, JSON.stringify({...JSON.parse(first), passage: "https://invalid.example"}));
  rows.set(b, JSON.stringify({...JSON.parse(second), uid: "private"}));
  online();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, {id: "other-plan", token: JSON.parse(second).token,
    version: 1, done: [ids[1]]});
});

test("blocked storage skips telemetry without throwing", async t => {
  const {client, requests, trackPlanStart, trackPlanDays, online} = await browser(t);
  const blocked = () => { throw new Error("denied"); };
  client.localStorage.setItem = blocked;
  trackPlanStart(...start);
  trackPlanDays(plan, ids);
  Object.defineProperty(client, "localStorage", {get: blocked});
  online();
  await load();
  trackPlanDays(plan, ids);
  trackPlanStart(...start);
  assert.equal(requests.length, 0);
});
