import assert from "node:assert/strict";
import test from "node:test";
import {createStudioApprovalStatusMonitor} from "../src/studio/approval-status-monitor.js";

const pkg = (id = "request", revision = 1) => ({id, revision, canManage: true, studioItems: []});
const flush = () => new Promise(resolve => setImmediate(resolve));

test("approval monitoring responds to new revisions and detaches old subscriptions", async () => {
  let packages = [pkg()];
  let calls = 0;
  const listeners = new Map();
  const stopped = [];
  const states = [];
  const monitor = createStudioApprovalStatusMonitor({projectId: "project", onChange: state => states.push(state), client: {
    listStudio: async id => { assert.equal(id, "project"); calls++; return {packages}; },
    watch: (id, onUpdate, onError) => { listeners.set(id, {onUpdate, onError}); return () => stopped.push(id); },
  }});
  await monitor.refresh();
  monitor.watch("request");
  listeners.get("request").onUpdate(1);
  await flush();
  assert.equal(calls, 1);
  packages = [pkg("request", 2)];
  listeners.get("request").onUpdate(2);
  await flush();
  assert.equal(calls, 2);
  assert.equal(states.at(-1).packages[0].revision, 2);
  monitor.watch("other");
  listeners.get("request").onUpdate(3);
  await flush();
  assert.equal(calls, 2);
  assert.deepEqual(stopped, ["request"]);
  monitor.dispose();
  listeners.get("other").onError();
  await flush();
  assert.equal(calls, 2);
  assert.deepEqual(stopped, ["request", "other"]);
});

test("overlapping refresh signals coalesce and fetch the final state", async () => {
  let resolve;
  let calls = 0;
  const states = [];
  const monitor = createStudioApprovalStatusMonitor({projectId: "p", onChange: state => states.push(state), client: {
    listStudio: () => { calls++; return new Promise(done => { resolve = done; }); },
  }});
  const first = monitor.refresh();
  monitor.refresh();
  monitor.refresh();
  await flush();
  assert.equal(calls, 1);
  resolve({packages: [pkg()]});
  await first;
  await flush();
  assert.equal(calls, 2);
  resolve({packages: [pkg("request", 2)]});
  await flush();
  assert.equal(states.at(-1).packages[0].revision, 2);
  monitor.dispose();
});

test("failed refresh removes stale approval claims and recovery restores them", async () => {
  let failure;
  const states = [];
  const monitor = createStudioApprovalStatusMonitor({projectId: "p", onChange: state => states.push(state), client: {
    listStudio: async () => { if (failure) throw failure; return {packages: [pkg()]}; },
  }});
  await monitor.refresh();
  failure = Object.assign(Error("Permission revoked"), {status: 403});
  await monitor.refresh();
  assert.deepEqual(states.at(-1).packages, []);
  assert.match(states.at(-1).error, /no longer available/);
  failure = undefined;
  await monitor.refresh();
  assert.equal(states.at(-1).packages.length, 1);
  assert.equal(states.at(-1).error, "");
  monitor.dispose();
});

test("late responses cannot update a disposed project and legacy API data is not mistaken for unsubmitted", async () => {
  let resolve;
  const states = [];
  const monitor = createStudioApprovalStatusMonitor({projectId: "p", onChange: state => states.push(state), client: {
    listStudio: () => new Promise(done => { resolve = done; }),
  }});
  const pending = monitor.refresh();
  await flush();
  monitor.dispose();
  resolve({packages: [pkg()]});
  await pending;
  assert.equal(states.length, 0);
  const legacy = createStudioApprovalStatusMonitor({projectId: "p", onChange: state => states.push(state), client: {
    listStudio: async () => ({packages: [{id: "request", canManage: true}]}),
  }});
  await legacy.refresh();
  assert.ok(states.at(-1).error);
  assert.deepEqual(states.at(-1).packages, []);
  legacy.dispose();
});
