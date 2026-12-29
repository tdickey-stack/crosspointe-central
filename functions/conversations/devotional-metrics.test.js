import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {seedPlan} from "../devotional-seed.js";
import {createSermonLinksApi} from "./sermon-links.js";
import {InputError} from "./keyword-workflows.js";
import {recordProgress, getPlanStats} from "./devotional-metrics.js";

const plan = {...seedPlan, id: "three-days"};
const ids = plan.days.map((d) => d.id);
const now = () => Date.parse(plan.publishedAt) + 1000;
const token = "a1".repeat(16);
const open = {day: 2, passage: "1TI.1.12-17"};

// Serialize concurrent transactions with atomic commit and enforce the
// Firestore constraint that all reads must precede any writes.
function fixture() {
  const rows = new Map();
  const publish = (versions, id = plan.id) =>
    rows.set("centralDevotionals/" + id, versions);
  publish({published: plan});
  let queue = Promise.resolve();
  function collection(path) {
    const doc = (id) => {
      const key = path + "/" + id;
      const ref = {id, key, get: async () => ({
        ref, id, exists: rows.has(key),
        data: () => structuredClone(rows.get(key)),
      })};
      return ref;
    };
    const get = async () => {
      const keys = [...rows.keys()].filter((k) => k.startsWith(path + "/"));
      return {docs: await Promise.all(keys.map((k) =>
        doc(k.split("/").at(-1)).get()))};
    };
    return {doc, get, select: () => ({get})};
  }
  function runTransaction(fn) {
    const result = queue.then(async () => {
      const writes = [];
      const get = (ref) => {
        assert.equal(writes.length, 0);
        return ref.get();
      };
      const value = await fn({get,
        getAll: (...refs) => Promise.all(refs.map(get)),
        set: (ref, value) => writes.push(() => rows.set(ref.key, value)),
        delete: (ref) => writes.push(() => rows.delete(ref.key))});
      writes.forEach((write) => write());
      return value;
    });
    queue = result.catch(() => {});
    return result;
  }
  const db = {collection, runTransaction};
  const send = (data) => recordProgress({db, now,
    body: {id: plan.id, token, ...data}});
  const stats = (id = plan.id) => getPlanStats({db, now, id});
  return {db, send, stats, rows, publish};
}

function totals(started, participating, completed, counts, live = plan) {
  return {started, participating, completed, publishedAt: live.publishedAt,
    days: live.days.map(({id, title}, i) =>
      ({id, title, completed: counts[i]}))};
}

test("valid opens and marks count browsers once, including late retries",
    async () => {
      const {send, stats} = fixture();
      assert.deepEqual(await stats(), totals(0, 0, 0, [0, 0, 0]));
      assert.deepEqual(await send(open), {ok: true});
      await send({day: 1, passage: plan.days[0].refs[0]});
      assert.deepEqual(await stats(), totals(1, 0, 0, [0, 0, 0]));
      const second = "b2".repeat(16);
      await send({token: second, version: 1, done: [ids[1]]});
      assert.deepEqual(await stats(), totals(2, 1, 0, [0, 1, 0]));
      await send({version: 3, done: ids});
      await send({version: 3, done: ids});
      await send({version: 2, done: [ids[2]]});
      await send(open);
      assert.deepEqual(await stats(), totals(2, 2, 1, [1, 2, 1]));
      await send({version: 4, done: [ids[2]]});
      await send({token: second, version: 2, done: [], undo: ids[1]});
      assert.deepEqual(await stats(), totals(2, 1, 0, [0, 0, 1]));
      await send({version: 5, done: [], undo: ids[2]});
      await send({version: 4, done: ids});
      assert.deepEqual(await stats(), totals(2, 0, 0, [0, 0, 0]));
    });

test("offline undo can precede its mark and prevents replay", async () => {
  const {send, stats} = fixture();
  await send({version: 2, done: [], undo: ids[1]});
  await send({version: 1, done: [ids[1]]});
  assert.deepEqual(await stats(), totals(1, 0, 0, [0, 0, 0]));
});

test("completion follows the live day IDs across revisions", async () => {
  const {send, stats, publish} = fixture();
  const [first, second, third] = plan.days;
  await send({version: 1, done: [ids[0], ids[2]]});
  await send({token: "c0".repeat(16), version: 1, done: [ids[1]]});
  const revised = {...plan, days: [{...third, title: "New title"}, first],
    publishedAt: new Date(now()).toISOString()};
  publish({published: revised, draft: plan});
  assert.deepEqual(await stats(), totals(2, 1, 1, [1, 1], revised));
  const added = {...revised, days: [...revised.days, {...second, id: "new"}]};
  publish({published: added});
  assert.deepEqual(await stats(), totals(2, 1, 0, [1, 1, 0], added));
  await assert.rejects(send({version: 2, done: ids}), {status: 400});
  await send({version: 3, done: ["new", ids[2], ids[0]]});
  assert.deepEqual(await stats(), totals(2, 1, 1, [1, 1, 1], added));
});

test("coalesces concurrent updates and removes empty groups", async () => {
  const {send, rows, stats} = fixture();
  const tokens = Array.from({length: 40}, (_, i) =>
    i.toString(16).padStart(32, "0"));
  await Promise.all(tokens.flatMap((token) => [
    send({...open, token}), send({...open, token}),
    send({token, version: 1, done: ids}),
    send({token, version: 2, done: [...ids].reverse()}),
  ]));
  assert.deepEqual(await stats(), totals(40, 40, 40, [40, 40, 40]));
  const groups = [...rows].filter(([k]) => k.includes("/groups/"));
  assert.ok(groups.length <= 16);
  assert.ok(groups.every(([, g]) => g.count > 0 && g.done.length === 3));
});

test("does not store tokens, passages or narrative, even across plans",
    async () => {
      const {rows, send, publish, stats} = fixture();
      const other = {...plan, id: "other-plan"};
      publish({published: other}, other.id);
      await send(open);
      await send({id: other.id, version: 1, done: ids});
      assert.deepEqual(await stats(), totals(1, 0, 0, [0, 0, 0]));
      assert.deepEqual(await stats(other.id), totals(1, 1, 1, [1, 1, 1]));
      const metrics = [...rows].filter(([k]) => k.includes("Metrics/"));
      const keys = metrics.filter(([k]) => k.includes("/readers/"))
          .map(([k]) => k.split("/").at(-1));
      assert.equal(new Set(keys).size, 2);
      assert.ok(keys.every((key) => /^[a-f0-9]{64}$/.test(key)));
      for (const value of [token, open.passage, plan.days[0].body]) {
        assert.ok(!JSON.stringify(metrics).includes(value));
      }
    });

test("only accepts live assignments and a bounded anonymous payload",
    async () => {
      const {send, stats, rows, publish} = fixture();
      const mark = {version: 1, done: ids};
      for (const bad of [{}, {...open, day: 1}, {...open, day: "2"},
        {...open, passage: "1 Timothy 1:12-17"}, {...open, token: ""},
        {...open, token: ["a".repeat(32)]}, {...open, uid: "staff"},
        {...mark, messageId: "private"}, {...mark, version: 0},
        {...mark, version: 1.1}, {...mark, version: Number.MAX_VALUE},
        {...mark, done: [ids[0], ids[0]]}, {...mark, done: ["not-a-day"]},
        {...mark, done: []}, {done: [], undo: ids[0], version: 1},
        {done: [], version: 2}, {done: [], version: 2, undo: "invalid"}]) {
        await assert.rejects(send(bad), (error) =>
          error instanceof InputError && error.status === 400);
      }
      const future = {...plan, publishedAt: new Date(now() + 1).toISOString()};
      for (const versions of [{}, {draft: plan}, {scheduled: future},
        {published: future}, {published: {...plan, id: "elsewhere"}}]) {
        publish(versions);
        await assert.rejects(send(open), {status: 404});
        await assert.rejects(stats(), {status: 404});
      }
      await assert.rejects(send({...open, id: "../invalid"}), {status: 404});
      assert.equal(rows.size, 1);
      publish({scheduled: plan});
      await send(open);
      assert.deepEqual(await stats(), totals(1, 0, 0, [0, 0, 0]));
    });

function api() {
  const data = fixture();
  const {db, rows} = data;
  for (const role of ["view", "edit", "none"]) {
    rows.set("centralAdmin/root/users/" + role, {active: true,
      pageAccess: {keywordManager: role}});
  }
  const handler = createSermonLinksApi({db, now, env: {},
    verifyToken: async (uid) => ({uid, approvalsGuest: uid === "guest"})});
  const request = async (req, status = 200) => {
    const res = {code: 200, set() {}, status(code) {
      this.code = code;
      return this;
    }, json(value) {
      this.value = value;
    }};
    await handler({method: "POST", ...req}, res);
    assert.equal(res.code, status, JSON.stringify(res.value));
    return res.value;
  };
  const post = (changes, status, fields = {}, overrides = {}) => {
    const body = {id: plan.id, token, ...changes};
    return request({path: "/api/devotional-progress", body,
      headers: {"origin": "https://central.crosspointe.tv",
        "content-type": "application/json", ...fields},
      rawBody: Buffer.from(JSON.stringify(body)), ...overrides}, status);
  };
  const admin = (role, status, body = {action: "devotionalStats",
    id: plan.id}) => request({path: "/api/sermon-links", body,
    headers: role ? {authorization: "Bearer " + role} : {}}, status);
  return {...data, post, admin};
}

test("progress POST accepts only registered origins and bounded JSON",
    async () => {
      const {post, stats} = api();
      for (const origin of [undefined, "null", "https://other.example",
        "https://central.crosspointe.tv.example", "http://localhost:5000"]) {
        await post(open, 403, {origin});
      }
      await post(open, 415, {"content-type": "text/plain"});
      await post(open, 405, {}, {method: "GET"});
      await post(open, 413, {}, {rawBody: Buffer.alloc(10000)});
      await post(open, 413, {"content-length": "10000"});
      await post({action: "devotionalStats"}, 400);
      assert.deepEqual(await stats(), totals(0, 0, 0, [0, 0, 0]));
      assert.deepEqual(await post(open), {ok: true});
      assert.deepEqual(await stats(), totals(1, 0, 0, [0, 0, 0]));
    });

test("the longest valid day IDs fit a complete 90-day submission", async () => {
  const {post, stats, publish} = api();
  const days = Array.from({length: 90}, (_, index) => ({
    ...plan.days[0], id: String(index).padStart(80, "d"),
  }));
  publish({published: {...plan, days}});
  await post({version: 90, done: days.map((d) => d.id)});
  assert.equal((await stats()).completed, 1);
});

test("staff can review the last published totals after withdrawal",
    async () => {
      const {post, admin} = api();
      await post({version: 1, done: ids});
      await admin(null, 401);
      await admin("guest", 401);
      await admin("none", 403);
      const expected = totals(1, 1, 1, [1, 1, 1]);
      assert.deepEqual(await admin("view"), expected);
      await admin("edit", 200, {action: "saveDevotional",
        operation: "unpublish", plan: {...plan, days: []}});
      await post(open, 404);
      await post({version: 2, done: [ids[0]]}, 404);
      assert.deepEqual(await admin("view"), expected);
    });

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("Firestore transactions preserve the newest concurrent snapshot",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const projectId = "demo-devotional-" + randomUUID().slice(0, 8);
      const app = initializeApp({projectId}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const id = plan.id;
      await db.collection("centralDevotionals").doc(id).set({published: plan});
      const post = (change) =>
        recordProgress({db, now, body: {id, token, ...change}});
      await Promise.all([post(open), post(open)]);
      await Promise.all([
        post({version: 2, done: ids}),
        post({version: 1, done: [ids[0]]}),
      ]);
      const stats = () => getPlanStats({db, id, now});
      assert.deepEqual(await stats(), totals(1, 1, 1, [1, 1, 1]));
      await post({version: 3, done: [], undo: ids[2]});
      assert.deepEqual(await stats(), totals(1, 0, 0, [0, 0, 0]));
    });
